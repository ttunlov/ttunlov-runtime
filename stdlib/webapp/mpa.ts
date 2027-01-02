/**
 * `ttunlov:webapp/mpa`: Hybrid multi-page application (MPA) factories
 * (`createMPAWebApp`, `serveMPAWebApp`, `exportMPAWebApp`) and low-level hydration
 * decorators (`injectHydrationIntoHTML`, `withMPA`) combining SSR / SSG with
 * browser ESM hydration bundles.
 *
 * @module
 */

import type { WritableFileSystem } from "ttunlov:io/types";
import type { BrowserBundleEntry, BrowserBundleResult } from "ttunlov:toolchain/bundling";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback, Route, RouteItem } from "ttunlov:webapp/router";
import type {
  DisposableWebApp,
  WebAppErrorHandler,
  WebAppNotFoundHandler,
  WebAppServeOptions,
  WebAppServer,
} from "ttunlov:webapp/server";
import type { CapturedRPCEntry } from "ttunlov:webapp/_internal/scopes";
import type { CapturedRPCPayload, RPCHydrationEnvelope } from "ttunlov:webapp/_internal/shared";
import type {
  PrerenderedFileEntry,
  PrerenderFileFormat,
  PrerenderRoutesOptions,
  PrerenderRoutesToFileSystemResult,
} from "ttunlov:webapp/ssg";
import type { ComponentInput } from "ttunlov:webapp/svelte";
import { encodeText as encodeHTMLEntities } from "ttunlov:encoding/entities";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
import { createWritableVirtualFileSystem } from "ttunlov:io/vfs";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { IS_HOT_RELOAD_ENABLED } from "ttunlov:platform/hot-reload";
import { joinPathname } from "ttunlov:platform/url";
import {
  getActiveStaticRPCExport,
  runWithRPCCapture,
  runWithStaticRPCExport,
} from "ttunlov:webapp/_internal/scopes";
import {
  bindWebAppServer,
  createDisposableWebApp,
  resolveBrowserBundle,
  resolveNotFoundHandler,
  splitServeOptions,
  wrapWithLiveReloadRoutes,
} from "ttunlov:webapp/_internal/server";
import {
  createBundleAssetCallback,
  DEFAULT_STATIC_RPC_DIRECTORY,
  normalizeBasePath,
  renderBundleHeadLinks,
  resolveBundleEntry,
  RPC_HYDRATION_SCRIPT_ID,
  serializeSafeInlineJSON,
  splitOptionalRouteOptions,
} from "ttunlov:webapp/_internal/shared";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import { prerenderRoutesToFileSystem, withSSG } from "ttunlov:webapp/ssg";
import { renderView, withSSR } from "ttunlov:webapp/ssr";

/**
 * Configuration options accepted by `exportMPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { ExportMPAWebAppOptions } from "ttunlov:webapp/mpa";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const options: ExportMPAWebAppOptions = {
 *   entry: new URL("./client.ts", import.meta.url),
 *   outputDirectory: "dist",
 *   prerenderAll: true,
 *   routes: [defineView("/", () => import("./HomeView.svelte"))],
 * };
 * console.log(options.outputDirectory);
 * ```
 */
