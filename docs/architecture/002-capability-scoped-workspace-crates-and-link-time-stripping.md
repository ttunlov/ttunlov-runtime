# ADR 2: Capability-Scoped Workspace Crates and Two-Layer Dead-Code Stripping

## Context

`ttunlov` provides an extensive standard library spanning non-DOM Web APIs, ECMAScript `Temporal` and `Intl`, server networking, raw sockets, OS lifecycle, and a GPU-accelerated HTML/CSS UI engine. Linking every capability unconditionally into every executable would inflate headless CLI tools and network servers with heavy dependencies such as `ICU4X`, `temporal_rs`, `quinn`/`h3`, `str0m`, OS GUI file pickers, and the Blitz UI stack.

Relying solely on Rust LTO across a monolithic runtime crate cannot eliminate native subsystems that are referenced through a static global registration table at startup. Conversely, asking developers to configure Cargo feature flags or manage native build manifests would violate the zero-SDK black-box workflow ([ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)). In addition, coupling domain implementations directly to Static Hermes, the CLI, or global runtime state prevents individual subsystems from being tested, reused, or consumed independently in Rust.

## Decision

We will organize the workspace across clean crate boundaries with capability-scoped `crates/ttunlov_*` crates and enforce a two-layer dead-code stripping pipeline between JavaScript bundling and native linking.

The monorepo and shipped artifacts are partitioned into two Cargo workspaces—a build-time toolchain workspace (`crates/ttunlov_bootstrap_cli`, `crates/ttunlov_toolchain_bridge`, `crates/ttunlov_compiler`, `crates/ttunlov_api_reference`, `crates/ttunlov_formatter`, `crates/ttunlov_linter`, and `crates/ttunlov_svelte_compiler`, excluded from the root `Cargo.toml` with its own `Cargo.lock` to isolate `tsrs`'s `ICU4X 2.3.0` pin from the target runtime's `ICU4X 2.4.x` / `temporal_rs` dependencies; see [ADR 10](./010-isolated-toolchain-bridge-and-toolchain-stdlib-modules.md)) and a target-runtime workspace (`crates/ttunlov_host_runtime`, `crates/ttunlov_host_template`, `crates/ttunlov_interop`, and all capability crates). Every `crates/ttunlov_*` crate follows a standalone isolation principle without speculative complexity:

1. **Self-contained Rust domain API with a thin FFI edge:** Each crate exposes clean, idiomatic Rust types and functions for its domain that can be used directly across the workspace or by external Rust consumers without initializing Static Hermes or global runtime state; `ttunlov_register_*` entry points and `__native` C ABI / RPC trampolines remain a thin adapter layer at the crate edge ([ADR 15](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md)).
2. **Strict DAG isolation:** Leaf capability crates (`crates/ttunlov_{js,web,net,io,runtime,concurrency,app,text,async,compression,crypto,platform}_*`) never depend on `ttunlov_bootstrap_cli` or `ttunlov_host_template` and avoid cross-crate tangles; shared foundations live in small, focused primitives rather than duplicated glue.
3. **Reusability through simplicity:** Reuse is achieved with plain, concrete Rust structs, enums, and functions rather than single-use trait hierarchies, speculative plugin hooks, or pass-through wrapper layers.

`crates/ttunlov_host_template` is a dedicated `staticlib` aggregator that bundles `ttunlov_host_runtime` (`hermes-bridge`, `linked-app-config`) and the capability `rlib` crates into `libhost_runtime.a`. Alongside `crates/ttunlov_svelte_compiler` (build-time only, never linked into user binaries), `native/hermes-bridge` (`libhermes_bridge.a` and `libhermes_lean.a`), `toolchain/`, `templates/<platform>/<arch>/`, and `stdlib/`, the forty-five modular capability crates are: six app crates (`crates/ttunlov_app_window`, `crates/ttunlov_app_display`, `crates/ttunlov_app_theme`, `crates/ttunlov_app_dialogs`, `crates/ttunlov_app_pickers`, `crates/ttunlov_app_tray`), two JS crates (`crates/ttunlov_js_temporal`, `crates/ttunlov_js_intl`), eleven Web crates (`crates/ttunlov_web_console`, `crates/ttunlov_web_timers`, `crates/ttunlov_web_url`, `crates/ttunlov_web_urlpattern`, `crates/ttunlov_web_blob`, `crates/ttunlov_web_cache`, `crates/ttunlov_web_fetch`, `crates/ttunlov_web_websocket`, `crates/ttunlov_web_webtransport`, `crates/ttunlov_web_webrtc`, `crates/ttunlov_web_navigator`), seven domain-aligned crates (`crates/ttunlov_compression`, `crates/ttunlov_runtime_channels`, `crates/ttunlov_crypto_random`, `crates/ttunlov_crypto_digest`, `crates/ttunlov_crypto_ciphers`, `crates/ttunlov_io_keyvalues`, `crates/ttunlov_async_locks` per [ADR 17](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md), mapped to `CapabilityId::{Compression,RuntimeChannels,CryptoRandom,CryptoDigest,CryptoCiphers,IoKeyvalues,AsyncLocks}` alongside toolchain `CapabilityId::{ToolchainFormatting,ToolchainLinting}`), and nineteen scoped `ttunlov:*` crates (`crates/ttunlov_net_tls`, `crates/ttunlov_net_http`, `crates/ttunlov_net_websocket`, `crates/ttunlov_net_webtransport`, `crates/ttunlov_net_webrtc`, `crates/ttunlov_net_tcp`, `crates/ttunlov_net_udp`, `crates/ttunlov_net_quic`, `crates/ttunlov_net_unix`, `crates/ttunlov_io_embedded`, `crates/ttunlov_io_ffi`, `crates/ttunlov_io_filesystem`, `crates/ttunlov_io_shell`, `crates/ttunlov_platform`, `crates/ttunlov_concurrency_threads`, `crates/ttunlov_concurrency_processes`, `crates/ttunlov_runtime_lifecycle`, `crates/ttunlov_runtime_process`, `crates/ttunlov_text_highlight`; see [ADR 18](./018-pure-typescript-stdlib-build-time-tables-and-heavy-native-engines.md), [ADR 23](./023-platform-introspection-process-control-lifecycle-and-signals.md), [ADR 24](./024-direct-subprocess-execution-and-stdio-streaming.md), and [ADR 25](./025-dynamic-native-ffi-and-wx-safe-callback-trampolines.md)). Pure-CPU modules (`web_core`, `web_performance`, `web_scheduling`, `web_crypto` implying `CryptoRandom`/`CryptoDigest`/`CryptoCiphers`, `web_pickers` layered on `ttunlov_app_pickers` and `web_filesystem`, `ttunlov:app/menu`, `ttunlov:cli/command`, `ttunlov:concurrency/pool`, `ttunlov:richtext/{html,markdown}`, `ttunlov:serialize/{cbor,csv,json5,jsonc,jsonl,msgpack,toml,yaml}`, `ttunlov:text/{ansi,fluent,glob,jinja2,slugify}`, `ttunlov:platform/text`, shared helpers in `ttunlov:shared/*`, and directory-private `_internal.ts` helpers) live solely in `stdlib/` with no dedicated Rust crate ([ADR 18](./018-pure-typescript-stdlib-build-time-tables-and-heavy-native-engines.md)).

