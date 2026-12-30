# ADR 24: Direct Subprocess Execution and Stdio Streaming

## Context

CLI utilities, developer tools, and automation scripts built with `ttunlov` need to spawn external OS executables, stream binary or text standard I/O, inspect TTY attachment, send termination signals, and enforce timeouts or cancellation. While `ttunlov:concurrency/processes` provides `forkModule()` for launching AOT-compiled `ttunlov` worker entry points ([ADR 22](./022-aot-worker-threads-child-processes-ipc-and-coordinated-locks.md)), it intentionally forbids arbitrary external executables.

Implicitly wrapping commands in a system shell (`sh -c` or `cmd /C`) introduces command-injection vulnerabilities, platform-divergent quoting rules, and extra process hops. Conversely, exposing raw OS file descriptors or Node.js `EventEmitter` streams would violate `ttunlov`'s Web-primitive and `AsyncDisposable` conventions ([ADR 17](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md)).

## Decision

We will implement direct subprocess execution and host standard-stream bridging in `ttunlov:io/shell` (`crates/ttunlov_io_shell`, `stdlib/io/shell.ts`), registered through `ttunlov_interop::define_host_channel!` ([ADR 15](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md)):

- **Direct Execution Without Implicit Shell Parsing:** `spawn(command, options?)` and one-shot `exec(command, options?)` invoke OS executables directly via `tokio::process::Command` with an explicit argument array (`args: readonly string[]`). Callers who explicitly want shell evaluation must pass the shell binary and flag (`spawn("sh", { args: ["-c", script] })`) themselves.
- **Web Streams, Signals, `AbortSignal`, and `AsyncDisposable`:** Subprocess stdio configuration uses `STDIO_MODE` (`"inherit"`, `"piped"`, `"null"`). Piped child streams and host `stdin`, `stdout`, and `stderr` expose standard WHATWG `ReadableStream<Uint8Array>` and `WritableStream<Uint8Array>` handles backed by zero-copy binary RPC (`callBinary`). `spawn()` returns a `ChildProcess` handle supporting `status`, `kill(signal?)` (mapping all 13 Unix signals bidirectionally against `SIGNAL` from [ADR 23](./023-platform-introspection-process-control-lifecycle-and-signals.md)), `AbortSignal` cancellation, and idempotent `[Symbol.asyncDispose]()` teardown. `isTTY(stream)` checks terminal attachment on `"stdin"`, `"stdout"`, and `"stderr"`.
- **Deterministic Environment Inheritance:** Child processes default to `ttunlov_platform::environment::global_environment_snapshot()` ([ADR 23](./023-platform-introspection-process-control-lifecycle-and-signals.md)) merged with any per-command `env` overrides (unless `clearEnv: true` is set), ensuring in-process environment updates propagate consistently to spawned commands.
- **Desktop-Only Boundary and Scoped Worker Discovery:** Subprocess execution rejects with `UnsupportedPlatformError` on `android` and `ios`. Static AOT worker-entry discovery in `crates/ttunlov_compiler/src/worker_entries.rs` is scoped strictly to `spawnModule` imported from `"ttunlov:concurrency/threads"` and `forkModule` imported from `"ttunlov:concurrency/processes"`, allowing `ttunlov:io/shell`'s `spawn()` to accept dynamic commands and arguments without triggering worker-entry validation errors.

## Status

Accepted

## Consequences

Developers can execute external binaries safely without shell-quoting bugs, compose child and host stdio directly with standard Web Streams (`TextDecoderStream`, `CompressionStream`, `Response`), and cancel or clean up subprocesses lexically with `AbortSignal` and `await using`.

As a trade-off, `CapabilityId::IoShell` implies `WebStreams`, `WebCore`, and `JsBuiltins` so `ReadableStream`, `WritableStream`, `AbortSignal`, and `AsyncDisposable` are always available when `ttunlov:io/shell` is linked—meaning modules that import `isTTY` from `ttunlov:io/shell` (such as `ttunlov:text/ansi` styling helpers) also link those streams shims unless tree-shaken.