export interface ExportMPAWebAppOptions extends MPAOptions, PrerenderRoutesOptions {
  /** Prebuilt `BrowserBundleResult` (alternative to `entry`). */
  readonly bundle?: BrowserBundleResult;
  /** Static local client hydration entrypoint URL (`new URL("./client.ts", import.meta.url)`) precompiled and embedded at build time (alternative to `bundle`). */
  readonly entry?: URL;
  /**
   * Destination `WritableFileSystem`.
   *
   * @default `ttunlov:io/filesystem`
   */
  readonly fileSystem?: WritableFileSystem;
  /**
   * Output file layout for extensionless HTML routes.
   *
   * @default `"directory"`
   */
  readonly format?: PrerenderFileFormat;
  /** Optional global endpoint middlewares applied before prerendering. */
  readonly middleware?: readonly Middleware<EndpointCallback>[];
  /**
   * Minify bundled JavaScript and CSS when bundling `entry`.
   *
   * @default `true`
   */
  readonly minify?: boolean;
  /** Output directory inside `fileSystem` where static hydrated files are written. */
  readonly outputDirectory: string;
  /** Project directories used when bundling `entry` (defaults to `createProjectDirectories(".")`). */
  readonly project?: ProjectDirectories;
  /** Public URL prefix passed to `Bundler.bundleBrowser()`. */
  readonly publicPath?: string;
  /** Routes, Svelte views, layouts, endpoints, and static directories to prerender and hydrate. */
  readonly routes: readonly RouteItem[];
  /** Emit source maps when bundling `entry`. */
  readonly sourceMap?: boolean;
}

/**
 * Per-request callback computing a JSON-serializable hydration payload for
 * `withMPA()`.
 *
 * @example
 * ```ts
 * import type { MPAHydrationDataResolver } from "ttunlov:webapp/mpa";
 *
 * const resolveData: MPAHydrationDataResolver = (context) => ({
 *   pathname: context.url.pathname,
 * });
 * console.log(typeof resolveData);
 * ```
 */
export type MPAHydrationDataResolver = (context: RequestContext) => Promise<unknown> | unknown;

/**
 * Options accepted by `injectHydrationIntoHTML()`.
 *
 * @example
 * ```ts
 * import type { MPAHydrationHTMLOptions } from "ttunlov:webapp/mpa";
 *
 * const options: MPAHydrationHTMLOptions = {
 *   hydrationData: { user: "Ada" },
 *   mountID: "app",
 * };
 * console.log(options.mountID);
 * ```
 */
export interface MPAHydrationHTMLOptions {
  /** Optional JSON-serializable hydration payload embedded in `<script type="application/json">`. */
  readonly hydrationData?: unknown;
  /**
   * Element ID of the embedded hydration `<script type="application/json">` tag.
   *
   * @default `"__ttunlov_hydration__"`
   */
  readonly hydrationScriptID?: string;
  /**
   * Element ID of the mount root `<div>` wrapping `<body>` inner HTML.
   *
   * @default `"app"`
   */
  readonly mountID?: string;
  /** Optional explicit Content-Security-Policy nonce stamped onto injected `<script>` tags. */
  readonly nonce?: string;
}

/**
 * Configuration options accepted by `withMPA()`.
 *
 * @example
 * ```ts
 * import type { MPAOptions } from "ttunlov:webapp/mpa";
 *
 * const options: MPAOptions = {
 *   mountID: "app",
 * };
 * console.log(options.mountID);
 * ```
 */
export interface MPAOptions {
  /**
   * `Cache-Control` header applied to content-hashed JS and CSS assets.
   *
   * @default `"public, max-age=31536000, immutable"`
   */
  readonly assetCacheControl?: string;
  /**
   * URL mount prefix for bundled JS and CSS assets.
   *
   * @default `"/"`
   */
  readonly basePath?: string;
  /**
   * Entry key inside `BrowserBundleResult.entries` to hydrate. Required only
   * when `bundle.entries` contains more than one entry.
   */
  readonly entryName?: string;
  /** Optional static JSON-serializable value or per-request callback serialized as hydration JSON. */
  readonly hydrationData?:
    | MPAHydrationDataResolver
    | Readonly<Record<string, unknown>>
    | readonly unknown[]
    | boolean
    | number
    | string
    | null;
  /**
   * Element ID of the embedded hydration `<script type="application/json">` tag.
   *
   * @default `"__ttunlov_hydration__"`
   */
  readonly hydrationScriptID?: string;
  /**
   * Element ID of the mount root `<div>` wrapping SSR `<body>` inner HTML.
   *
   * @default `"app"`
   */
  readonly mountID?: string;
}

