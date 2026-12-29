# ttunlov Architecture Decision Records

Architecture Decision Records (ADRs) documenting the internal implementation of the `ttunlov` AOT TypeScript and Svelte 5 runtime, compiler toolchain, native OS integrations, networking stack, and Blitz GPU UI engine. For public module signatures and usage examples, generate the stdlib API reference via `just generate-api-reference` (`ttunlov api-reference`, [ADR 12](./012-native-oxc-api-reference-extraction-and-cli-rendering.md)).

## Decision Log

| ADR    | Decision                                                                                                                                                                       | Status   | Scope                                                                                                                                       |
| :----- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------- | :------------------------------------------------------------------------------------------------------------------------------------------ |
| ADR 1  | [Ahead-of-Time Native Compilation via Static Hermes and Lean VM](./001-static-hermes-aot-compilation-and-lean-vm.md)                                                           | Accepted | `shermes` AOT C emission, `libhermes_lean.a` CMake profile, and selective JSI extension installation                                        |
| ADR 2  | [Capability-Scoped Workspace Crates and Two-Layer Dead-Code Stripping](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)                                    | Accepted | 41 isolated `crates/ttunlov_*` crates, OXC free-global tracking, `ttunlov_app_config_t`, and `lld` stripping                                |
| ADR 3  | [Bundled LLVM Driver, Zero-SDK Export Templates, and Release Binary Size Profile](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)                       | Accepted | Single-binary Clang/`lld` driver, prebuilt export templates, `build-std`, `-Oz`/`--icf=all`, and Hermes `iostream` patch                    |
| ADR 4  | [Pure-Rust Cross-Platform Binary Packaging, Manifest Patching, and Code Signing](./004-pure-rust-cross-platform-packaging-and-code-signing.md)                                 | Accepted | ELF, MinGW PE, fat Mach-O/`.app`, APK/AAB manifest patching, iOS `.ipa`, and pure-Rust signing                                              |
| ADR 5  | [Immutable Submodule Vendoring, Reference Materials, and Build-Time Patch Policy](./005-immutable-vendoring-reference-materials-and-build-time-patching.md)                    | Accepted | Read-only `vendor/` (`just sync-vendor`), `reference-materials/` (`just sync-reference-materials`), `patches/<dep>/`, build patching        |
| ADR 6  | [Minimal Project Manifest and Deterministic Reverse-DNS Project Identifiers](./006-project-manifest-and-deterministic-project-id-derivation.md)                                | Accepted | Optional `ttunlov.toml`, SHA-256 fallback ID derivation, and Android/Apple bundle ID normalization                                          |
| ADR 7  | [Browser-Aligned Local ESM Resolution, Import Maps, and Compile-Time Import Attributes](./007-browser-aligned-esm-resolution-import-maps-and-import-attributes.md)             | Accepted | Explicit extensions, `importmap.json`, Node.js/CJS exclusion, and `with { type: "..." }` structured/asset imports                           |
| ADR 8  | [Locked Maximum-Strictness TypeScript Profile via `tsrs` and Isolated Ambient Type Environment](./008-locked-strict-typescript-profile-and-isolated-ambient-lib.md)            | Accepted | Native Rust `tsrs` compiler flags, `allowJs` (unchecked `.js`), `types: []`, and 5-layer isolated `lib`                                     |
| ADR 9  | [Multi-Entry Rolldown Bundling, OXC Lowering, Chained Source Maps, and Symbolication](./009-multi-entry-bundling-syntax-lowering-and-chained-source-maps.md)                   | Accepted | Multi-entry `rolldown`, `oxc_transformer`, `__boot(__native, entryId)`, collapsed source maps, and stack symbolication                      |
| ADR 10 | [Isolated Toolchain Bridge Static Library and `ttunlov:toolchain/*` Modules](./010-isolated-toolchain-bridge-and-toolchain-stdlib-modules.md)                                  | Accepted | `ttunlov_toolchain_bridge`, localized `libtoolchain_bridge.a`, and all 10 `ttunlov:toolchain/*` modules                                     |
| ADR 11 | [Self-Hosted TypeScript CLI, Stage-0 Bootstrap, Target Matrix, and Content-Addressed Caching](./011-self-hosted-typescript-cli-bootstrap-target-matrix-and-caching.md)         | Accepted | `cli/`, `crates/ttunlov_bootstrap_cli`, Stage-0 → Stage-1 → Stage-2 bootstrap, target matrix, and `.ttunlov/cache/`                         |
| ADR 12 | [Native OXC API Reference Extraction (`ttunlov:toolchain/symbols`) and CLI Rendering](./012-native-oxc-api-reference-extraction-and-cli-rendering.md)                          | Accepted | Metadata-preserving `ttunlov_api_reference`, CLI `@internal` filtering, Svelte 5 SSR HTML/Markdown/JSON, and mobile drawer UX               |
| ADR 13 | [Hybrid `dlopen` Hot Reload and State-Preserving Hot Module Replacement](./013-hybrid-hot-reload-and-state-preserving-hmr-architecture.md)                                     | Accepted | Pre-linked dev host, `dlopen` `SHUnit` `.so` swaps, persistent Blitz windows, and layered Svelte 5 HMR                                      |
| ADR 14 | [Colocated TypeScript Test Architecture and Deferred Standard Conformance Suites](./014-colocated-typescript-test-architecture-and-deferred-conformance-suites.md)             | Accepted | 1:1 `stdlib/` & `cli/` `*.test.ts` via `ttunlov test`, thin Rust ELF/smoke E2E, and deferred WPT/Test262                                    |
| ADR 15 | [Single-Thread JSI Affinity, Zero-Copy Memory Bridge, and Unified `ttunlov_interop` Channels](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md)       | Accepted | `native/hermes-bridge`, `HostObject` disposal, `define_host_channel!`, structured errors, and zero-copy `callBinary`                        |
| ADR 16 | [Dual-Mode Main-Thread Event Loop Dispatch and Deterministic Active-Handle Keep-Alive](./016-dual-mode-host-event-loop-and-active-handle-accounting.md)                        | Accepted | Headless `tokio` vs `winit` GUI loop dispatch and active-handle refcounting                                                                 |
| ADR 17 | [Stdlib-First Architecture, Web API Thin Veneers, and Scoped Module Conventions](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md)                     | Accepted | Unmodified Web veneers, bridge-before-shim `{ ... }` boot, factory+interface/no-classes, `Disposable`, and crate alignment                  |
| ADR 18 | [Pure-TypeScript Standard Library, Build-Time Lookup Tables, and Heavy Native Engines](./018-pure-typescript-stdlib-build-time-tables-and-heavy-native-engines.md)             | Accepted | Pure-TS `serialize/*`, `encoding/*`, `richtext/markdown`, `text/{fluent,jinja2,*}`, `build.rs` tables, and native `text/highlight`          |
| ADR 19 | [Rust-Backed `Temporal`, `ICU4X` `Intl`, Native-Hooked `AsyncContext`, and Core Web Primitives](./019-rust-backed-temporal-intl-async-context-and-core-web-primitives.md)      | Accepted | `temporal_rs`, `ICU4X`, Hermes `AsyncContext` + DI, `EventTarget`, `Blob`/`File`, `blob:` URLs, `AssetStore`, streams, `navigator`          |
| ADR 20 | [Native Cryptography (`ttunlov:crypto/*`), Seeded Randomness, and Branded Identifiers](./020-native-cryptography-randomness-and-branded-identifiers.md)                        | Accepted | `ttunlov:crypto/*` (zero `CryptoKey`), `ttunlov:random/*` engines/generators, branded `UUID` (RFC 9562) & `ULID`                            |
| ADR 21 | [Permanent Exclusion of Browser-Legacy APIs and Explicit Deferred Capability Registry](./021-permanently-excluded-and-deferred-platform-apis.md)                               | Accepted | Permanently excluded Web/legacy APIs and 9-category deferred capability/conformance registry                                                |
| ADR 22 | [Static Multi-Entry AOT Workers, Child Processes, Zero-Copy IPC, and Coordinated Locks](./022-aot-worker-threads-child-processes-ipc-and-coordinated-locks.md)                 | Accepted | Compile-time `entryId` `spawn()`/`fork()`, lock-free transfers, `SCM_RIGHTS`/`DuplicateHandle` IPC, channels, and `ttunlov:async/locks`     |
| ADR 23 | [Platform Introspection, Process Control, Lifecycle Hooks, and Signal Taxonomy](./023-platform-introspection-process-control-lifecycle-and-signals.md)                         | Accepted | `ttunlov:platform/*`, `ttunlov:runtime/{lifecycle,process}`, safe env overlay, `SIGNAL` + `CatchableSignal`, and startup args               |
| ADR 24 | [Direct Subprocess Execution and Standard Stream Bridging (`ttunlov:io/shell`)](./024-direct-subprocess-execution-and-stdio-streaming.md)                                      | Accepted | Direct `spawn()`/`exec()`, Web Streams stdio, `isTTY()`, env snapshot inheritance, and scoped worker discovery                              |
| ADR 25 | [Dynamic Native FFI via Pure-Rust C-ABI Trampolines (`ttunlov:io/ffi`)](./025-dynamic-native-ffi-and-wx-safe-callback-trampolines.md)                                          | Accepted | `libloading`, naked System V AMD64 dispatcher, W^X-safe 64-slot callback pool, and `isAsync` worker dispatch                                |
| ADR 26 | [Flat Host Filesystem, Composable Virtual Filesystems, and Zero-Copy Embedded Archives](./026-host-filesystem-composable-vfs-and-zero-copy-embedded-archives.md)               | Accepted | `ttunlov:io/{filesystem,embedded,memory,vfs,types,errors}`, `VFSAR`, `ttunlov:archives/*`, `RandomAccessSource`, and Web FS shim            |
| ADR 27 | [Declarative Long-Flag CLI Framework (`ttunlov:cli/*`) and Pluggable Stream Logger (`ttunlov:io/logger`)](./027-declarative-cli-framework-option-loaders-and-stream-logger.md) | Accepted | Pure-TS typed CLI schema, async `optionLoaders`, `ttunlov.toml` sections, 4-shell completions, and `WritableStream` logger                  |
| ADR 28 | [Pure-Rust TLS Verification, Fail-Fast Binding, and Unified HTTP/1.1–3 Server and Fetch Client](./028-rustls-tls-unified-http1-http2-http3-server-and-fetch-client.md)         | Accepted | `rustls` + `rustls-platform-verifier`, fail-fast binding, dual TCP `hyper` + UDP `quinn`/`h3`, `Alt-Svc`, and `fetch()`/`EventSource`       |
| ADR 29 | [In-Handler WebSocket and HTTP/3 WebTransport Protocol Upgrades](./029-http-upgrade-websocket-and-http3-webtransport-architecture.md)                                          | Accepted | Synchronous `upgradeWebSocket()` and `upgradeWebTransport()` slots inside `onRequest`                                                       |
| ADR 30 | [Sans-IO WebRTC Data Channels and Single-Port ICE-Lite Server Multiplexing](./030-sans-io-webrtc-data-channels-and-ice-lite-udp-multiplexing.md)                               | Accepted | Pure-Rust `str0m` over `tokio::net::UdpSocket` and single-UDP-port ICE-lite multiplexing                                                    |
| ADR 31 | [Raw Transport Sockets: TCP, UDP, QUIC, and Unix Domain Sockets](./031-raw-tcp-udp-quic-and-unix-domain-socket-transports.md)                                                  | Accepted | `tokio` TCP half-close streams, callback-driven UDP, `quinn` QUIC v1, `ttunlov:net/unix`, and deferred Windows named pipes                  |
| ADR 32 | [Modular Web Application Framework, Typed Co-Located RPC, VFS Routes, and Pure SSR Loaders](./032-modular-webapp-framework-typed-rpc-vfs-routes-and-ssr-loaders.md)            | Accepted | `ttunlov:webapp/{types,middleware,request,router,rpc,server,vfs,cookies,security,compression,logger,svelte}`, parallel `load()`             |
| ADR 33 | [Declarative Route Prerendering and Static Site Generation (`ttunlov:webapp/prerender`)](./033-declarative-route-prerendering-and-static-site-generation.md)                   | Accepted | `withPrerender`/`prerenderAll`, SSG to `WritableFileSystem`, `AsyncContext` concurrent SSR, and CLI API reference dogfooding                |
| ADR 34 | [Native GPU-Rendered HTML and CSS via Blitz Without WebViews](./034-blitz-gpu-ui-engine-and-per-window-document-architecture.md)                                               | Accepted | `blitz-dom`/`stylo`/`taffy`/`parley`/`vello`/`wgpu`/`winit`/`accesskit` and per-window `Document`                                           |
| ADR 35 | [Zero-Script Blitz Sandbox and Capability-Based Blob-Only Asset Loader](./035-html-css-only-ui-sandbox-and-blob-only-asset-loader.md)                                          | Accepted | Zero-JS HTML/CSS boundary, `blob:`-only resource loader, and CSS custom-property URLs                                                       |
| ADR 36 | [Vendored `rsvelte` Compiler, Upstream Svelte 5 Dual-Target Runtime, and Multi-Window Scoping](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md)   | Accepted | `vendor/rsvelte` staticlib bridge, `vendor/svelte` embedding, `patches/svelte/`, dual client/SSR runtime, and multi-window `mount()`        |
| ADR 37 | [Cross-Platform Desktop Integration and Zero-GTK Linux Architecture](./037-cross-platform-desktop-integration-and-zero-gtk-linux-architecture.md)                              | Accepted | Runtime `dlopen`, `zbus`/`ashpd` portals, `ksni` tray, Blitz menus, and modular display/theme/dialogs/pickers/menus/tray crates             |
| ADR 38 | [Content-Addressed CI Toolchain Prereleases and Atomic Release Pipeline](./038-content-addressed-ci-toolchain-prereleases-and-atomic-release-pipeline.md)                      | Accepted | `.github/workflows/` + `.github/actions/`, `ttunlov-toolchain-{llvm,hermes}-<hash>` prereleases, pinned nightly, and atomic `v*` publishing |
| ADR 39 | [Compile-Time Build Metadata (`ttunlov:platform/build`) and Toolchain Version Derivation](./039-compile-time-build-metadata-and-version-derivation.md)                          | Accepted | `ttunlov:platform/build`, constant-folded target/profile metadata, `ARCHITECTURE` alignment, and tag/SHA `TTUNLOV_VERSION` derivation       |
| ADR 40 | [Path-Filtered CI Pipeline, Reusable Setup Actions, and Selective Vendor Sync](./040-path-filtered-ci-consumer-setup-actions-and-selective-vendor-sync.md)                     | Accepted | `.github/workflows/ci.yml`, `setup-ttunlov` / `setup-ttunlov-template`, `justfile` delegation, and `sync-vendor-{hermes,rsvelte,svelte}`    |

