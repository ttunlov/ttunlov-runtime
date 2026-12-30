# ADR 16: Dual-Mode Host Event Loop and Active-Handle Accounting

## Context

`ttunlov` targets both headless CLI or server applications and GPU-rendered desktop and mobile GUI applications using the same host runtime crate (`crates/ttunlov_host_runtime`). Desktop and mobile windowing systems—particularly macOS `AppKit`, iOS `UIKit`, Windows Win32, and Android `NativeActivity`—require the platform GUI event loop to own the process's main OS thread. Conversely, headless CLI tools and network daemons must not link or initialize `winit`, `vello`, or `wgpu` ([ADR 2](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)) and must block efficiently with zero busy-polling when idle.

At the same time, the runtime requires deterministic process exit semantics. If the event loop relies on fixed polling intervals or treats passive lifecycle observers as keep-alive work, CLI commands hang after finishing their tasks. Conversely, if background `tokio` tasks, open servers, or active windows are not tracked explicitly, the runtime risks terminating prematurely while asynchronous work is still in flight.

## Decision

We will dispatch main-thread ownership at startup inside `crates/ttunlov_host_runtime` (`main`, `android_main`, and `launcher.o`) by inspecting `ttunlov_app_config.ui_main_loop_hook`. When `ui_main_loop_hook` is `NULL` (headless mode), `crates/ttunlov_host_runtime` will run a multi-threaded `tokio` I/O reactor on background threads and run the main JS thread's completion loop directly on the main OS thread, blocking on the lock-free MPSC completion and timer queue with zero busy-polling. When `ui_main_loop_hook` is non-`NULL` (GUI mode), `crates/ttunlov_host_runtime` will delegate the main OS thread to `ttunlov_app_window_main_loop` in `crates/ttunlov_app_window` running `winit`'s `ApplicationHandler` loop; background `tokio` completions will wake `winit` via `EventLoopProxy::send_event()`, pumping queued JS callbacks and `runtime.drainMicrotasks()` immediately before Blitz recalculates `stylo`/`taffy` layout, advances WAAPI and `requestAnimationFrame` callbacks, and submits dirty frames to `vello`/`wgpu`.

```mermaid
flowchart TD
  Entry["Entry point: main / android_main / launcher.o"] --> Check{"ttunlov_app_config.ui_main_loop_hook == NULL?"}
  Check -- "Yes (Headless)" --> Headless["Main OS thread blocks on MPSC + timer queue"]
  Headless --> PumpH["Drain JS callbacks + runtime.drainMicrotasks()"]
  PumpH --> Accounting{"Active-handle count == 0?"}
  Check -- "No (GUI)" --> Winit["Delegate main thread to winit ApplicationHandler"]
  Winit --> Wake["tokio wakes via EventLoopProxy::send_event()"]
  Wake --> PumpG["Drain JS callbacks + runtime.drainMicrotasks()"]
  PumpG --> Blitz["Blitz stylo/taffy layout + WAAPI/rAF + vello/wgpu frame"]
  Blitz --> Accounting
  Accounting -- "No" --> Check
  Accounting -- "Yes" --> BeforeExit["Fire onBeforeExit"]
  BeforeExit --> Recheck{"Active-handle count == 0?"}
  Recheck -- "No" --> Check
  Recheck -- "Yes" --> Exit["Fire onExit(0) and terminate cleanly"]
```

We will govern process lifetime through an explicit deterministic active-handle counter per runtime. The counter is incremented by the in-flight `__boot(__native, entryId)` bootstrap `Promise` ([ADR 9](./009-multi-entry-bundling-syntax-lowering-and-chained-source-maps.md)), pending async I/O operations, active `setTimeout`/`setInterval`/`requestIdleCallback`/`requestAnimationFrame`/`scheduler.postTask` timers (tracked through the shared `WakeHandleMap` in `ttunlov_host_runtime::event_loop`, which automatically evicts one-shot entries upon firing to prevent unbounded growth), open `ttunlov:net/*` servers and sockets, active `FileSystemObserver` watchers, open started `MessagePort` and `BroadcastChannel` instances, running child `Worker` handles, active `onSignal` subscriptions, and open `ttunlov:app/window` `Window` or `ttunlov:app/tray` `TrayIcon` instances. Passive lifecycle observers (`onBeforeExit`, `onExit`, `onSuspend`, `onResume`, `onMemoryWarning`, `onSystemThemeChange`, `onDisplayChange` in [ADR 23](./023-platform-introspection-process-control-lifecycle-and-signals.md)) will never increment the active-handle count. When the count reaches `0`, the runtime fires `onBeforeExit`; if the count remains `0` after `onBeforeExit` completes, the runtime fires `onExit(0)` and exits cleanly.

## Status

Accepted

## Consequences

Headless binaries avoid linking windowing and GPU dependencies while achieving zero-CPU idle blocking, and GUI binaries satisfy strict OS main-thread constraints without sacrificing single-thread JSI affinity ([ADR 15](./015-jsi-thread-affinity-zero-copy-memory-bridge-and-interop-channels.md)) or frame-synchronized Blitz rendering ([ADR 34](./034-blitz-gpu-ui-engine-and-per-window-document-architecture.md)). Deterministic handle accounting ensures CLI scripts exit immediately when work finishes and allows `onBeforeExit` handlers to schedule final cleanup work that extends lifetime only if it registers a new active handle.

The trade-off is that every subsystem in `ttunlov` that introduces asynchronous or persistent work must maintain balanced increment and decrement transitions on the active-handle counter; a missed decrement will hang process exit, while a premature decrement will terminate the runtime before work completes.