/**
 * Configuration options accepted by `serveMPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { ServeMPAWebAppOptions } from "ttunlov:webapp/mpa";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const options: ServeMPAWebAppOptions = {
 *   entry: new URL("./client.ts", import.meta.url),
 *   port: 3000,
 *   routes: [defineView("/", () => import("./HomeView.svelte"))],
 * };
 * console.log(options.port);
 * ```
 */
export interface ServeMPAWebAppOptions extends MPAWebAppOptions, WebAppServeOptions {}

/**
 * Configuration options accepted by `createMPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { MPAWebAppOptions } from "ttunlov:webapp/mpa";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * const options: MPAWebAppOptions = {
 *   entry: new URL("./client.ts", import.meta.url),
 *   routes: [defineView("/", () => import("./HomeView.svelte"))],
 * };
 * console.log(options.routes.length);
 * ```
 */
export interface MPAWebAppOptions extends MPAOptions {
  /** Prebuilt `BrowserBundleResult` (alternative to `entry`). */
  readonly bundle?: BrowserBundleResult;
  /** Static local client hydration entrypoint URL (`new URL("./client.ts", import.meta.url)`) precompiled and embedded at build time (alternative to `bundle`). */
  readonly entry?: URL;
  /** Optional global endpoint middlewares applied across every route. */
  readonly middleware?: readonly Middleware<EndpointCallback>[];
  /**
   * Minify bundled JavaScript and CSS when bundling `entry`.
   *
   * @default `false`
   */
  readonly minify?: boolean;
  /** Optional Svelte 5 component rendered with HTTP `404` when no route matches (ignored when `onNotFound` is provided). */
  readonly notFound?: ComponentInput;
  /** Optional custom error handler invoked when a route throws an unhandled error. */
  readonly onError?: WebAppErrorHandler;
  /** Optional custom fallback handler invoked when no route matches. */
  readonly onNotFound?: WebAppNotFoundHandler;
  /** Public URL prefix passed to `Bundler.bundleBrowser()`. */
  readonly publicPath?: string;
  /** Routes, groups, layouts, boundaries, endpoints, and Svelte views to render and hydrate. */
  readonly routes: readonly RouteItem[];
  /**
   * Emit source maps when bundling `entry`.
   *
   * @default `false`
   */
  readonly sourceMap?: boolean;
}

const DEFAULT_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
const DEFAULT_HYDRATION_SCRIPT_ID = "__ttunlov_hydration__";
const DEFAULT_MOUNT_ID = "app";
const BODY_TAG_PATTERN = /(<body\b[^>]*>)([\s\S]*?)(<\/body>)/iu;
const HEAD_CLOSE_PATTERN = /<\/head>/iu;

function buildRPCHydrationScriptTag(
  envelope: RPCHydrationEnvelope | undefined,
  nonce: string | undefined,
): string {
  if (envelope === undefined) {
    return "";
  }
  const nonceAttribute = nonce === undefined ? "" : ` nonce="${encodeHTMLEntities(nonce)}"`;
  return `<script id="${RPC_HYDRATION_SCRIPT_ID}" type="application/json"${nonceAttribute}>${serializeSafeInlineJSON(envelope)}</script>`;
}

function buildBodyHydrationScripts(
  entry: BrowserBundleEntry,
  options: MPAHydrationHTMLOptions,
  rpcEnvelope?: RPCHydrationEnvelope,
): string {
  const nonceAttribute =
    options.nonce === undefined ? "" : ` nonce="${encodeHTMLEntities(options.nonce)}"`;
  const hydrationScriptTag =
    options.hydrationData === undefined
      ? ""
      : `<script id="${encodeHTMLEntities(options.hydrationScriptID ?? DEFAULT_HYDRATION_SCRIPT_ID)}" type="application/json"${nonceAttribute}>${serializeSafeInlineJSON(options.hydrationData)}</script>`;
  const rpcScriptTag = buildRPCHydrationScriptTag(rpcEnvelope, options.nonce);
  const moduleScriptTag = `<script type="module"${nonceAttribute} src="${encodeHTMLEntities(entry.scriptPath)}"></script>`;
  return `${hydrationScriptTag}${rpcScriptTag}${moduleScriptTag}`;
}

