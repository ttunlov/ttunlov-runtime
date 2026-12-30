# ADR 37: Cross-Platform Desktop Integration and Zero-GTK Linux Architecture

## Context

Beyond rendering HTML and CSS inside a window ([ADR 34](./034-blitz-gpu-ui-engine-and-per-window-document-architecture.md)), desktop and mobile applications frequently require OS-level metrics and native chrome: monitor topology and safe-area insets, OS color scheme and accent colors, native modal dialogs, desktop menu bars and context menus, and system tray icons. Bundling all of these bindings into a single monolithic UI crate would force mobile applications or simple single-window tools to compile and link unused desktop APIs, undermining capability-scoped dead-code stripping ([ADR 2](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)).

On Linux, conventional Rust desktop toolkits link dynamically against `libgtk-3`, `libwebkit2gtk`, `libappindicator` or `libayatana-appindicator`, and C libraries discovered via `pkg-config`. That linkage breaks execution on minimal Wayland or headless environments lacking GTK3, requires target GTK sysroots for cross-compilation from macOS or Windows (conflicting with [ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)), and ties executables to newer distribution `glibc` or C++ ABIs.

## Decision

We will prohibit GTK3, `libwebkit2gtk`, `libappindicator`, `libayatana-appindicator`, and C `pkg-config` desktop linkage on Linux—limiting Linux ELF linkage strictly to baseline `glibc` 2.28 system libraries (`libc`, `libm`, `libdl`, and `libpthread`)—and split native desktop and mobile chrome into five independently dead-strippable workspace crates covering `ttunlov:app/display`, `ttunlov:app/theme`, `ttunlov:app/dialogs` (`ttunlov_app_dialogs` and `ttunlov_app_pickers`), and `ttunlov:app/tray`, alongside pure-TS `ttunlov:app/menu`.

On Linux, `winit` and `wgpu`/`ash` will load Wayland, X11, and Vulkan ICD libraries dynamically via `dlopen` (`libdl`), while desktop services communicate over `AF_UNIX` sockets using pure-Rust `zbus`: `accesskit` speaks AT-SPI, `ashpd` drives XDG Desktop Portals (`FileChooser` pickers for [ADR 26](./026-host-filesystem-composable-vfs-and-zero-copy-embedded-archives.md) and `Settings` for theme, accent color, and locale), and dedicated D-Bus clients target `org.freedesktop.Notifications`, `org.freedesktop.ScreenSaver`, `org.freedesktop.login1`, and NetworkManager.

Across all five target platforms, each capability crate will expose explicit platform availability and typed errors:

1. **Display & Theme (`crates/ttunlov_app_display`, `crates/ttunlov_app_theme`):** `ttunlov_app_display` reports monitor `bounds`, `workArea`, `refreshRateHz`, `scaleFactor`, and `onDisplayChange` in logical CSS pixels (`physical / scaleFactor`), plus mobile `safeAreaInsets` for iOS Dynamic Island/Home Indicator and Android system bars/cutouts. `ttunlov_app_theme` exposes `colorScheme`, `contrast`, `reducedMotion`, and lowercase `#rrggbb` `accentColor` across Windows, macOS, Linux XDG Settings Portal, and Android Material You, synchronizing preferences directly with Blitz `stylo` `@media` evaluation.
2. **Modal Dialogs & File Pickers (`crates/ttunlov_app_dialogs`, `crates/ttunlov_app_pickers`):** `ttunlov_app_dialogs` presents native desktop alerts, confirmations (`alert()`, `confirm()`, `ask()`, `askCancelable()`), text prompts (`prompt()`, `promptMultiline()`, `promptPassword()`), and RGB color pickers (`pickColor()`) via `rustydialogs` (Win32 on Windows, AppleScript on macOS, and zero-GTK `kdialog`/`zenity` executables on Linux), rejecting with `UnsupportedPlatformError` on mobile and `DialogError` when no display server is available or a parent window is disposed. Native file and directory pickers live in the decoupled `crates/ttunlov_app_pickers` crate (`CapabilityId::AppPickers`, independent of `ttunlov_app_window` and `rustydialogs`, using `zbus` XDG Desktop Portals on Linux).
3. **Menus & System Tray (`stdlib/app/menu.ts`, `crates/ttunlov_app_tray`):** `ttunlov:app/menu` validates `"CmdOrCtrl+..."` accelerators, unique item `id` trees, item mutations, and handle lifecycles (`MenuError`) in pure TypeScript (`stdlib/app/menu.ts`) with zero native crate linkage until platform-native menu backends are added. `ttunlov_app_tray` manages status icons via `tray-icon` on Windows and macOS and pure-Rust `ksni` over `zbus` (`org.kde.StatusNotifierItem` and `com.canonical.dbusmenu`) on Linux, decoding PNG/ICO icon bytes (`TrayIconError`) and registering an active handle with the host event loop ([ADR 16](./016-dual-mode-host-event-loop-and-active-handle-accounting.md)) so windowless tray agents stay alive until disposed. Both modules reject with `UnsupportedPlatformError` on mobile.

## Status

Accepted

## Consequences

Linux executables remain portable across baseline `glibc` 2.28 distributions and cross-compile from any host OS without GTK sysroots or `pkg-config`, while headless binaries omit all display and D-Bus code via `lld` stripping. Splitting display, theme, dialogs, menus, and tray into five crates lets each graphical application link only the OS chrome it uses, supports windowless tray agents cleanly, and gives mobile callers deterministic `UnsupportedPlatformError` rejections for desktop-only APIs.

Conversely, Linux environments lacking an XDG Desktop Portal service, `kdialog`/`zenity` binaries, or a `StatusNotifierWatcher` host will reject unavailable dialogs or tray creation with `DialogError` or `TrayIconError`, and Blitz-rendered Linux menus follow Blitz styling rather than GTK3 widget themes. Maintaining five crates also increases workspace registration surface area, and cross-platform callers targeting both desktop and mobile must handle `UnsupportedPlatformError` explicitly.