## Subsystem Index

### AOT Engine, Crate Topology & Packaging

- [ADR 1: Ahead-of-Time Native Compilation via Static Hermes and Lean VM](./001-static-hermes-aot-compilation-and-lean-vm.md)
- [ADR 2: Capability-Scoped Workspace Crates and Two-Layer Dead-Code Stripping](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)
- [ADR 3: Bundled LLVM Driver, Zero-SDK Export Templates, and Release Binary Size Profile](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)
- [ADR 4: Pure-Rust Cross-Platform Binary Packaging, Manifest Patching, and Code Signing](./004-pure-rust-cross-platform-packaging-and-code-signing.md)
- [ADR 5: Immutable Submodule Vendoring, Reference Materials, and Build-Time Patch Policy](./005-immutable-vendoring-reference-materials-and-build-time-patching.md)
- [ADR 38: Content-Addressed CI Toolchain Prereleases and Atomic Release Pipeline](./038-content-addressed-ci-toolchain-prereleases-and-atomic-release-pipeline.md)
- [ADR 40: Path-Filtered CI Pipeline, Reusable Setup Actions, and Selective Vendor Sync](./040-path-filtered-ci-consumer-setup-actions-and-selective-vendor-sync.md)

### Language Pipeline, Toolchain & Self-Hosted CLI