/**
 * Creates a `DisposableWebApp` for a hybrid multi-page application:
 * automatically attaches `withSSR()` to every `ViewRoute`, bundles or watches
 * `options.entry` (or uses a prebuilt `options.bundle`), and layers `withMPA()`
 * (or `withDevMPA()` when `hotReload: true`) onto all routes.
 *
 * @param options Bundle or entrypoint, routes, optional `hotReload`, `middleware`, `notFound`, `onNotFound`, `onError`, and hydration options.
 * @returns `DisposableWebApp` handle (`using app = await createMPAWebApp(...)`).
 * @throws `TypeError` When neither `bundle` nor `entry` is provided.
 *
 * @example
 * ```ts
 * import { createMPAWebApp } from "ttunlov:webapp/mpa";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function boot(): Promise<void> {
 *   using app = await createMPAWebApp({
 *     entry: new URL("./client.ts", import.meta.url),
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *   });
 *   console.log(typeof app.fetch);
 * }
 * console.log(typeof boot);
 * ```
 */
export async function createMPAWebApp(options: MPAWebAppOptions): Promise<DisposableWebApp> {
  const {
    bundle,
    entry,
    middleware,
    minify,
    notFound,
    onError,
    onNotFound,
    publicPath,
    routes,
    sourceMap,
    ...mpaOptions
  } = options;

  const ssrRoutes = withSSR(...routes);
  const resolvedBundle = await resolveBrowserBundle(
    {
      ...(bundle === undefined ? {} : { bundle }),
      ...(entry === undefined ? {} : { entry }),
      ...(minify === undefined ? {} : { minify }),
      ...(publicPath === undefined ? {} : { publicPath }),
      ...(sourceMap === undefined ? {} : { sourceMap }),
    },
    "createMPAWebApp",
  );

  const hydratedRoutes = withMPA(resolvedBundle, mpaOptions, ssrRoutes);
  const finalRoutes = IS_HOT_RELOAD_ENABLED
    ? wrapWithLiveReloadRoutes(hydratedRoutes)
    : hydratedRoutes;

  const resolvedOnNotFound = resolveNotFoundHandler(onNotFound, notFound, (component, pathname) =>
    renderView(component, { props: { pathname }, status: 404 }),
  );
  const app = createWebApp({
    ...(middleware === undefined ? {} : { middleware }),
    ...(onError === undefined ? {} : { onError }),
    ...(resolvedOnNotFound === undefined ? {} : { onNotFound: resolvedOnNotFound }),
    router: finalRoutes,
  });
  return createDisposableWebApp(app);
}

/**
 * Creates a `DisposableWebApp` via `createMPAWebApp()` and binds it to an HTTP
 * server via `ttunlov:net/http`'s `serve()`. Disposing the returned
 * `WebAppServer` stops the HTTP server and disposes the underlying MPA app
 * (including any `hotReload` file watcher).
 *
 * @param options Bundle or entrypoint, routes, optional `hotReload`, `middleware`, `notFound`, `onNotFound`, `onError`, hydration options, and HTTP binding options (`hostname`, `port`, `tls`).
 * @returns Active `WebAppServer` handle (`await using server = await serveMPAWebApp(...)`).
 * @throws `TypeError` When neither `bundle` nor `entry` is provided.
 *
 * @example
 * ```ts
 * import { serveMPAWebApp } from "ttunlov:webapp/mpa";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function boot(): Promise<void> {
 *   await using server = await serveMPAWebApp({
 *     entry: new URL("./client.ts", import.meta.url),
 *     hostname: "127.0.0.1",
 *     port: 0,
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *   });
 *   console.log(`Listening on http://${server.hostname}:${server.port}`);
 * }
 * console.log(typeof boot);
 * ```
 */
