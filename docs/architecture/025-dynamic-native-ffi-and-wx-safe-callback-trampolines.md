# ADR 25: Dynamic Native FFI and W^X-Safe Callback Trampolines

## Context

`ttunlov` applications occasionally need to call existing native shared libraries (`.so`, `.dylib`, `.dll`)—such as system libraries, hardware SDKs, or C-ABI plugins—without rebuilding the `ttunlov` export template or writing a custom Rust capability crate. Standard FFI implementations typically depend on `libffi` (which requires a C compiler toolchain and platform-specific assembly build scripts) or allocate writable-and-executable (`RWX`) JIT memory pages for dynamic C-to-JS callbacks (which fails under W^X and hardened runtime policies on modern Linux, macOS, and mobile operating systems).

## Decision

We will provide `ttunlov:io/ffi` backed by a capability-scoped `crates/ttunlov_io_ffi` crate (`stdlib/io/ffi.ts`) using `libloading` for dynamic library loading and pure-Rust inline assembly trampolines with zero `libffi` dependency and zero `RWX` memory:

- **Hybrid Factory Surface (`stdlib/io/ffi.ts`):** Following `ttunlov`'s factory-function and `readonly` interface conventions ([ADR 17](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md)), `ttunlov:io/ffi` exports `openLibrary(path, symbols)` returning a `Disposable` `DynamicLibrary` handle with typed `symbols`, `FFI_TYPE` (`as const` C-ABI scalar/pointer/buffer/void enum), `Pointer` / `createPointer()` / `readPointer()` / `writePointer()` helpers, `CString` / `createCString()`, `createCallback(definition, handler)` returning a `Disposable` `FFICallback` with a native function pointer, and `FFIError` (extending `IOError` from `ttunlov:io/errors`, [ADR 26](./026-host-filesystem-composable-vfs-and-zero-copy-embedded-archives.md)).
- **Pure-Rust System V AMD64 C-ABI Dispatcher (`crates/ttunlov_io_ffi/src/abi.rs`):** Dynamic calls marshal arguments into register and stack slots and dispatch through a `#[unsafe(naked)] extern "C" fn` (`sysv_x86_64_call`) that guarantees 16-byte stack alignment (`rsp % 16 == 8` at `call` entry) and preserves callee-saved registers without pulling in `libffi` or external C build steps.
- **W^X-Safe Static Callback Trampoline Pool:** Native-to-JS callbacks (`createCallback`) allocate from a 64-slot static pool of compiled `#[unsafe(naked)]` trampoline functions backed by a global slot table—requiring zero runtime code generation and zero `RWX` pages—and invoke the TypeScript callback synchronously on the active JS thread via `ttunlov_host_runtime::invoke_sync_js_callback` ([ADR 15](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md), [ADR 18](./018-pure-typescript-stdlib-build-time-tables-and-heavy-native-engines.md)).
- **Optional Async Background Dispatch (`isAsync: true`):** Individual symbol descriptors may set `isAsync: true` to execute blocking native C calls on a background worker thread and resolve a `Promise` via push-based `JsEventQueue` wakeups ([ADR 16](./016-dual-mode-host-event-loop-and-active-handle-accounting.md)), keeping the main JS/UI thread responsive.

## Status

Accepted

## Consequences

Applications can invoke native shared libraries and pass TypeScript callbacks into C APIs on desktop targets without bundling `libffi`, violating W^X memory policies, or inflating binaries that do not import `ttunlov:io/ffi`.

On the negative side, the naked-assembly ABI dispatcher initially targets System V AMD64 (`x86_64` Unix), requiring dedicated ABI trampolines when extending FFI execution to `aarch64` or Windows x64, and the static trampoline pool caps simultaneously live `FFICallback` instances at 64.