- [ADR 6: Minimal Project Manifest and Deterministic Reverse-DNS Project Identifiers](./006-project-manifest-and-deterministic-project-id-derivation.md)
- [ADR 7: Browser-Aligned Local ESM Resolution, Import Maps, and Compile-Time Import Attributes](./007-browser-aligned-esm-resolution-import-maps-and-import-attributes.md)
- [ADR 8: Locked Maximum-Strictness TypeScript Profile via `tsrs` and Isolated Ambient Type Environment](./008-locked-strict-typescript-profile-and-isolated-ambient-lib.md)
- [ADR 9: Multi-Entry Rolldown Bundling, OXC Lowering, Chained Source Maps, and Symbolication](./009-multi-entry-bundling-syntax-lowering-and-chained-source-maps.md)
- [ADR 10: Isolated Toolchain Bridge Static Library and `ttunlov:toolchain/*` Modules](./010-isolated-toolchain-bridge-and-toolchain-stdlib-modules.md)
- [ADR 11: Self-Hosted TypeScript CLI, Stage-0 Bootstrap, Target Matrix, and Content-Addressed Caching](./011-self-hosted-typescript-cli-bootstrap-target-matrix-and-caching.md)
- [ADR 12: Native OXC API Reference Extraction (`ttunlov:toolchain/symbols`) and CLI Rendering](./012-native-oxc-api-reference-extraction-and-cli-rendering.md)
- [ADR 13: Hybrid `dlopen` Hot Reload and State-Preserving Hot Module Replacement](./013-hybrid-hot-reload-and-state-preserving-hmr-architecture.md)
- [ADR 14: Colocated TypeScript Test Architecture and Deferred Standard Conformance Suites](./014-colocated-typescript-test-architecture-and-deferred-conformance-suites.md)

