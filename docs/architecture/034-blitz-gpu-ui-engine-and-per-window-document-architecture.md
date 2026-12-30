# ADR 34: Native GPU-Rendered HTML and CSS via Blitz Without WebViews

## Context

Desktop and mobile runtimes that render HTML and CSS interfaces typically embed operating-system WebViews such as `WKWebView` on macOS and iOS, `WebView2` on Windows, `WebKitGTK` on Linux, and Android `WebView`. Relying on OS WebViews introduces a second JavaScript engine alongside Static Hermes, forces asynchronous serialization across an IPC or bridge boundary for every DOM update, creates cross-platform layout and CSS feature divergence across three distinct browser engines, and pulls in heavy system libraries such as `libwebkit2gtk` and GTK3 on Linux or Edge WebView2 redistributable dependencies on Windows.

An alternative is embedding a self-contained pure-Rust HTML and CSS engine that renders directly to the GPU without a secondary JavaScript runtime. That approach eliminates engine divergence and IPC marshaling overhead, though it trades away full browser-engine breadth (such as arbitrary legacy DOM APIs, WebGL, or built-in DevTools) in exchange for a deterministic, link-time-strippable native UI stack.

## Decision

We will replace all OS WebViews with the pure-Rust Blitz rendering stack housed in `crates/ttunlov_app_window`, compiling and linking UI code strictly when an application imports `ttunlov:app/*` modules. When zero `ttunlov:app/*` modules are imported, `app_config.c` will set `ui_main_loop_hook = NULL` and omit all `ttunlov_register_app_*` initializers (and `ttunlov_app_window_main_loop`) so `lld` (`--gc-sections` and `-dead_strip`) strips 100% of `crates/ttunlov_app_*` from headless binaries ([ADR 2](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)).

```mermaid
flowchart LR
  SH["Static Hermes (JSI Main Thread)"] -->|"DOM mutations"| DOM["blitz-dom + html5ever (Retained Light DOM)"]
  DOM -->|"Selector & cascade"| STYLO["stylo (CSS Variables, calc, @media, .svelte-*)"]
  STYLO -->|"Box & text layout"| LAYOUT["taffy (Flexbox/Grid) + parley (Shaping/IME)"]
  LAYOUT -->|"GPU scene & a11y"| RENDER["vello / wgpu (Metal/Vulkan/DX12) + accesskit"]
  RENDER -->|"Window & VSync events"| WINIT["winit (Win32/AppKit/UIKit/Wayland/X11/Android)"]
  WINIT -->|"Capture -> Target -> Bubble"| SH
```

Inside `crates/ttunlov_app_window`, `blitz-dom` and `html5ever` will maintain the retained Light DOM, `<template>` cloning, mutation hooks, and full capture-to-target-to-bubble UI event dispatch (`addEventListener`, `dispatchEvent`, `stopPropagation`, `stopImmediatePropagation`, `preventDefault`, and `composedPath()`). `stylo` will evaluate CSS selectors, custom properties, `calc()`, `@media` queries, interactive pseudo-classes, and `.svelte-*` scoped rules, feeding `taffy` for Flexbox, Grid, and block/inline layout and `parley` for system font discovery, Unicode/RTL/CJK/emoji shaping, line breaking, and text selection/IME. `vello` over `wgpu` will rasterize frames onto Metal (macOS/iOS), Vulkan (Linux/Android), and DirectX 12 (Windows) surfaces managed by `winit`, while `accesskit` will expose native accessibility trees via Windows UIA, macOS/iOS NSAccessibility, Linux AT-SPI over `zbus`, and Android `AccessibilityNodeInfo`.

Each `Window` returned by `openWindow()` will own an isolated `Document` (`win.document`), alongside `win.getComputedStyle()`, `win.matchMedia()`, and `SVGGeometryElement.prototype.getTotalLength()`, relying on Blitz and `stylo`'s native CSS transitions and `@keyframes` animations rather than a custom Rust WAAPI engine (`element.animate()` throws `WindowError`). All `ttunlov:app/*` APIs will enforce main-thread affinity, throwing or rejecting with `WindowError` if invoked from a worker thread (`isWorker === true`, see [ADR 15](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md) and [ADR 22](./022-aot-worker-threads-child-processes-ipc-and-coordinated-locks.md)). Desktop platforms will support multiple concurrent `Window` instances, whereas single-surface mobile platforms (`android` and `ios`) will attach the first `openWindow()` call to the primary native surface—ignoring desktop-only geometry hints (`x`, `y`, `resizable`, `decorations`, `alwaysOnTop`, `icon`)—and reject any second concurrent `openWindow()` with `WindowError`. User-initiated close attempts will invoke `onCloseRequested` handlers sequentially (supporting synchronous or asynchronous `boolean` vetoes), while explicit programmatic disposal via `[Symbol.asyncDispose]()` will bypass `onCloseRequested` and close the window unconditionally.

## Status

Accepted

## Consequences

Applications gain uniform HTML and CSS rendering across all five target platforms with direct JSI-to-Rust DOM mutation and zero secondary JavaScript VM overhead. Headless servers and CLI tools incur zero binary size or dynamic-linker penalty because `lld` eliminates the entire UI stack when `ttunlov:app/*` is unreferenced.

In exchange, the runtime supports a curated HTML, CSS, and SVG surface rather than the full web platform; APIs outside Blitz's `blitz-dom`, `stylo`, `taffy`, and `parley` capabilities remain unavailable unless explicitly implemented. Maintainers must also track upstream Blitz, `stylo`, `vello`, and `wgpu` releases and test GPU driver compatibility across Metal, Vulkan, and DirectX 12. Security sandboxing for assets and scripts within Blitz is governed separately in [ADR 35](./035-html-css-only-ui-sandbox-and-blob-only-asset-loader.md), and Svelte 5 compilation and multi-window scoping are specified in [ADR 36](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md).
