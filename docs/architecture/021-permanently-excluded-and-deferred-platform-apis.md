# ADR 21: Permanently Excluded and Deferred Platform APIs

## Context

Because `ttunlov` exposes a rich set of standard Web APIs on `globalThis`, future contributors could reasonably wonder whether omitted browser APIs were forgotten, intentionally deferred for a later design pass, or permanently incompatible with Static Hermes AOT compilation ([ADR 1](./001-static-hermes-aot-compilation-and-lean-vm.md)), mobile W^X constraints, and `ttunlov:*` native boundaries ([ADR 17](./017-stdlib-first-web-api-thin-veneers-and-scoped-module-conventions.md)). Without an explicit registry, reviewers risk either re-implementing redundant browser-legacy abstractions or inadvertently introducing capabilities that violate AOT security and binary-size invariants.

## Decision

We will permanently exclude seven browser-legacy and JIT-dependent API categories from `ttunlov`, and track nine unimplemented or deferred capability and verification categories in an explicit deferred registry pending dedicated future specifications:

### Permanently Excluded API Categories

1. **`WebAssembly` (`WebAssembly.*`):** Excluded because iOS/mobile W^X and JIT restrictions prohibit dynamic machine-code generation and embedding a WASM runtime conflicts with AOT binary-size goals.
2. **Dynamic Code Evaluation (`eval()`, `new Function()`, `ShadowRealm`):** Physically excluded by Static Hermes Lean mode, which omits the runtime JS parser and bytecode compiler.
3. **IndexedDB (`indexedDB`, `IDBFactory`, `IDBDatabase`):** Excluded in favor of File System Access (`FileSystemSyncAccessHandle` and `navigator.storage.getDirectory()`, [ADR 26](./026-host-filesystem-composable-vfs-and-zero-copy-embedded-archives.md)), `caches`, and `localStorage` / `ttunlov:io/keyvalues`.
4. **URL-Based Web Workers (`Worker`, `SharedWorker`, `ServiceWorker`):** Excluded because URL script loading conflicts with AOT compilation; replaced by `spawnModule()` in `ttunlov:concurrency/threads` and `forkModule()` in `ttunlov:concurrency/processes` ([ADR 22](./022-aot-worker-threads-child-processes-ipc-and-coordinated-locks.md)).
5. **Browser Page Lifecycle Events (`"load"`, `"DOMContentLoaded"`, `"beforeunload"`, `"unload"`, `"pagehide"`, `"pageshow"` on `globalThis`):** Excluded because `ttunlov` has no single ambient document on `globalThis`; replaced by `ttunlov:runtime/lifecycle` ([ADR 23](./023-platform-introspection-process-control-lifecycle-and-signals.md)) and `ttunlov:app/window`.
6. **Legacy & Browser-Coupled Networking/State APIs (`XMLHttpRequest`, `CookieStore`, `ReportingObserver`, `PushManager`, `BackgroundFetchManager`, `SyncManager`):** Excluded in favor of `fetch()`, `WebSocket`, and `WebTransport`.
7. **Browser Fingerprinting & Legacy `navigator` Globals:** Excluded, covering `navigator.userAgent`, `navigator.userAgentData`, `navigator.platform`, `navigator.deviceMemory`, `navigator.plugins`, `navigator.mimeTypes`, `navigator.webdriver`, `navigator.registerProtocolHandler()`, `navigator.requestMediaKeySystemAccess()`, and frozen legacy properties (`appCodeName`, `appName`, `appVersion`, `product`, `productSub`, `vendor`, `vendorSub`).

### Explicitly Deferred Capability Registry