export async function serveMPAWebApp(
  options: ServeMPAWebAppOptions,
): Promise<WebAppServer<DisposableWebApp>> {
  const { appOptions, serveOptions } = splitServeOptions(options);
  const app = await createMPAWebApp(appOptions);
  return bindWebAppServer(app, serveOptions);
}

/**
 * Bundles `options.entry` (or uses a prebuilt `options.bundle`), attaches
 * `withSSR()` and `withMPA()` to `options.routes`, and ejects static-hydrated
 * HTML files and content-hashed JS/CSS assets to `options.outputDirectory`.
 *
 * @param options Bundle or entrypoint, routes, `outputDirectory`, and optional `fileSystem`, `format`, `origin`, `prerenderAll`, `middleware`, `minify`, and hydration options.
 * @returns Report listing every written file and any skipped route patterns.
 * @throws `TypeError` When neither `bundle` nor `entry` is provided.
 *
 * @example
 * ```ts
 * import { exportMPAWebApp } from "ttunlov:webapp/mpa";
 * import { defineView } from "ttunlov:webapp/svelte";
 *
 * async function build(): Promise<void> {
 *   const report = await exportMPAWebApp({
 *     entry: new URL("./client.ts", import.meta.url),
 *     outputDirectory: "dist",
 *     prerenderAll: true,
 *     routes: [defineView("/", () => import("./HomeView.svelte"))],
 *   });
 *   console.log(report.files.length);
 * }
 * console.log(typeof build);
 * ```
 */
export async function exportMPAWebApp(
  options: ExportMPAWebAppOptions,
): Promise<PrerenderRoutesToFileSystemResult> {
  const {
    bundle,
    entries,
    entry,
    fileSystem = LOGICAL_FILE_SYSTEM,
    format,
    middleware,
    minify,
    origin,
    outputDirectory,
    prerenderAll = true,
    project,
    publicPath,
    routes,
    sourceMap,
    ...mpaOptions
  } = options;

  const resolvedBundle = await resolveBrowserBundle(
    {
      ...(bundle === undefined ? {} : { bundle }),
      ...(entry === undefined ? {} : { entry }),
      ...(minify === undefined ? {} : { minify }),
      ...(project === undefined ? {} : { project }),
      ...(publicPath === undefined ? {} : { publicPath }),
      ...(sourceMap === undefined ? {} : { sourceMap }),
    },
    "exportMPAWebApp",
  );

  const ssrRoutes = withSSR(...routes);
  const preparedRoutes =
    middleware !== undefined && middleware.length > 0
      ? useMiddleware(middleware, ssrRoutes)
      : ssrRoutes;
  const mpaRoutes = withMPA(resolvedBundle, mpaOptions, preparedRoutes);
  const normalizedBasePath = normalizeBasePath(mpaOptions.basePath);
  const staticBasePath = joinPathname(normalizedBasePath, DEFAULT_STATIC_RPC_DIRECTORY);
  const capturedStaticRPCs = new Map<string, CapturedRPCEntry>();

  const report = await runWithStaticRPCExport(
    {
      entries: capturedStaticRPCs,
      ...(format === undefined ? {} : { format }),
      staticBasePath,
    },
    () =>
      prerenderRoutesToFileSystem(mpaRoutes, {
        ...(entries === undefined ? {} : { entries }),
        fileSystem,
        ...(format === undefined ? {} : { format }),
        ...(origin === undefined ? {} : { origin }),
        outputDirectory,
        prerenderAll,
      }),
  );

  if (capturedStaticRPCs.size === 0) {
    return report;
  }

  const outputVFS = createWritableVirtualFileSystem({
    fileSystem,
    path: outputDirectory,
  });
  const relativeRPCDirectory = staticBasePath.replace(/^\/+/u, "");
  await outputVFS.createDirectory(relativeRPCDirectory, { recursive: true });

  const emittedRPCFiles = await Promise.all(
    [...capturedStaticRPCs.entries()].map(
      async ([key, captured]): Promise<PrerenderedFileEntry> => {
        const filePath = `${relativeRPCDirectory}/${key}.json`;
        const bytes = encodeUTF8Text(captured.body);
        await outputVFS.writeBytes(filePath, bytes);
        return {
          byteLength: bytes.byteLength,
          filePath,
          pathname: `${staticBasePath}/${key}.json`,
          status: 200,
        };
      },
    ),
  );

  return {
    files: [...report.files, ...emittedRPCFiles],
    skipped: report.skipped,
  };
}

