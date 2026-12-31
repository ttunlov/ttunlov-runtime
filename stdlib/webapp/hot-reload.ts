/**
 * `ttunlov:webapp/hot-reload`: Browser live-reload SSE channels, HTML script
 * injection middleware, and development SPA / hybrid-MPA routes
 * (`createLiveReloadMiddleware`, `defineDevSPA`, `defineLiveReloadChannel`,
 * `renderLiveReloadScript`, `withDevMPA`, `withLiveReload`) supporting SSR,
 * SSG development, SPA, and hybrid-MPA workflows.
 *
 * @module
 */

import type { BrowserBundleAsset, BrowserBundleResult } from "ttunlov:toolchain/bundling";
import type { RebuildWatchSession } from "ttunlov:toolchain/hot-reload";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { MPAOptions } from "ttunlov:webapp/mpa";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback, Route, RouteItem } from "ttunlov:webapp/router";
import type { SPAOptions, SPAShellOptions } from "ttunlov:webapp/spa";
import { encodeText as encodeHTMLEntities } from "ttunlov:encoding/entities";
import { uuidv7 } from "ttunlov:identifiers/uuid";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { joinPathname } from "ttunlov:platform/url";
import { runWithHotReloadScope } from "ttunlov:webapp/_internal/scopes";
import {
  createBundleAssetResponse,
  createHTMLTransformMiddleware,
  createUTF8HTMLResponse,
  normalizeBasePath,
  resolveBundleEntry,
  splitOptionalRouteOptions,
} from "ttunlov:webapp/_internal/shared";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { injectHydrationIntoHTML } from "ttunlov:webapp/mpa";
import { defineEndpoint, defineStreamChannel } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";
import { renderSPAShell } from "ttunlov:webapp/spa";
import { withSSG } from "ttunlov:webapp/ssg";

/**
 * Configuration options for `withDevMPA()`.
 *
 * @example
 * ```ts
 * import type { DevMPAOptions } from "ttunlov:webapp/hot-reload";
 *
 * const options: DevMPAOptions = {
 *   mountID: "app",
 *   reloadPath: "/__ttunlov_reload",
 * };
 * console.log(options.reloadPath);
 * ```
 */
