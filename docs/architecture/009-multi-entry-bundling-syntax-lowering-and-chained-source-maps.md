# ADR 9: Multi-Entry Bundling, OXC Syntax Lowering, Async Bootstrap, and Chained Source Maps

## Context

`ttunlov` transforms user code through multiple stages—Svelte 5 compilation ([ADR 36](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md)), strict `tsrs` type-checking ([ADR 8](./008-locked-strict-typescript-profile-and-isolated-ambient-lib.md)), bundling and syntax lowering, and Static Hermes `shermes` AOT compilation ([ADR 1](./001-static-hermes-aot-compilation-and-lean-vm.md))—while combining the main `<entry-point>` and any statically spawned worker modules ([ADR 22](./022-aot-worker-threads-child-processes-ipc-and-coordinated-locks.md)) into a single Static Hermes `SHUnit`. Compiling each entry separately would duplicate shared dependencies and stdlib wrappers, and leaving syntax unsupported by `shermes` unlowered would fail compilation.

At runtime, `crates/ttunlov_host_runtime` must hand private native JSI bindings (`__native`) to the bundled stdlib wrappers, select which entry point (`0` for main, `1..N` for workers) to execute, support top-level `await`, and prevent user code from inspecting raw `__native` bindings on `globalThis`. Simultaneously, runtime stack traces and production crash logs must map back to original `.ts`, `.svelte.ts`, and `.svelte` coordinates rather than opaque `bundle.js` or C line numbers, without inflating release binaries or leaking proprietary source paths.

## Decision

We will bundle `<entry-point>` (`entryId = 0`) and all statically discovered worker entries (`entryId = 1..N` from static `new URL("./...", import.meta.url)` calls in `spawn()` and `fork()`) in a single `rolldown` pass with `moduleSideEffects: false` on all `ttunlov:*`, `svelte/*`, and internal stdlib wrapper modules, lower unsupported syntax via `oxc_transformer`, wrap execution in a private async `__boot` closure, and collapse all multi-stage source maps into a single `bundle.js.map` paired with `shermes -g1`.

Before emitting `bundle.js`, `rolldown` runs `oxc_transformer` across all bundled modules (`target: "es2021"`, lowering ES2022 class fields, private members, and static blocks) plus a targeted Static Hermes compatibility pass (`crates/ttunlov_compiler::lowering::lower_hermes_unsupported_syntax`) enabling `es2018.async_generator_functions` (`async function*` and `for await`) and `es2026.explicit_resource_management` (`using` and `await using`) in `HelperLoaderMode::Runtime` while excluding legacy decorators. Modules containing none of those constructs are skipped untouched to preserve original source maps. OXC's emitted `@oxc-project/runtime/helpers/*` imports resolve to self-contained, side-effect-free virtual ES modules so Rolldown tree-shakes unused helpers; referencing `Symbol.dispose`, `Symbol.asyncDispose`, and `SuppressedError` inside `usingCtx` activates the core JS built-ins capability automatically ([ADR 19](./019-rust-backed-temporal-intl-async-context-and-core-web-primitives.md)). Stage 2 also applies two Hermes-specific passes—`lower_template_literals` (rewriting untagged template literals to `+` concatenation so `shermes -lean` never emits stripped `HermesInternal.concat` calls) and `lower_loop_lexical_closures` (wrapping loop bodies capturing `let`/`const` bindings in per-iteration arrow IIFEs). All embedded `stdlib/` TypeScript modules are lazily type-stripped and lowered through the same pipeline before being served as virtual `\0ttunlov:*` modules or spliced into `globalThis.__boot(__native, entryId)` alongside the unified `__ttunlov_create_host_channel` helper ([ADR 15](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md)).

In `ttunlov compile` and `ttunlov run`, `rolldown` wraps the lowered bundle in a private async bootstrap closure:

```js
globalThis.__boot = async function (__native, entryId) {
  delete globalThis.__boot;
  // Surviving Web/JS wrappers initialize here, then entries[entryId]() is awaited.
};
```

Immediately after `evaluateSHUnit(&_sh_export_app_unit)`, `crates/ttunlov_host_runtime` retrieves `globalThis.__boot`, deletes the property from `globalThis`, and invokes it with the private `__native` JSI object and target `entryId`, holding an active-handle reference ([ADR 16](./016-dual-mode-host-event-loop-and-active-handle-accounting.md)) until the returned `Promise` settles and routing rejections to the host uncaught-error handler.

To preserve accurate diagnostics across all stages, `rolldown` merges per-file source maps from `crates/ttunlov_svelte_compiler`, `tsrs`, and its own transforms into one `bundle.js.map` mapping `bundle.js` offsets back to original `.ts`, `.svelte.ts`, and `.svelte` coordinates, while `shermes` always compiles `bundle.js` with `-g1`. Symbolication operates in two modes controlled by `app_config.c`:

- In `ttunlov run` and default debug `ttunlov compile` builds, `bundle.js.map` is embedded in `app_config.o` via `embedded_sourcemap_data` with no external sidecar. Whenever `Error.stack` is formatted, `reportError()` is called, or an uncaught exception reaches the host handler, `crates/ttunlov_host_runtime` rewrites every frame via the Rust `sourcemap` crate to `at <symbol> (<relative-src-path>:<line>:<col>)`.
- In `ttunlov compile --release` builds, `embedded_sourcemap_data` is `NULL`, and the CLI emits `<output>.js.map` alongside the stripped executable for offline decoding via `ttunlov symbolicate <crash-log-file-or-stdin> --map <bundle.js.map>` (backed by `ttunlov:toolchain/sourcemap`, [ADR 10](./010-isolated-toolchain-bridge-and-toolchain-stdlib-modules.md)).

## Status

Accepted

## Consequences

Multi-entry bundling eliminates code duplication between main and worker entries while enabling cross-module tree-shaking and OXC free-global analysis ([ADR 2](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)). Deleting `globalThis.__boot` on first invocation isolates `__native` from user code, while dual-mode chained source maps give developers readable stack traces in development without leaking source paths or bloating release binaries.

Because all entries live in one `SHUnit`, every worker maps the same compiled unit in memory (executing only its assigned `entryId`) and `spawn()`/`fork()` specifiers must be statically discoverable. Release teams must archive `<output>.js.map` per release build to symbolicate production crash logs, and `shermes -g1` adds a small constant metadata footprint to release executables.