/**
 * Decorates a server-rendered HTML document for Svelte 5 hydration:
 * - Injects `<link rel="stylesheet">` and `<link rel="modulepreload">` into `<head>`
 * - Wraps `<body>` inner HTML in `<div id="${mountID}">...</div>`
 * - Appends optional XSS-safe `<script type="application/json">` hydration data
 *   and `<script type="module" src="...">` before `</body>` (stamping `nonce`)
 *
 * @param html Server-rendered HTML document string.
 * @param entry Entry metadata from `BrowserBundleResult.entries`.
 * @param options Optional `mountID`, `hydrationData`, `hydrationScriptID`, and `nonce`.
 * @returns Hydration-ready HTML document string.
 *
 * @example
 * ```ts
 * import { injectHydrationIntoHTML } from "ttunlov:webapp/mpa";
 *
 * const html = injectHydrationIntoHTML(
 *   "<!DOCTYPE html><html><head></head><body><h1>Hello</h1></body></html>",
 *   {
 *     preloadPaths: [],
 *     scriptPath: "/chunks/app-12345678.js",
 *     stylePaths: ["/assets/app-87654321.css"],
 *   },
 * );
 * console.log(html.includes('<div id="app"><h1>Hello</h1></div>'));
 * ```
 */
function injectHydrationWithRPCEnvelope(
  html: string,
  entry: BrowserBundleEntry,
  options: MPAHydrationHTMLOptions,
  rpcEnvelope?: RPCHydrationEnvelope,
): string {
  const mountID = options.mountID ?? DEFAULT_MOUNT_ID;
  const safeMountID = encodeHTMLEntities(mountID);
  const headTags = renderBundleHeadLinks(entry);
  const bodyScripts = buildBodyHydrationScripts(entry, options, rpcEnvelope);

  const withHead =
    headTags.length > 0 && HEAD_CLOSE_PATTERN.test(html)
      ? html.replace(HEAD_CLOSE_PATTERN, `${headTags}</head>`)
      : `${headTags}${html}`;

  if (BODY_TAG_PATTERN.test(withHead)) {
    return withHead.replace(
      BODY_TAG_PATTERN,
      (_match, openTag: string, innerBody: string, closeTag: string) =>
        `${openTag}<div id="${safeMountID}">${innerBody}</div>${bodyScripts}${closeTag}`,
    );
  }

  return `<div id="${safeMountID}">${withHead}</div>${bodyScripts}`;
}

export function injectHydrationIntoHTML(
  html: string,
  entry: BrowserBundleEntry,
  options: MPAHydrationHTMLOptions = {},
): string {
  return injectHydrationWithRPCEnvelope(html, entry, options);
}

function computeRelativeRootPrefix(
  pathname: string,
  format: PrerenderFileFormat = "directory",
): string {
  const trimmed = pathname.replace(/^\/+|\/+$/u, "");
  if (trimmed.length === 0 || trimmed === "index.html") {
    return "./";
  }
  const segments = trimmed.split("/");
  const lastSegment = segments.at(-1) ?? "";
  const dotIndex = lastSegment.lastIndexOf(".");
  const hasFileExtension = dotIndex > 0 && dotIndex < lastSegment.length - 1;
  const directoryDepth =
    hasFileExtension || format === "file" ? segments.length - 1 : segments.length;
  return directoryDepth <= 0 ? "./" : "../".repeat(directoryDepth);
}