export interface DevMPAOptions extends MPAOptions {
  /**
   * SSE endpoint pathname for live-reload events.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
}

/**
 * Configuration options for `defineDevSPA()`.
 *
 * @example
 * ```ts
 * import type { DevSPAOptions } from "ttunlov:webapp/hot-reload";
 *
 * const options: DevSPAOptions = {
 *   reloadPath: "/__ttunlov_reload",
 *   title: "My App (Dev)",
 * };
 * console.log(options.reloadPath);
 * ```
 */
export interface DevSPAOptions extends SPAOptions {
  /**
   * SSE endpoint pathname for live-reload events.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
}

/**
 * Configuration options for `defineLiveReloadChannel()`.
 *
 * @example
 * ```ts
 * import type { LiveReloadChannelOptions } from "ttunlov:webapp/hot-reload";
 *
 * const options: LiveReloadChannelOptions = {};
 * console.log(options.session);
 * ```
 */
export interface LiveReloadChannelOptions {
  /** Optional `RebuildWatchSession<BrowserBundleResult>` streaming `css`, `reload`, and `error` events. */
  readonly session?: RebuildWatchSession<BrowserBundleResult>;
}

/**
 * Configuration options for `createLiveReloadMiddleware()`.
 *
 * @example
 * ```ts
 * import type { LiveReloadMiddlewareOptions } from "ttunlov:webapp/hot-reload";
 *
 * const options: LiveReloadMiddlewareOptions = {
 *   reloadPath: "/__ttunlov_reload",
 * };
 * console.log(options.reloadPath);
 * ```
 */
export interface LiveReloadMiddlewareOptions {
  /**
   * SSE endpoint pathname to connect `EventSource` to.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
}

/**
 * Configuration options for `renderLiveReloadScript()`.
 *
 * @example
 * ```ts
 * import type { LiveReloadScriptOptions } from "ttunlov:webapp/hot-reload";
 *
 * const options: LiveReloadScriptOptions = {
 *   nonce: "nonce-123",
 *   reloadPath: "/__ttunlov_reload",
 * };
 * console.log(options.reloadPath);
 * ```
 */
export interface LiveReloadScriptOptions {
  /** Optional Content-Security-Policy nonce stamped onto the `<script>` tag. */
  readonly nonce?: string;
  /**
   * SSE endpoint pathname to connect `EventSource` to.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
}

const DEFAULT_RELOAD_PATH = "/__ttunlov_reload";
const DEV_CACHE_CONTROL = "no-store";
const SERVER_INSTANCE_ID = uuidv7();

function collectJavaScriptAssetPaths(bundle: BrowserBundleResult): readonly string[] {
  return bundle.assets
    .filter((asset) => !asset.isSourceMap && asset.filePath.endsWith(".js"))
    .map((asset) => asset.filePath)
    .toSorted();
}

function collectStyleAssetPaths(bundle: BrowserBundleResult): readonly string[] {
  const uniqueStyles = new Set<string>();
  for (const entry of Object.values(bundle.entries)) {
    for (const stylePath of entry.stylePaths) {
      uniqueStyles.add(stylePath);
    }
  }
  return Array.from(uniqueStyles);
}

function isCSSOnlyChange(previous: BrowserBundleResult, next: BrowserBundleResult): boolean {
  const previousJS = collectJavaScriptAssetPaths(previous);
  const nextJS = collectJavaScriptAssetPaths(next);
  if (previousJS.length !== nextJS.length) {
    return false;
  }
  for (let index = 0; index < previousJS.length; index += 1) {
    if (previousJS[index] !== nextJS[index]) {
      return false;
    }
  }
  const previousCSS = collectStyleAssetPaths(previous);
  const nextCSS = collectStyleAssetPaths(next);
  return previousCSS.join("\n") !== nextCSS.join("\n");
}

function findBundledAsset(
  bundle: BrowserBundleResult,
  normalizedBasePath: string,
  requestPathname: string,
): BrowserBundleAsset | undefined {
  for (const asset of bundle.assets) {
    if (joinPathname(normalizedBasePath, asset.filePath) === requestPathname) {
      return asset;
    }
  }
  return undefined;
}

function injectScriptIntoHTML(html: string, scriptTag: string): string {
  if (/<\/body>/iu.test(html)) {
    return html.replace(/<\/body>/iu, `${scriptTag}</body>`);
  }
  if (/<\/head>/iu.test(html)) {
    return html.replace(/<\/head>/iu, `${scriptTag}</head>`);
  }
  return `${html}${scriptTag}`;
}

/**
 * Creates endpoint middleware that injects the live-reload
 * `<script type="module">` tag into HTML responses
 * (`Content-Type: text/html`), stamping any active CSP nonce from
 * `createCSPMiddleware()`.
 *
 * @param options Optional `reloadPath` (default `"/__ttunlov_reload"`).
 * @returns Composable endpoint middleware.
 *
 * @example
 * ```ts
 * import { createLiveReloadMiddleware, defineLiveReloadChannel } from "ttunlov:webapp/hot-reload";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { withSSR } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const router = defineRouter(
 *   defineLiveReloadChannel("/__dev_reload"),
 *   useMiddleware(
 *     [createLiveReloadMiddleware({ reloadPath: "/__dev_reload" })],
 *     withSSR(defineView("/", () => import("./HomeView.svelte"))),
 *   ),
 * );
 * console.log(router.length);
 * ```
 */
export function createLiveReloadMiddleware(
  options: LiveReloadMiddlewareOptions = {},
): Middleware<EndpointCallback> {
  const reloadPath = options.reloadPath ?? DEFAULT_RELOAD_PATH;

  return createHTMLTransformMiddleware(
    (html) => {
      const activeNonce = getCSPNonce();
      const scriptTag = renderLiveReloadScript({
        ...(activeNonce === undefined ? {} : { nonce: activeNonce }),
        reloadPath,
      });
      return injectScriptIntoHTML(html, scriptTag);
    },
    { wrapExecution: runWithHotReloadScope },
  );
}

/**
 * Defines live-reloading SPA routes backed by a
 * `RebuildWatchSession<BrowserBundleResult>`:
 * - SSE live-reload channel (`reloadPath`, default `"/__ttunlov_reload"`)
 * - Dynamic in-memory asset serving from `session.current` with `Cache-Control: no-store`
 * - HTML5 shell and client fallback routes with the live-reload script injected
 *   and active CSP nonce stamped when `createCSPMiddleware` is active
 *
 * @param session Active `RebuildWatchSession<BrowserBundleResult>` from `watchRebuild()`.
 * @param options Optional entry selection, base path, reload path, and HTML5 shell options.
 * @returns Flat read-only array of development routes.
 * @throws `RangeError` When `options.entryName` is not present in `session.current.entries`.
 * @throws `TypeError` When `options.entryName` is omitted and `session.current.entries` does not have exactly one entry.
 *
 * @example
 * ```ts
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { watchRebuild } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { defineDevSPA } from "ttunlov:webapp/hot-reload";
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { createWebApp } from "ttunlov:webapp/server";
 *
 * async function createDevApp(): Promise<void> {
 *   const project = createProjectDirectories(".");
 *   const bundler = createBundler({ project });
 *   using session = await watchRebuild({
 *     project,
 *     rebuild: () => bundler.bundleBrowser({ entries: { app: "src/client.ts" } }),
 *   });
 *   const app = createWebApp({ router: defineRouter(defineDevSPA(session, { title: "Dev" })) });
 *   console.log(typeof app.fetch);
 * }
 * console.log(typeof createDevApp);
 * ```
 */
export function defineDevSPA(
  session: RebuildWatchSession<BrowserBundleResult>,
  options: DevSPAOptions = {},
): readonly Route[] {
  const {
    assetCacheControl = DEV_CACHE_CONTROL,
    basePath,
    entryName,
    fallback: _ignoredFallback,
    reloadPath = DEFAULT_RELOAD_PATH,
    ...shellOptions
  } = options;

  // Validate entry selection eagerly at setup time.
  resolveBundleEntry(session.current, entryName, "defineDevSPA");

  const normalizedBasePath = normalizeBasePath(basePath);
  const reloadRoute = defineLiveReloadChannel(reloadPath, { session });

  const devHandler: EndpointCallback = (context) => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return;
    }

