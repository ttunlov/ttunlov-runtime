---
trigger: glob
globs: "crates/**/*.rs, stdlib/**/*.ts, stdlib/**/*.d.ts"
description: >-
  Enforces ttunlov's Rust <-> TypeScript interop contract across ttunlov_interop,
  compiler boot/capability descriptors, toolchain bridges, crates, and stdlib.
---

# Rust ↔ TypeScript Interop Conventions

All Rust capability crates and `stdlib/` modules use one interop contract anchored by `crates/ttunlov_interop`, `crates/ttunlov_compiler/src/{boot,capabilities}.rs`, and `stdlib/internal/boot_helpers.d.ts` (ADR 15).

## Interop Tiers

| Tier                  | Mechanism                                                                                | When to Use                                                                                                                                                       |
| :-------------------- | :--------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tier 1 (Default)**  | `define_host_channel!` + `$ttunlov_create_host_channel` / `$ttunlov_bind_host_channel`   | All structured, async, binary, streaming, UI, net, fs, platform, text, and runtime capabilities.                                                                  |
| **Tier 2 (Hot-Path)** | `define_direct_module!` (`ttunlov_interop`, `default-features = false`)                  | Tight-loop scalar/string primitives where JSON overhead is measurable (`ttunlov_web_timers`, `ttunlov_web_console`); zero `serde`/`serde_json`.                   |
| **Toolchain Bridge**  | `define_toolchain_bridge!` (`crates/ttunlov_host_template/src/lib.rs`)                   | Isolated `ttunlov_toolchain_bridge` C-ABI engines (`ttunlov:toolchain/*`), passing raw `{"ok":...}` / `{"err":...}` JSON straight through with zero double-parse. |
| **Static Buffer**     | `ttunlov_native_register_static_buffer`                                                  | Zero-copy static `.rodata` exposure (e.g., `ttunlov_io_embedded`); keep raw `ArrayBuffer` private in `stdlib/` and return copies to user code.                    |

Never write hand-rolled `extern "C"` RPC trampolines, `write_rpc_string` boilerplate, or custom JS bridge wrappers when a tier macro or `BridgeDescriptor` applies.

## Rules

- **Channel registration (`define_host_channel!`):**
  - Specify `register_fn`, `binding_name`, `handler`, and only needed optional clauses: `binary_binding_name`/`binary_handler`, `event_queue`, `main_thread_only = ("ErrorName", "ttunlov:module")`, `on_register`.
  - With `event_queue`, the macro intercepts `"drain_events"` before JSON parsing (`format_json_rpc_ok(&queue.drain_json_array())`); never write a manual `"drain_events"` arm.
  - Never duplicate `is_worker_context()` checks when `main_thread_only` applies; put one-time init in `on_register`.
- **Decoding & shared Rust helpers:**
  - Channel handlers take `request: &mut RpcRequest<'_>`. Decode with zero-clone `request.into_deserialize::<T>()`, `request.deserialize_as::<T>(error_name)`, or typed extractors (`str`, `optional_str`, `nullable_str`, `u8`, `optional_u8`, `u32`, `optional_u32`, `u64`, `optional_u64`, `nullable_u64`, `i32`, `optional_i32`, `i64`, `optional_bool`, `f32`, `f64`, `array`). Never double-parse with `serde_json::from_str` or round-trip `to_string` -> `Value`.
  - Use `ttunlov_interop::HandleTable<T>` (not ad-hoc `AtomicU64` + `HashMap`), `format_bind_address(host, port)` (safe IPv6 bracketing), and `lock_unpoisoned(&mutex)` (never `.lock().unwrap()`).
- **Canonical error schema:** Return `{"err":{"name":"...","message":"..."}}` (optional `"code":"..."`) via `InteropError::new(name, message)`, `InteropError::coded(name, code, message)`, or `error.with_code(code)`. Never emit legacy `"kind"` keys, newline-delimited binary errors, or `[CODE]` prefixes requiring regex parsing (`parseCodedError`).
- **Binary transfers & sync callbacks:**
  - Raw bytes to JS: return `BinaryRpcResult` (`Result<Vec<u8>, InteropError>`) -> TS `channel.callBinary(op, payload?, inputBytes?)`.
  - Binary input + JSON response: return `encode_binary_json(&value)` -> TS `channel.callBinaryJSON<T>(op, payload?, inputBytes?)`.
  - Sync Rust -> JS callbacks: Rust `ttunlov_interop::invoke_sync_callback(...)` + TS `channel.setCallback(handler)`.
  - Configure `binary_rpc_method` and `callback_dispatcher` on `BridgeDescriptor::Object` in `capabilities.rs` instead of inline JS wrapper strings.
- **Async events & wakeups:**
  - Use canonical fields `{ requestId, error?, done?, hex? }` for `$ttunlov_create_host_channel` and `$ttunlov_create_pull_stream`.
  - Capture `current_js_wake_notifier()` on the **JS thread** before `tokio::spawn` (it reads a JS-thread `thread_local!` and returns `None` on Tokio workers) and pass `wake_notifier.as_ref()` to `EVENT_QUEUE.push_serialized(...)`.
  - Enable `autoSettleRequests: true` on `$ttunlov_create_host_channel` when events carry `requestId` + optional `error`.
- **TS channel binding & naming boundary:**
  - Use `$ttunlov_create_host_channel(bridge, options)` (typed against `__TtunlovHostChannelBridge`) for `BridgeDescriptor::Object`, or `$ttunlov_bind_host_channel(__native, "prefix", options)` for flat `__native` prefixes; never raw `__native` calls.
  - Initialize channels lazily via a cached getter when cross-module load order matters (e.g., `stdlib/io/filesystem.ts` imported by `stdlib/web/filesystem.ts`).
  - Map errors declaratively via `errorConstructors` (and `fallbackError`) in channel options; never wrap RPC calls in `try`/`catch` to remap errors.
  - Keep closure-local `__boot` lexical helpers, bridges, and build/table constants prefixed with `$ttunlov_*` (satisfying `no-underscore-dangle` without suppressions) and declared strictly inside `stdlib/internal/boot_helpers.d.ts` or module-local `declare const`. Keep native JSI callback properties on `__native` / `globalThis` (`__ttunlov_*_wake`, `__dispatch_*`, `__on_promise_rejection`) accessed via `Reflect.get` / `Reflect.set`.

## Verification

- Zero manual C-ABI trampolines, manual `"drain_events"` arms, manual `is_worker_context()` guards, `"kind"`/`[CODE]` errors, or `serde_json` double-parses; background Tokio tasks pass a JS-thread-captured `Option<&JsWakeNotifier>`.
- `cargo check --workspace`
- `cargo test -p ttunlov_interop --lib`
- `cargo test --manifest-path crates/ttunlov_bootstrap_cli/Cargo.toml -p ttunlov_compiler --lib`
- When host runtime or `stdlib/` changed: `just assemble-template` and verify E2E tests.