function rewriteRelativeAssetPath(assetPath: string, relativeRootPrefix: string): string {
  if (!assetPath.startsWith("./")) {
    return assetPath;
  }
  return `${relativeRootPrefix}${assetPath.slice(2)}`;
}

function resolvePageBundleEntry(
  entry: BrowserBundleEntry,
  pathname: string,
  format: PrerenderFileFormat | undefined,
): { readonly entry: BrowserBundleEntry; readonly relativeRootPrefix: string | undefined } {
  if (!entry.scriptPath.startsWith("./")) {
    return { entry, relativeRootPrefix: undefined };
  }
  const relativeRootPrefix = computeRelativeRootPrefix(pathname, format);
  return {
    entry: {
      preloadPaths: entry.preloadPaths.map((preloadPath) =>
        rewriteRelativeAssetPath(preloadPath, relativeRootPrefix),
      ),
      scriptPath: rewriteRelativeAssetPath(entry.scriptPath, relativeRootPrefix),
      stylePaths: entry.stylePaths.map((stylePath) =>
        rewriteRelativeAssetPath(stylePath, relativeRootPrefix),
      ),
    },
    relativeRootPrefix,
  };
}

function buildPageRPCEnvelope(
  pageEntries: ReadonlyMap<string, CapturedRPCEntry>,
  staticBasePath: string | undefined,
): RPCHydrationEnvelope | undefined {
  if (pageEntries.size === 0 && staticBasePath === undefined) {
    return undefined;
  }
  const serializedEntries: Record<string, CapturedRPCPayload> = {};
  for (const [key, entry] of pageEntries) {
    serializedEntries[key] = { body: entry.body, contentType: entry.contentType };
  }
  return {
    ...(pageEntries.size > 0 ? { entries: serializedEntries } : {}),
    ...(staticBasePath === undefined ? {} : { staticBasePath }),
  };
}

function createMPAHydrationMiddleware(
  getEntry: () => BrowserBundleEntry,
  options: MPAOptions,
): Middleware<EndpointCallback> {
  return (callback) => {
    return async (context) => {
      const pageCapturedEntries = new Map<string, CapturedRPCEntry>();
      const exportScope = getActiveStaticRPCExport();
      const outcome = await runWithRPCCapture(
        (captured) => {
          pageCapturedEntries.set(captured.key, captured);
          exportScope?.entries.set(captured.key, captured);
        },
        () => callback(context),
      );
      if (!(outcome instanceof Response) || context.request.method === HTTP_METHOD.head) {
        return outcome;
      }

      const contentType = outcome.headers.get("content-type");
      if (contentType === null || !contentType.toLowerCase().includes("text/html")) {
        return outcome;
      }

      const hydrationData =
        typeof options.hydrationData === "function"
          ? await (options.hydrationData as (ctx: RequestContext) => Promise<unknown> | unknown)(
              context,
            )
          : options.hydrationData;
      const activeNonce = getCSPNonce();
      const { entry: pageEntry, relativeRootPrefix } = resolvePageBundleEntry(
        getEntry(),
        context.url.pathname,
        exportScope?.format,
      );
      const resolvedStaticBasePath =
        exportScope === undefined
          ? undefined
          : relativeRootPrefix === undefined
            ? exportScope.staticBasePath
            : `${relativeRootPrefix}${exportScope.staticBasePath.replace(/^\/+/u, "")}`;
      const rpcEnvelope = buildPageRPCEnvelope(pageCapturedEntries, resolvedStaticBasePath);
      const transformedHTML = injectHydrationWithRPCEnvelope(
        await outcome.text(),
        pageEntry,
        {
          ...(hydrationData === undefined ? {} : { hydrationData }),
          ...(options.hydrationScriptID === undefined
            ? {}
            : { hydrationScriptID: options.hydrationScriptID }),
          ...(options.mountID === undefined ? {} : { mountID: options.mountID }),
          ...(activeNonce === undefined ? {} : { nonce: activeNonce }),
        },
        rpcEnvelope,
      );

      const headers = new Headers(outcome.headers);
      const bytes = encodeUTF8Text(transformedHTML);
      headers.set("Content-Length", bytes.byteLength.toString());
      return new Response(bytes, {
        headers,
        status: outcome.status,
        statusText: outcome.statusText,
      });
    };
  };
}

