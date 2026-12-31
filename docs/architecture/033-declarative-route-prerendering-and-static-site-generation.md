# ADR 33: Declarative Route Prerendering and Static Site Generation

## Context

Pure server-rendered Svelte 5 web applications and HTTP endpoints ([ADR 32](./032-modular-webapp-framework-typed-rpc-vfs-routes-and-ssr-loaders.md)) frequently mix dynamic per-request handlers with pages and endpoints whose output is static or enumerable at startup or build time—such as marketing pages, documentation routes, `/sitemap.xml`, `/robots.txt`, and parameterized `/posts/:slug` pages. Re-rendering unchanging views on every request wastes CPU, while exporting a static site for CDN hosting or `--embed-directory` packaging ([ADR 26](./026-host-filesystem-composable-vfs-and-zero-copy-embedded-archives.md)) should reuse the exact same route definitions without bespoke per-project rendering loops.

At the same time, prerendering must compose cleanly with both Svelte views and non-Svelte endpoints without coupling `ttunlov:webapp/router` or `ttunlov:webapp/svelte` to prerender metadata, and without requiring a Node.js/Vite build server or fragile HTML link crawling. Executing multiple Svelte 5 SSR renders concurrently during prerendering also requires concurrency-safe server render context isolation so parallel renders never clobber shared module state.

## Decision

We will provide declarative, transport-agnostic route prerendering and static site generation in a dedicated pure-TypeScript module `ttunlov:webapp/prerender` (`stdlib/webapp/prerender.ts`):

1. **Composable Route Tagging (`withPrerender`):** `withPrerender(prerender, ...routes)` flattens any `RouteItem` tree (views, layouts, boundaries, groups, endpoints, and VFS static routes) and attaches an enumerable symbol-keyed `PrerenderRule` (`true`, `false`, or a sync/async `() => entries` function returning parameter records for parameterized routes). Innermost `withPrerender()` rules take precedence so `withPrerender(false, ...)` opts individual dynamic routes out of an enclosing `withPrerender(true, ...)` or `prerenderAll: true`. Neither `ttunlov:webapp/router` nor `ttunlov:webapp/svelte` carries prerender-specific options or `<script module>` scanning.
2. **Symmetric Selection Across In-Memory and File-System Modes:** Both `prerenderRoutes(routes, options?)` (startup in-memory cache with precomputed `Content-Length`, deterministic strong `ETag`, `If-None-Match` `304`, `HEAD`, and live fallback for un-prerendered parameters or non-`GET`/`HEAD` methods) and `prerenderRoutesToFileSystem(routes, options)` (static site generation to any `WritableFileSystem` via `createWritableVirtualFileSystem`) share identical selection rules: only `withPrerender(...)` routes are prerendered by default, while `prerenderAll: true` prerenders every route except those explicitly opted out via `withPrerender(false, ...)`. Parameterized routes given `true` without an entries callback throw a `TypeError` immediately.
3. **Static Directory Enumeration & File Formats:** `defineStaticDirectory()` in `stdlib/webapp/vfs.ts` attaches internal read-only filesystem and glob metadata so both `prerenderRoutes()` and `prerenderRoutesToFileSystem()` automatically enumerate matching static assets. `prerenderRoutesToFileSystem()` preserves file extensions verbatim (`.xml`, `.txt`, `.json`, `.css`) and maps extensionless HTML routes using `PRERENDER_FILE_FORMAT` (`"directory"` for `about/index.html` by default, or `"file"` for `about.html`).
4. **Concurrent SSR Safety & CLI Integration:** Svelte 5's server `render-context.js` in `patches/svelte/0002-remove-dynamic-import-in-server-runtime.patch` ([ADR 36](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md)) is backed by native `AsyncContext.Variable` (with a race-free serialized fallback) so concurrent `render()` calls execute safely in parallel. The self-hosted CLI documentation generator (`cli/commands/api-reference.ts` and `cli/shared/api-reference/routes.ts`, [ADR 12](./012-native-oxc-api-reference-extraction-and-cli-rendering.md)) models both HTML and Markdown API reference outputs as `defineRouter`, `defineLayout` (providing `ApiReferenceContext` via Svelte `setContext`/`getContext`), `defineView`, and `defineConstantFile` trees emitted via `prerenderRoutesToFileSystem(..., { prerenderAll: true })`.

## Status

Accepted

## Consequences

Applications can cache static views, endpoints, and VFS directories in memory at server startup or export a complete static site to disk or an in-memory VFS using the exact same route definitions, with zero build-plugin magic and deterministic parameterized-route expansion. Exercising `ttunlov:webapp/*` and `prerenderRoutesToFileSystem` directly inside `cli/commands/api-reference.ts` continuously validates the full pure-SSR and SSG pipeline on every documentation build.

Because prerendered responses are rendered once with a synthetic `GET` request (defaulting to `http://localhost`), routes that depend on per-request cookies, authentication, or per-request CSP nonces must remain dynamic (`withPrerender(false, ...)`). Hydrated SSG emitting client JS/CSS bundles alongside prerendered HTML remains decoupled until browser ESM bundling and hybrid MPA hydration are introduced.