### JSI Interop, Event Loop & Standard Library Foundations

- [ADR 15: Single-Thread JSI Affinity, Zero-Copy Memory Bridge, and Unified `ttunlov_interop` Channels](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md)
- [ADR 16: Dual-Mode Main-Thread Event Loop Dispatch and Deterministic Active-Handle Keep-Alive](./016-dual-mode-host-event-loop-and-active-handle-accounting.md)
- [ADR 17: Stdlib-First Architecture, Web API Thin Veneers, and Scoped Module Conventions](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md)
- [ADR 18: Pure-TypeScript Standard Library, Build-Time Lookup Tables, and Heavy Native Engines](./018-pure-typescript-stdlib-build-time-tables-and-heavy-native-engines.md)
- [ADR 19: Rust-Backed `Temporal`, `ICU4X` `Intl`, Native-Hooked `AsyncContext`, and Core Web Primitives](./019-rust-backed-temporal-intl-async-context-and-core-web-primitives.md)
- [ADR 20: Native Cryptography (`ttunlov:crypto/*`), Seeded Randomness, and Branded Identifiers](./020-native-cryptography-randomness-and-branded-identifiers.md)
- [ADR 21: Permanent Exclusion of Browser-Legacy APIs and Explicit Deferred Capability Registry](./021-permanently-excluded-and-deferred-platform-apis.md)