/**
 * Layers Hybrid-MPA hydration onto SSR (`withSSR`) or SSG (`withSSG`) routes:
 * - Prepends immutable hashed JS/CSS asset routes from `bundle` (tagged `withSSG(true, ...)`)
 * - Decorates every HTML `Response` from `routes` via `injectHydrationIntoHTML()`,
 *   stamping active CSP nonces from `createCSPMiddleware()`
 *
 * Works identically for live SSR servers (`createWebApp()`) and static-hydrated
 * SSG output (`prerenderRoutesToFileSystem()`).
 *
 * @param bundle Output produced by `Bundler.bundleBrowser()`.
 * @param options Optional entry selection, base path, mount ID, asset cache control, and hydration data.
 * @param routes SSR or SSG routes to layer hydration onto.
 * @returns Flat read-only array of asset routes followed by hydrated routes.
 * @throws `RangeError` When `options.entryName` is not present in `bundle.entries`.
 * @throws `TypeError` When `options.entryName` is omitted and `bundle.entries` does not have exactly one entry.
 *
 * @example
 * ```ts
 * import { withMPA } from "ttunlov:webapp/mpa";
 * import { defineRouter } from "ttunlov:webapp/router";
 * import { createWebApp } from "ttunlov:webapp/server";
 * import { withSSR } from "ttunlov:webapp/ssr";
 * import { defineView } from "ttunlov:webapp/svelte";
 * import type { BrowserBundleResult } from "ttunlov:toolchain/bundling";
 *
 * function createHybridApp(bundle: BrowserBundleResult): void {
 *   const app = createWebApp({
 *     router: defineRouter(
 *       withMPA(bundle, withSSR(defineView("/", () => import("./HomeView.svelte")))),
 *     ),
 *   });
 *   console.log(typeof app.fetch);
 * }
 * console.log(typeof createHybridApp);
 * ```
 */
export function withMPA(
  bundle: BrowserBundleResult,
  ...routes: readonly RouteItem[]
): readonly Route[];
export function withMPA(
  bundle: BrowserBundleResult,
  options: MPAOptions,
  ...routes: readonly RouteItem[]
): readonly Route[];
export function withMPA(
  bundle: BrowserBundleResult,
  optionsOrFirstRoute?: MPAOptions | RouteItem,
  ...remainingRoutes: readonly RouteItem[]
): readonly Route[] {
  const { options, routes } = splitOptionalRouteOptions<MPAOptions>(
    optionsOrFirstRoute,
    remainingRoutes,
  );

  const entry = resolveBundleEntry(bundle, options.entryName, "withMPA");
  const normalizedBasePath = normalizeBasePath(options.basePath);
  const assetCacheControl = options.assetCacheControl ?? DEFAULT_ASSET_CACHE_CONTROL;

  const assetRoutes = withSSG(
    true,
    ...bundle.assets.map((asset) =>
      defineEndpoint(
        joinPathname(normalizedBasePath, asset.filePath),
        createBundleAssetCallback(asset, assetCacheControl),
      ),
    ),
  );
  const hydratedRoutes = useMiddleware(
    [createMPAHydrationMiddleware(() => entry, options)],
    ...routes,
  );

  return [...assetRoutes, ...hydratedRoutes];
}