1. **ECMAScript Additions:** `JSON.rawJSON()`, `JSON.isRawJSON()`, `JSON.parse()` reviver `context.source`, `SharedArrayBuffer`, and `Atomics` (`add`, `sub`, `and`, `or`, `xor`, `load`, `store`, `exchange`, `compareExchange`, `isLockFree`, `wait`, `notify`, `waitAsync`, `pause`).
2. **Graphics, Canvas, Audio & Media:** WebGPU (`navigator.gpu`, `GPU*`), 2D Canvas and `OffscreenCanvas`, `ImageBitmap`, `ImageData`, Web Audio (`AudioContext`, `OfflineAudioContext`, `AudioWorklet`, `AudioNode`), WebCodecs, Web MIDI, Web Speech, and Media Capture (`navigator.mediaDevices`, `MediaStream`, `MediaRecorder`, `navigator.mediaCapabilities`).
3. **Device, Sensors, Location & Hardware I/O:** Geolocation, Gamepad, Network Information (`navigator.connection`), Vibration, Generic Sensors (`Accelerometer`, `Gyroscope`, `Magnetometer`, `AmbientLightSensor`, and related sensors), Direct Hardware I/O (WebUSB, WebHID, Web Serial, Web Bluetooth, Web NFC), `navigator.maxTouchPoints`, and `navigator.sendBeacon()`.
4. **Authentication, Vision, ML & OS Utilities:** Credential Management & WebAuthn, Compute Pressure, `IdleDetector`, Contact Picker, Shape Detection, Launch Handler, WebNN, Local Font Access, `EyeDropper`, `PaymentRequest`/`PaymentResponse`, and WebOTP.
5. **Headless Markup, Sanitization, Geometry, Data & Reactive Utilities:** Headless markup/XML (`DOMParser`, `XMLSerializer`, `XPathEvaluator`), HTML Sanitization & Trusted Types (`Sanitizer`, `trustedTypes`), CSS Typed OM and `CSS.escape()`, Geometry Primitives (`DOMMatrix*`, `DOMPoint*`, `DOMRect*`, `DOMQuad`), `FileReaderSync`, `PerformanceResourceTiming`, `PerformanceServerTiming`, `navigator.storageBuckets`, and WICG `Observable`.
6. **Modern Convenience Methods on Included Web APIs:** `ClipboardItem` (`navigator.clipboard.read()` and `write()`), `URL.parse()`, `URL.canParse()`, `AbortSignal.timeout()`, `AbortSignal.any()`, `AbortSignal.abort()`, and `.bytes()` on `Blob`, `Request`, and `Response`.
7. **Extended Packaging, Production Signing & Multi-Instance Storage Locking:** Extended `ttunlov.toml` fields for custom icons, platform permissions, Android keystores, macOS Developer ID certificates, and iOS `.p12`/`.mobileprovision` credentials, as well as cross-instance OS file-lock coordination for `localStorage` and `navigator.locks` across independently launched desktop processes outside a single `fork()` tree.
8. **Windows Named Pipes (`ttunlov:net/named-pipes`, `@supports windows`):** Windows-only local IPC complement to `ttunlov:net/unix` ([ADR 31](./031-raw-tcp-udp-quic-and-unix-domain-socket-transports.md)); deferred until Windows host runtime targets are built out.
9. **Official Web Platform & ECMAScript Conformance Suites (WPT & Test262):** Dedicated conformance coverage for global Web APIs (`stdlib/web/*`) and built-in ECMAScript APIs (`stdlib/js/*`) is deferred to adapted subsets of WPT and Test262 ([ADR 14](./014-colocated-typescript-test-architecture-and-deferred-conformance-suites.md)) rather than hand-rolled `*.test.ts` files.

## Status

Accepted

## Consequences

Establishing an explicit boundary between permanently excluded APIs and deferred capabilities prevents scope creep, preserves AOT Lean VM guarantees, and gives future contributors a clear roadmap of subsystems that require dedicated ADRs before implementation.

On the negative side, third-party packages that assume `eval()`, `WebAssembly`, `indexedDB`, `XMLHttpRequest`, or URL-based `Worker` will not run without adaptation, and applications needing deferred capabilities such as WebGPU, 2D Canvas, Web Audio, or `SharedArrayBuffer` must wait for their corresponding future specifications.
