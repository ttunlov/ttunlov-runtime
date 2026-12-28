# ADR 35: Zero-Script Blitz Sandbox and Capability-Based Blob-Only Asset Loader

## Context

In [ADR 34](./034-blitz-gpu-ui-engine-and-per-window-document-architecture.md), the runtime adopts Blitz to render HTML and CSS natively on the GPU. Even without a browser JavaScript VM, an HTML and CSS engine that resolves external URLs or interprets inline script hooks can introduce unintended network requests, local filesystem disclosure, or bypasses around the application's capability boundaries. For example, permitting `http://` or `https://` URLs inside `<img src>` or CSS `url(...)` would let untrusted markup exfiltrate data via pixel beacons, while permitting `file://`, `data:`, or `embedded://` schemes inside HTML/CSS would allow markup strings to smuggle inline payloads or read bundled assets without going through explicit TypeScript asset management.

At the same time, applications and Svelte 5 components still need a straightforward way to display decoded images, custom fonts, and dynamic CSS backgrounds backed by embedded resources, user-picked files, or fetched bytes. Because CSS does not expand `var()` inside `url(...)` functions, dynamic asset URLs also need a safe mechanism to flow from TypeScript into `stylo` stylesheets without relaxing scheme restrictions.

## Decision

We will enforce a strict HTML and CSS-only rendering boundary in Blitz paired with a capability-based `blob:`-only resource loader. Blitz will ignore and never execute `<script>` elements, `javascript:` URLs, or inline HTML event handler attributes such as `onclick`, `onload`, and `onerror`; all application logic and event listeners attached via `addEventListener` will execute exclusively inside the AOT-compiled Static Hermes runtime.

Every external resource reference in HTML or CSS—including `<img src>`, `@font-face`, CSS `url(...)`, and `<link>`—must use a `blob:ttunlov/<uuid>` URL minted explicitly by TypeScript via `URL.createObjectURL(blob)` ([ADR 19](./019-rust-backed-temporal-intl-async-context-and-core-web-primitives.md)) and resolved directly from Rust's process-local Object URL registry. All other URI schemes, specifically `http://`, `https://`, `file://`, `data:`, and `embedded://`, will be hard-blocked at the Blitz resource loader boundary so Blitz never initiates network connections or reads filesystem or embedded virtual filesystem paths on its own. To pass dynamic `blob:` URLs into CSS stylesheets, components will assign the `url("blob:...")` value to a CSS custom property (such as `style:--bg={\`url("${hero.url}")\`}`paired with`background-image: var(--bg);`), which `stylo`will evaluate natively under the same`blob:`-only loader guard.

## Status

Accepted

## Consequences

Markup and stylesheets rendered by Blitz cannot trigger implicit network requests, exfiltrate state via tracking pixels, execute injected inline scripts, or bypass `ttunlov:io/filesystem` and `ttunlov:shared/assets` capability checks. Every asset displayed in the UI has an explicit, revocable lifetime tied to `URL.createObjectURL(blob)` and `URL.revokeObjectURL()` (or `acquireAsset()` in [ADR 36](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md)), preventing unbounded memory retention of decoded images and fonts.

As a trade-off, developers cannot drop third-party HTML snippets containing `data:` URIs, remote CDN image links, or inline `onclick="..."` handlers into `innerHTML` and expect them to load or run. All remote or disk-backed media must first be fetched or read in TypeScript and wrapped in a `Blob` before Blitz will render it.