    const activeBundle = session.current;
    const matchedAsset = findBundledAsset(activeBundle, normalizedBasePath, context.url.pathname);
    if (matchedAsset !== undefined) {
      return createBundleAssetResponse(matchedAsset, method, assetCacheControl);
    }

    const entry = resolveBundleEntry(activeBundle, entryName, "defineDevSPA");
    const activeNonce = shellOptions.nonce ?? getCSPNonce();
    const reloadScript = renderLiveReloadScript({
      ...(activeNonce === undefined ? {} : { nonce: activeNonce }),
      reloadPath,
    });
    const mergedShellOptions: SPAShellOptions = {
      ...shellOptions,
      head: `${shellOptions.head ?? ""}${reloadScript}`,
      ...(activeNonce === undefined ? {} : { nonce: activeNonce }),
    };
    const html = renderSPAShell(entry, mergedShellOptions);
    return createUTF8HTMLResponse(html, {
      headers: { "Cache-Control": DEV_CACHE_CONTROL },
      isHead: method === HTTP_METHOD.head,
    });
  };

  const wildcardPath = normalizedBasePath === "/" ? "/*" : `${normalizedBasePath}/*`;
  return withSSG(
    false,
    reloadRoute,
    defineEndpoint(normalizedBasePath, devHandler),
    defineEndpoint(wildcardPath, devHandler),
  );
}

/**
 * Defines a Server-Sent Events (`text/event-stream`) route that notifies
 * connected browser tabs whenever the server restarts (via a fresh UUIDv7
 * `instanceID`) or whenever an optional `RebuildWatchSession<BrowserBundleResult>`
 * emits a CSS-only update, full reload, or build error.
 *
 * @param path SSE endpoint pathname (default `"/__ttunlov_reload"`).
 * @param options Optional `RebuildWatchSession<BrowserBundleResult>`.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import { defineLiveReloadChannel, withLiveReload } from "ttunlov:webapp/hot-reload";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const router = defineRouter(
 *   defineLiveReloadChannel(),
 *   useMiddleware([withLiveReload], defineEndpoint("/", () => new Response("<h1>Hello</h1>", { headers: { "Content-Type": "text/html" } }))),
 * );
 * console.log(router.length);
 * ```
 */
export function defineLiveReloadChannel(
  path: string = DEFAULT_RELOAD_PATH,
  options: LiveReloadChannelOptions = {},
): Route {
  const { session } = options;

  return defineStreamChannel(path, (_context, controls) => {
    controls.push({
      data: {
        generation: session?.generation ?? 0,
        instanceID: SERVER_INSTANCE_ID,
      },
      event: "connected",
    });

    if (session === undefined) {
      return;
    }

    if (session.lastError !== undefined) {
      controls.push({
        data: { message: session.lastError.message },
        event: "error",
      });
    }

    let previousBundle = session.current;
    const reloadSubscription = session.onReload((event) => {
      const nextBundle = event.result;
      if (isCSSOnlyChange(previousBundle, nextBundle)) {
        controls.push({
          data: {
            generation: event.generation,
            stylePaths: collectStyleAssetPaths(nextBundle),
          },
          event: "css",
        });
      } else {
        controls.push({
          data: { generation: event.generation },
          event: "reload",
        });
      }
      previousBundle = nextBundle;
    });

    const errorSubscription = session.onError((error) => {
      controls.push({
        data: { message: error.message },
        event: "error",
      });
    });

    return () => {
      reloadSubscription[Symbol.dispose]();
      errorSubscription[Symbol.dispose]();
    };
  });
}

/**
 * Renders the inline `<script type="module">` snippet that connects to the
 * live-reload SSE endpoint, swaps `<link rel="stylesheet">` tags in place on
 * CSS-only updates, reloads on JS/Svelte or server restarts, and renders a
 * minimal overlay when a rebuild fails.
 *
 * @param options Optional `reloadPath` and CSP `nonce`.
 * @returns Inline `<script type="module">` HTML string.
 *
 * @example
 * ```ts
 * import { renderLiveReloadScript } from "ttunlov:webapp/hot-reload";
 *
 * const scriptTag = renderLiveReloadScript({ nonce: "abc123" });
 * console.log(scriptTag.includes("EventSource"));
 * ```
 */
export function renderLiveReloadScript(options: LiveReloadScriptOptions = {}): string {
  const reloadPath = options.reloadPath ?? DEFAULT_RELOAD_PATH;
  const nonceAttribute =
    options.nonce === undefined ? "" : ` nonce="${encodeHTMLEntities(options.nonce)}"`;
  const serializedPath = JSON.stringify(reloadPath);

  const clientCode = [
    'globalThis[Symbol.for("ttunlov.webapp.hotReload")] = true;',
    `const source = new EventSource(${serializedPath});`,
    "let activeInstanceID = null;",
    'const overlayID = "__ttunlov_reload_overlay";',
    "const clearOverlay = () => { document.getElementById(overlayID)?.remove(); };",
    "const showOverlay = (message) => {",
    "  clearOverlay();",
    '  const box = document.createElement("pre");',
    "  box.id = overlayID;",
    '  box.style.cssText = "position:fixed;inset:1rem;z-index:2147483647;margin:0;padding:1.25rem;overflow:auto;background:#18181b;color:#fecaca;border:1px solid #ef4444;border-radius:0.5rem;font:13px/1.5 ui-monospace,monospace;white-space:pre-wrap;";',
    '  box.textContent = "Build error:\\n\\n" + String(message);',
    "  document.body?.append(box);",
    "};",
    'source.addEventListener("connected", (event) => {',
    "  const payload = JSON.parse(event.data);",
    "  if (activeInstanceID !== null && payload.instanceID !== activeInstanceID) {",
    "    location.reload();",
    "    return;",
    "  }",
    "  activeInstanceID = payload.instanceID;",
    "});",
    'source.addEventListener("reload", () => { clearOverlay(); location.reload(); });',
    'source.addEventListener("css", (event) => {',
    "  clearOverlay();",
    "  const payload = JSON.parse(event.data);",
    "  const existing = Array.from(document.querySelectorAll('link[rel=\"stylesheet\"]'));",
    "  for (const href of payload.stylePaths ?? []) {",
    '    const link = document.createElement("link");',
    '    link.rel = "stylesheet";',
    "    link.href = href;",
    "    document.head.append(link);",
    "  }",
    "  for (const oldLink of existing) { oldLink.remove(); }",
    "});",
    'source.addEventListener("error", (event) => {',
    '  if (typeof event.data === "string") {',
    "    const payload = JSON.parse(event.data);",
    "    showOverlay(payload.message ?? event.data);",
    "  }",
    "});",
  ].join("\n");

  return `<script type="module"${nonceAttribute}>\n${clientCode}\n</script>`;
}

/**
 * Layers live-reloading Hybrid-MPA hydration onto SSR `routes` backed by a
 * `RebuildWatchSession<BrowserBundleResult>`:
 * - Mounts `defineLiveReloadChannel(reloadPath, { session })`
 * - Dynamically serves rebuilt JS/CSS assets from `session.current` (`Cache-Control: no-store`)
 * - Injects hydration assets, optional hydration JSON, and the live-reload
 *   `<script type="module">` into HTML responses (stamping active CSP nonces)
 *
 * @param session Active `RebuildWatchSession<BrowserBundleResult>` from `watchRebuild()`.
 * @param options Optional entry selection, base path, mount ID, reload path, and hydration data.
 * @param routes SSR routes to layer dev hydration onto.
 * @returns Flat read-only array of development routes.
 * @throws `RangeError` When `options.entryName` is not present in `session.current.entries`.
 * @throws `TypeError` When `options.entryName` is omitted and `session.current.entries` does not have exactly one entry.
 *
 * @example
 * ```ts
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { watchRebuild } from "ttunlov:toolchain/hot-reload";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { withDevMPA } from "ttunlov:webapp/hot-reload";
 * import { withSSR } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function createDevHybridRoutes(): Promise<void> {
 *   const project = createProjectDirectories(".");
 *   const bundler = createBundler({ project });
 *   using session = await watchRebuild({
 *     project,
 *     rebuild: () => bundler.bundleBrowser({ entries: { app: "src/client.ts" } }),
 *   });
 *   const routes = withDevMPA(session, withSSR(defineView("/", () => import("./HomeView.svelte"))));
 *   console.log(routes.length);
 * }
 * console.log(typeof createDevHybridRoutes);
 * ```
 */
export function withDevMPA(
  session: RebuildWatchSession<BrowserBundleResult>,
  ...routes: readonly RouteItem[]
): readonly Route[];
export function withDevMPA(
  session: RebuildWatchSession<BrowserBundleResult>,
  options: DevMPAOptions,
  ...routes: readonly RouteItem[]
): readonly Route[];
export function withDevMPA(
  session: RebuildWatchSession<BrowserBundleResult>,
  optionsOrFirstRoute?: DevMPAOptions | RouteItem,
  ...remainingRoutes: readonly RouteItem[]
): readonly Route[] {
  const { options, routes } = splitOptionalRouteOptions<DevMPAOptions>(
    optionsOrFirstRoute,
    remainingRoutes,
  );

  const {
    assetCacheControl = DEV_CACHE_CONTROL,
    basePath,
    entryName,
    hydrationData: hydrationDataOption,
    hydrationScriptID,
    mountID,
    reloadPath = DEFAULT_RELOAD_PATH,
  } = options;

  resolveBundleEntry(session.current, entryName, "withDevMPA");
  const normalizedBasePath = normalizeBasePath(basePath);
  const reloadRoute = defineLiveReloadChannel(reloadPath, { session });

  const dynamicAssetCallback: EndpointCallback = (context) => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return;
    }
    const matchedAsset = findBundledAsset(
      session.current,
      normalizedBasePath,
      context.url.pathname,
    );
    if (matchedAsset === undefined) {
      return;
    }
    return createBundleAssetResponse(matchedAsset, method, assetCacheControl);
  };

