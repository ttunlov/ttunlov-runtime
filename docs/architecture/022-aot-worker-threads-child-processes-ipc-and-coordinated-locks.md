# ADR 22: AOT Worker Threads, Child Processes, IPC, and Coordinated Locks

## Context

Web applications traditionally spawn background workers by passing arbitrary runtime URLs, data URIs, or Blob scripts to `new Worker(url)`. In an ahead-of-time compiled runtime built on Static Hermes ([ADR 1](./001-static-hermes-aot-compilation-and-lean-vm.md)), there is no runtime TypeScript compiler or dynamic module loader. At the same time, thread-based concurrency and OS-process isolation serve different needs across the five target platforms: dedicated OS threads work on both desktop and mobile, whereas spawning child processes via `fork`/`exec` is prohibited by iOS and Android sandboxes.

Because each worker thread owns an isolated `HermesRuntime` heap ([ADR 15](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md)) and each child process runs in a separate OS address space, workers cannot share JavaScript objects directly. Applications also expect standard Web coordination primitives—`MessageChannel`, `BroadcastChannel`, `navigator.locks`, and `localStorage` `StorageEvent`—to behave coherently across both threads and child processes without redundant payload copying.

## Decision

We will provide static, compile-time-verified worker concurrency across `ttunlov:concurrency/threads` (`crates/ttunlov_concurrency_threads`, `CapabilityId::ConcurrencyThreads`, `spawnModule()`), `ttunlov:concurrency/processes` (`crates/ttunlov_concurrency_processes`, `CapabilityId::ConcurrencyProcesses`, `forkModule()` + IPC relays), `ttunlov:concurrency/workers`, pure-TS `ttunlov:concurrency/pool`, shared worker types in `ttunlov:concurrency/types`, and structured error classes (`WorkerSpawnError`, `NotInWorkerError`, `WorkerPoolError`) in `ttunlov:concurrency/errors`, paired with zero-copy intra-process transfers, OS descriptor-passing process IPC, and tree-wide coordination:

- **Static Multi-Entry `spawnModule()` / `forkModule()` and Inline `spawnFunction()` / `forkFunction()`:** For module workers, callers pass a static `new URL("<specifier>", import.meta.url)` resolving to a local `.ts`, `.svelte.ts`, or `.js` module with an explicit extension; the compiler rejects dynamic expressions and HTTP URLs at build time. For inline workers, `spawnFunction(() => { ... })` and `forkFunction(() => { ... })` accept a zero-parameter inline function expression or arrow function; the compiler validates with `oxc_semantic` that no outer lexical bindings or `this` are captured, forwards only referenced top-level `import`s into a synthetic worker entry anchored at the caller's directory, and rewrites the call site to that `entryId`. Static worker discovery in `crates/ttunlov_compiler/src/worker_entries.rs` inspects strictly `spawnModule`/`spawnFunction` imported from `"ttunlov:concurrency/threads"` and `forkModule`/`forkFunction` imported from `"ttunlov:concurrency/processes"` so `ttunlov:io/shell`'s `spawn()` ([ADR 24](./024-direct-subprocess-execution-and-stdio-streaming.md)) is never misclassified. During multi-entry bundling ([ADR 9](./009-multi-entry-bundling-syntax-lowering-and-chained-source-maps.md)), each worker module receives a unique `entryId` (`1..N`) inside the single `SHUnit`, and launching a worker evaluates `__boot(__native, workerEntryId)` without re-running the main entry point.
- **Thread vs. Process Semantics:** On all five platforms (`windows`, `macos`, `linux`, `android`, `ios`), `spawnModule()` / `spawnFunction()` creates a dedicated OS thread with an isolated `HermesRuntime` heap and event loop ([ADR 16](./016-dual-mode-host-event-loop-and-active-handle-accounting.md)), sets `isWorker = true`, and exposes a frozen copy of `WorkerOptions.args ?? []`. Calling worker-side `postMessage()` or `onMessage()` on the main runtime throws `NotInWorkerError`, and OS allocation failures reject with `WorkerSpawnError`. On desktop platforms (`windows`, `macos`, `linux`), `forkModule()` / `forkFunction()` re-launches `current_exe()` in a hidden worker mode over an inherited IPC channel; on `android` and `ios`, it rejects immediately with `UnsupportedPlatformError` and never silently degrades to threads. Disposing a `Worker` via `await worker[Symbol.asyncDispose]()` aborts pending work and awaits shutdown, while `exit(code)` ([ADR 23](./023-platform-introspection-process-control-lifecycle-and-signals.md)) inside a worker thread unwinds only that thread and delivers `code` to `worker.onExit`, matching child processes 1:1. `ttunlov:concurrency/pool` (`createWorkerPool`) layers bounded worker pooling (defaulting `concurrency` to `navigator.hardwareConcurrency`, with optional `minimumWorkers`, `idleTimeoutMilliseconds` reaping, and crash recovery) over any `spawnModule`/`spawnFunction`/`forkModule`/`forkFunction` factory.
- **Zero-Copy Transfers, Descriptor-Passing IPC, and Coordinated Locks:** `crates/ttunlov_runtime_channels` backs `ttunlov:runtime/channels` and the `MessageChannel`, `MessagePort`, `BroadcastChannel`, and `structuredClone({ transfer })` Web veneers ([ADR 17](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md)), supporting `ArrayBuffer`, `MessagePort`, `ReadableStream`, `WritableStream`, and `TransformStream` transferables. Across worker threads, messages and transferred handles pass through a lock-free queue with zero-copy pointer handoff, detaching sender handles immediately. Across desktop child processes, an inherited `AF_UNIX` `socketpair` (macOS/Linux) or named pipe (Windows) carries compact binary structured-clone payloads alongside `SCM_RIGHTS` or `DuplicateHandle` descriptor passing. The parent process acts as the `BroadcastChannel` IPC bus and coordinates `ttunlov:async/{mutex,rwlock}` / `navigator.locks` (`crates/ttunlov_async_locks`) and `localStorage` `StorageEvent` notifications across all threads and child processes in the same process tree and `<PROJECT-ID>`.

```mermaid
flowchart LR
  Main["Main Runtime (entryId 0)"]
  Thread["Worker Thread (Lock-Free Queue)"]
  Child["Child Process (AF_UNIX / Named Pipe)"]
  Bus["Parent BroadcastChannel & Lock Coordinator"]

  Main -- "Zero-Copy Pointer Handoff" --> Thread
  Main -- "Binary Wire + SCM_RIGHTS / DuplicateHandle" --> Child
  Thread <--> Bus
  Child <--> Bus
```

## Status

Accepted

## Consequences

All application code and worker entry points compile into a single dead-stripped `SHUnit` with shared chunks, intra-process transfers avoid binary copying, and `MessagePort`, stream, `BroadcastChannel`, and lock semantics remain identical across threads and desktop child processes.

On the trade-off side, static `new URL(...)` and zero-capture function validation preclude loading runtime-generated worker scripts or capturing outer closures, mobile applications cannot call `forkModule()` / `forkFunction()` without explicit fallback to threads, and maintaining both lock-free in-process queues and OS descriptor-passing IPC increases cross-platform testing surface. Routing coordination through the parent process avoids an external daemon but scopes coordination to a single process tree.