### Concurrency, OS Integration, Filesystem & CLI Libraries

- [ADR 22: Static Multi-Entry AOT Workers, Child Processes, Zero-Copy IPC, and Coordinated Locks](./022-aot-worker-threads-child-processes-ipc-and-coordinated-locks.md)
- [ADR 23: Platform Introspection, Process Control, Lifecycle Hooks, and Signal Taxonomy](./023-platform-introspection-process-control-lifecycle-and-signals.md)
- [ADR 39: Compile-Time Build Metadata (`ttunlov:platform/build`) and Toolchain Version Derivation](./039-compile-time-build-metadata-and-version-derivation.md)
- [ADR 24: Direct Subprocess Execution and Standard Stream Bridging (`ttunlov:io/shell`)](./024-direct-subprocess-execution-and-stdio-streaming.md)
- [ADR 25: Dynamic Native FFI via Pure-Rust C-ABI Trampolines (`ttunlov:io/ffi`)](./025-dynamic-native-ffi-and-wx-safe-callback-trampolines.md)
- [ADR 26: Flat Host Filesystem, Composable Virtual Filesystems, and Zero-Copy Embedded Archives](./026-host-filesystem-composable-vfs-and-zero-copy-embedded-archives.md)
- [ADR 27: Declarative Long-Flag CLI Framework (`ttunlov:cli/*`) and Pluggable Stream Logger (`ttunlov:io/logger`)](./027-declarative-cli-framework-option-loaders-and-stream-logger.md)

### Networking & Web Application Stack

- [ADR 28: Pure-Rust TLS Verification, Fail-Fast Binding, and Unified HTTP/1.1–3 Server and Fetch Client](./028-rustls-tls-unified-http1-http2-http3-server-and-fetch-client.md)
- [ADR 29: In-Handler WebSocket and HTTP/3 WebTransport Protocol Upgrades](./029-http-upgrade-websocket-and-http3-webtransport-architecture.md)
- [ADR 30: Sans-IO WebRTC Data Channels and Single-Port ICE-Lite Server Multiplexing](./030-sans-io-webrtc-data-channels-and-ice-lite-udp-multiplexing.md)
- [ADR 31: Raw Transport Sockets: TCP, UDP, QUIC, and Unix Domain Sockets](./031-raw-tcp-udp-quic-and-unix-domain-socket-transports.md)
- [ADR 32: Modular Web Application Framework, Typed Co-Located RPC, VFS Routes, and Pure SSR Loaders](./032-modular-webapp-framework-typed-rpc-vfs-routes-and-ssr-loaders.md)
- [ADR 33: Declarative Route Prerendering and Static Site Generation (`ttunlov:webapp/prerender`)](./033-declarative-route-prerendering-and-static-site-generation.md)

### Native GPU UI, Svelte 5 & Desktop Chrome

- [ADR 34: Native GPU-Rendered HTML and CSS via Blitz Without WebViews](./034-blitz-gpu-ui-engine-and-per-window-document-architecture.md)
- [ADR 35: Zero-Script Blitz Sandbox and Capability-Based Blob-Only Asset Loader](./035-html-css-only-ui-sandbox-and-blob-only-asset-loader.md)
- [ADR 36: Vendored `rsvelte` Compiler, Upstream Svelte 5 Dual-Target Runtime, and Multi-Window Scoping](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md)
- [ADR 37: Cross-Platform Desktop Integration and Zero-GTK Linux Architecture](./037-cross-platform-desktop-integration-and-zero-gtk-linux-architecture.md)