  const devHydrationMiddleware = createHTMLTransformMiddleware(async (html, context, headers) => {
    const entry = resolveBundleEntry(session.current, entryName, "withDevMPA");
    const activeNonce = getCSPNonce();
    const hydrationData =
      typeof hydrationDataOption === "function"
        ? await (hydrationDataOption as (ctx: RequestContext) => Promise<unknown> | unknown)(
            context,
          )
        : hydrationDataOption;
    headers.set("Cache-Control", DEV_CACHE_CONTROL);
    return injectHydrationIntoHTML(html, entry, {
      ...(hydrationData === undefined ? {} : { hydrationData }),
      ...(hydrationScriptID === undefined ? {} : { hydrationScriptID }),
      ...(mountID === undefined ? {} : { mountID }),
      ...(activeNonce === undefined ? {} : { nonce: activeNonce }),
    });
  });

  const wildcardPath = normalizedBasePath === "/" ? "/*" : `${normalizedBasePath}/*`;
  return withSSG(
    false,
    reloadRoute,
    defineEndpoint(wildcardPath, dynamicAssetCallback),
    ...useMiddleware(
      [createLiveReloadMiddleware({ reloadPath }), devHydrationMiddleware],
      ...routes,
    ),
  );
}

/**
 * Endpoint middleware injecting the default live-reload `<script type="module">`
 * tag (connecting to `"/__ttunlov_reload"`) into HTML responses, stamping any
 * active CSP nonce from `createCSPMiddleware()`.
 *
 * @example
 * ```ts
 * import { defineLiveReloadChannel, withLiveReload } from "ttunlov:webapp/hot-reload";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { withSSR } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const router = defineRouter(
 *   defineLiveReloadChannel(),
 *   useMiddleware([withLiveReload], withSSR(defineView("/", () => import("./HomeView.svelte")))),
 * );
 * console.log(router.length);
 * ```
 */
export const withLiveReload: Middleware<EndpointCallback> = createLiveReloadMiddleware();