In Layer 1 (JS and semantic analysis), Rolldown runs with `moduleSideEffects: false` on all `ttunlov:*`, `svelte/*`, and internal `stdlib/` wrapper modules, eliminating unreferenced exports and recording every surviving `crates/ttunlov_{net,io,runtime,concurrency,crypto,app}_*` dependency. `crates/ttunlov_compiler` then inspects OXC's post-tree-shake semantic scope table (`unresolved_references` and `navigator.*` / `globalThis.*` member accesses) to identify the exact set of referenced `crates/ttunlov_web_*` and `crates/ttunlov_js_*` crates, falling back conservatively to marking all Web and JS units live if surviving code passes `globalThis` as a value or indexes `globalThis[dynamicKey]`.

In Layer 2 (C ABI bridge and link-time garbage collection), all prebuilt crates are compiled with `-C llvm-args=-function-sections -C llvm-args=-data-sections` and `-ffunction-sections -fdata-sections`. `libhost_runtime.a` reads `extern const ttunlov_app_config_t ttunlov_app_config;` and never references optional capability registration functions directly. Instead, Stage 3 generates `app_config.c`, which includes the single canonical `ttunlov_app_config.h` header from `<template>/include`, declares `extern struct SHUnit *sh_export_app_unit(void);`, populates only the surviving `module_initializers` function pointers, and sets `ui_main_loop_hook` to `NULL` unless `ttunlov:app/window` survived (in which case it binds `ttunlov_app_window_main_loop`), allowing `lld` (`--gc-sections` or `-dead_strip`) to discard all unreferenced crates (`templates/include/ttunlov_app_config.h`):

```c
#include <stddef.h>
#include <stdint.h>

struct SHUnit;

typedef void (*ttunlov_module_register_fn)(void *native_registry);
typedef int (*ttunlov_ui_main_loop_fn)(int argc, char **argv);

typedef struct ttunlov_app_config {
  const char *project_id;
  struct SHUnit *(*export_unit_fn)(void);
  const ttunlov_module_register_fn *module_initializers;
  size_t module_initializer_count;
  ttunlov_ui_main_loop_fn ui_main_loop_hook;
  const uint8_t *embedded_vfs_data;
  size_t embedded_vfs_len;
  const uint8_t *embedded_sourcemap_data;
  size_t embedded_sourcemap_len;
} ttunlov_app_config_t;
```

```mermaid
flowchart TD
  A["Rolldown Tree-Shake (moduleSideEffects: false)"] --> B["OXC Scope Table (unresolved_references / navigator.* / globalThis.*)"]
  B -->|"Static references only"| C["Minimal Surviving Crate Set"]
  B -->|"Dynamic globalThis[key] or value"| D["Conservative Fallback (All Web/JS Live)"]
  C --> E["Generate app_config.c (ttunlov_app_config_t)"]
  D --> E
  E --> F["lld --gc-sections / -dead_strip"]
  F --> G["Unused crates/ttunlov_* Sections Stripped"]
```

## Status

Accepted

## Consequences

Headless services and CLI utilities completely omit the Blitz GPU UI stack, GUI pickers, and unused networking or internationalization crates without requiring any manual feature configuration from the developer. Because each capability crate keeps a standalone Rust domain API behind a thin registration edge, individual subsystems stay directly unit-testable and reusable outside the Static Hermes runtime without introducing abstraction bloat.

Maintaining forty-five capability crates and keeping OXC's free-global mapping synchronized with `stdlib/` wrappers and `app_config.c` initializers increases workspace maintenance overhead. Applications that dynamically index `globalThis` forfeit Layer 1 stripping for Web and JS crates and retain the full baseline standard library.
