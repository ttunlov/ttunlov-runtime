/**
 * `ttunlov:webapp/spa`: Single-page application factories (`createSPAWebApp`,
 * `serveSPAWebApp`, `exportSPAWebApp`) and low-level HTML5 shell/route builders
 * (`defineSPA`, `renderSPAShell`) for `BrowserBundleResult` outputs.
 *
 * @module
 */

import type { WritableFileSystem } from "ttunlov:io/types";
import type { Jinja2Template } from "ttunlov:text/jinja2";
import type { BrowserBundleEntry, BrowserBundleResult } from "ttunlov:toolchain/bundling";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback, Route, RouteItem } from "ttunlov:webapp/router";
import type {
  DisposableWebApp,
  WebAppErrorHandler,
  WebAppNotFoundHandler,
  WebAppServeOptions,
  WebAppServer,
} from "ttunlov:webapp/server";
import type { PrerenderRoutesToFileSystemResult } from "ttunlov:webapp/ssg";
import { encodeText as encodeHTMLEntities } from "ttunlov:encoding/entities";
import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { IS_RELEASE } from "ttunlov:platform/build";
import { joinPathname } from "ttunlov:platform/url";
import { render as renderJinja2Template } from "ttunlov:text/jinja2";
import {
  createBundleAssetCallback,
  createUTF8HTMLResponse,
  normalizeBasePath,
  renderBundleHeadLinks,
  resolveBundleEntry,
} from "ttunlov:webapp/_internal/shared";
import {
  bindWebAppServer,
  createDisposableWebApp,
  resolveBrowserBundle,
  resolveBrowserBundleSource,
  splitServeOptions,
  wrapWithLiveReloadRoutes,
} from "ttunlov:webapp/_internal/server";
import { defineDevSPA } from "ttunlov:webapp/hot-reload";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";
import { prerenderRoutesToFileSystem, withSSG } from "ttunlov:webapp/ssg";

/**
 * Configuration options accepted by `exportSPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { ExportSPAWebAppOptions } from "ttunlov:webapp/spa";
 *
 * const options: ExportSPAWebAppOptions = {
 *   entry: new URL("./client.ts", import.meta.url),
 *   fallback: "200.html",
 *   outputDirectory: "dist",
 *   title: "My App",
 * };
 * console.log(options.outputDirectory);
 * ```
 */
export interface ExportSPAWebAppOptions extends SPAOptions {
  /** Prebuilt `BrowserBundleResult` (alternative to `entry`). */
  readonly bundle?: BrowserBundleResult;
  /** Static local client entrypoint URL (`new URL("./client.ts", import.meta.url)`) precompiled and embedded at build time (alternative to `bundle`). */
  readonly entry?: URL;
  /**
   * Destination `WritableFileSystem`.
   *
   * @default `ttunlov:io/filesystem`
   */
  readonly fileSystem?: WritableFileSystem;
  /**
   * Minify bundled JavaScript and CSS when bundling `entry`.
   *
   * @default `true`
   */
  readonly minify?: boolean;
  /**
   * Synthetic origin used during static ejection.
   *
   * @default `"http://localhost"`
   */
  readonly origin?: string;
  /** Output directory inside `fileSystem` where static SPA files are written. */
  readonly outputDirectory: string;
  /** Project directories used when bundling `entry` (defaults to `createProjectDirectories(".")`). */
  readonly project?: ProjectDirectories;
  /** Public URL prefix passed to `Bundler.bundleBrowser()`. */
  readonly publicPath?: string;
  /** Emit source maps when bundling `entry`. */
  readonly sourceMap?: boolean;
}

/**
 * Configuration options for `defineSPA()`.
 *
 * @example
 * ```ts
 * import type { SPAOptions } from "ttunlov:webapp/spa";
 *
 * const options: SPAOptions = {
 *   fallback: "200.html",
 *   title: "My App",
 * };
 * console.log(options.fallback);
 * ```
 */
export interface SPAOptions extends SPAShellOptions {
  /**
   * `Cache-Control` header applied to content-hashed JS and CSS assets.
   *
   * @default `"public, max-age=31536000, immutable"`
   */
  readonly assetCacheControl?: string;
  /**
   * URL mount prefix for the SPA shell and assets.
   *
   * @default `"/"`
   */
  readonly basePath?: string;
  /**
   * Entry key inside `BrowserBundleResult.entries` to mount. Required only
   * when `bundle.entries` contains more than one entry.
   */
  readonly entryName?: string;
  /**
   * Optional additional static fallback filename emitted during
   * `prerenderRoutesToFileSystem()` (for example `"200.html"` or `"404.html"`).
   */
  readonly fallback?: string;
}

/**
 * HTML5 shell customization options accepted by `renderSPAShell()` and
 * `defineSPA()`.
 *
 * @example
 * ```ts
 * import type { SPAShellOptions } from "ttunlov:webapp/spa";
 *
 * const options: SPAShellOptions = {
 *   lang: "en",
 *   mountID: "app",
 *   title: "My App",
 * };
 * console.log(options.title);
 * ```
 */
export interface SPAShellOptions {
  /**
   * Extra raw HTML inserted inside `<head>`.
   *
   * @default `""`
   */
  readonly head?: string;
  /**
   * Document `<html lang="...">` attribute value.
   *
   * @default `"en"`
   */
  readonly lang?: string;
  /**
   * Element ID of the empty mount container `<div>` inside `<body>`.
   *
   * @default `"app"`
   */
  readonly mountID?: string;
  /** Optional explicit Content-Security-Policy nonce stamped onto the entry `<script>` tag. */
  readonly nonce?: string;
  /** Optional Jinja2 template string or compiled `Jinja2Template` overriding the default HTML5 shell. */
  readonly template?: string | Jinja2Template;
  /** Optional extra variables exposed to a custom Jinja2 `template` under `data`. */
  readonly templateData?: Readonly<Record<string, unknown>>;
  /**
   * Document `<title>` text.
   *
   * @default `""`
   */
  readonly title?: string;
}

/**
 * Template context exposed to a custom Jinja2 `template` in
 * `renderSPAShell()` and `defineSPA()`.
 *
 * @example
 * ```ts
 * import type { SPAShellTemplateContext } from "ttunlov:webapp/spa";
 *
 * const context: SPAShellTemplateContext = {
 *   data: {},
 *   head: "",
 *   lang: "en",
 *   mountID: "app",
 *   nonce: undefined,
 *   preloadPaths: [],
 *   scriptPath: "/chunks/app-12345678.js",
 *   stylePaths: ["/assets/app-87654321.css"],
 *   title: "My App",
 * };
 * console.log(context.title);
 * ```
 */
export interface SPAShellTemplateContext {
  /** Extra user-provided data passed via `templateData`. */
  readonly data: Readonly<Record<string, unknown>>;
  /** Extra raw HTML inserted into `<head>`. */
  readonly head: string;
  /** Document `<html lang="...">` attribute value. */
  readonly lang: string;
  /** Mount container element ID (`<div id="..."></div>`). */
  readonly mountID: string;
  /** Optional Content-Security-Policy nonce for inline or module `<script>` tags. */
  readonly nonce: string | undefined;
  /** Public URLs of shared ESM chunks to preload via `<link rel="modulepreload">`. */
  readonly preloadPaths: readonly string[];
  /** Public URL of the entry ESM script (`<script type="module" src="...">`). */
  readonly scriptPath: string;
  /** Public URLs of extracted CSS stylesheets (`<link rel="stylesheet" href="...">`). */
  readonly stylePaths: readonly string[];
  /** Document `<title>` text. */
  readonly title: string;
}

/**
 * Configuration options accepted by `serveSPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { ServeSPAWebAppOptions } from "ttunlov:webapp/spa";
 *
 * const options: ServeSPAWebAppOptions = {
 *   entry: new URL("./client.ts", import.meta.url),
 *   port: 3000,
 *   title: "My App",
 * };
 * console.log(options.port);
 * ```
 */
export interface ServeSPAWebAppOptions extends SPAWebAppOptions, WebAppServeOptions {}

/**
 * Configuration options accepted by `createSPAWebApp()`.
 *
 * @example
 * ```ts
 * import type { SPAWebAppOptions } from "ttunlov:webapp/spa";
 *
 * const options: SPAWebAppOptions = {
 *   entry: new URL("./client.ts", import.meta.url),
 *   hotReload: true,
 *   title: "My App",
 * };
 * console.log(options.title);
 * ```
 */
export interface SPAWebAppOptions extends SPAOptions {
  /** Prebuilt `BrowserBundleResult` (alternative to `entry`). */
  readonly bundle?: BrowserBundleResult;
  /** Static local client entrypoint URL (`new URL("./client.ts", import.meta.url)`) precompiled and embedded at build time (alternative to `bundle`). */
  readonly entry?: URL;
  /**
   * Enable live-reload watch mode (`watchRebuild` + `defineDevSPA`) when `true`.
   *
   * @default `false`
   */
  readonly hotReload?: boolean;
  /** Optional global endpoint middlewares applied across every route. */
  readonly middleware?: readonly Middleware<EndpointCallback>[];
  /**
   * Minify bundled JavaScript and CSS when bundling `entry`.
   *
   * @default `true` in production (`!hotReload`), `false` in `hotReload` mode
   */
  readonly minify?: boolean;
  /** Optional custom error handler invoked when a route throws an unhandled error. */
  readonly onError?: WebAppErrorHandler;
  /** Optional custom fallback handler invoked when no route matches. */
  readonly onNotFound?: WebAppNotFoundHandler;
  /** Project directories used when bundling or watching `entry` (defaults to `createProjectDirectories(".")`). */
  readonly project?: ProjectDirectories;
  /** Public URL prefix passed to `Bundler.bundleBrowser()`. */
  readonly publicPath?: string;
  /**
   * SSE endpoint pathname used when `hotReload` is `true`.
   *
   * @default `"/__ttunlov_reload"`
   */
  readonly reloadPath?: string;
  /** Optional API or RPC routes mounted before the SPA wildcard fallback. */
  readonly routes?: readonly RouteItem[];
  /**
   * Emit source maps when bundling `entry`.
   *
   * @default `true` when `hotReload` is `true`, `false` otherwise
   */
  readonly sourceMap?: boolean;
}

const DEFAULT_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
const DEFAULT_LANG = "en";
const DEFAULT_MOUNT_ID = "app";

function renderDefaultHTMLShell(context: SPAShellTemplateContext): string {
  const safeLang = encodeHTMLEntities(context.lang);
  const safeMountID = encodeHTMLEntities(context.mountID);
  const safeScriptPath = encodeHTMLEntities(context.scriptPath);
  const titleTag =
    context.title.length > 0 ? `<title>${encodeHTMLEntities(context.title)}</title>` : "";
  const headLinks = renderBundleHeadLinks(context);
  const nonceAttribute =
    context.nonce === undefined ? "" : ` nonce="${encodeHTMLEntities(context.nonce)}"`;

  return `<!DOCTYPE html>\n<html lang="${safeLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${titleTag}${headLinks}${context.head}</head><body><div id="${safeMountID}"></div><script type="module"${nonceAttribute} src="${safeScriptPath}"></script></body></html>`;
}

function createShellCallback(
  entry: BrowserBundleEntry,
  shellOptions: SPAShellOptions,
): EndpointCallback {
  return (context) => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return;
    }

    const activeNonce = shellOptions.nonce ?? getCSPNonce();
    const html = renderSPAShell(entry, {
      ...shellOptions,
      ...(activeNonce === undefined ? {} : { nonce: activeNonce }),
    });
    return createUTF8HTMLResponse(html, { isHead: method === HTTP_METHOD.head });
  };
}

/**
 * Creates a `DisposableWebApp` serving a single-page application (plus any
 * optional API/RPC `routes` mounted before the SPA wildcard). Accepts either a
 * prebuilt `bundle` or a source `entry` path, and switches seamlessly to
 * `watchRebuild` + `defineDevSPA` when `hotReload: true`.
 *
 * @param options Bundle or entrypoint, optional `hotReload`, `routes`, `middleware`, and HTML5 shell options.
 * @returns `DisposableWebApp` handle (`using app = await createSPAWebApp(...)`).
 * @throws `TypeError` When neither `bundle` nor `entry` is provided.
 *
 * @example
 * ```ts
 * import { createSPAWebApp } from "ttunlov:webapp/spa";
 *
 * async function boot(): Promise<void> {
 *   using app = await createSPAWebApp({
 *     entry: new URL("./client.ts", import.meta.url),
 *     title: "My App",
 *   });
 *   console.log(typeof app.fetch);
 * }
 * console.log(typeof boot);
 * ```
 */
export async function createSPAWebApp(options: SPAWebAppOptions): Promise<DisposableWebApp> {
  const {
    bundle,
    entry,
    hotReload = false,
    middleware,
    minify,
    onError,
    onNotFound,
    project,
    publicPath,
    reloadPath,
    routes: extraRoutes = [],
    sourceMap,
    ...spaOptions
  } = options;

  const source = await resolveBrowserBundleSource(
    {
      ...(bundle === undefined ? {} : { bundle }),
      ...(entry === undefined ? {} : { entry }),
      hotReload,
      ...(minify === undefined ? {} : { minify }),
      ...(project === undefined ? {} : { project }),
      ...(publicPath === undefined ? {} : { publicPath }),
      ...(sourceMap === undefined ? {} : { sourceMap }),
    },
    "createSPAWebApp",
  );

  let spaRoutes: readonly Route[];
  if (IS_RELEASE || source.session === undefined) {
    if (source.bundle === undefined) {
      throw new TypeError("createSPAWebApp() failed to resolve a browser bundle");
    }
    const baseRoutes = defineSPA(source.bundle, spaOptions);
    spaRoutes =
      !IS_RELEASE && hotReload ? wrapWithLiveReloadRoutes(baseRoutes, reloadPath) : baseRoutes;
  } else {
    spaRoutes = defineDevSPA(source.session, {
      ...spaOptions,
      ...(reloadPath === undefined ? {} : { reloadPath }),
    });
  }

  const app = createWebApp({
    ...(middleware === undefined ? {} : { middleware }),
    ...(onError === undefined ? {} : { onError }),
    ...(onNotFound === undefined ? {} : { onNotFound }),
    router: defineRouter(...extraRoutes, ...spaRoutes),
  });
  return createDisposableWebApp(app, source.cleanup);
}

/**
 * Creates a `DisposableWebApp` via `createSPAWebApp()` and binds it to an HTTP
 * server via `ttunlov:net/http`'s `serve()`. Disposing the returned
 * `WebAppServer` stops the HTTP server and disposes the underlying SPA app
 * (including any `hotReload` file watcher).
 *
 * @param options Bundle or entrypoint, optional `hotReload`, `routes`, `middleware`, HTML5 shell options, and HTTP binding options (`hostname`, `port`, `tls`).
 * @returns Active `WebAppServer` handle (`await using server = await serveSPAWebApp(...)`).
 * @throws `TypeError` When neither `bundle` nor `entry` is provided.
 *
 * @example
 * ```ts
 * import { serveSPAWebApp } from "ttunlov:webapp/spa";
 *
 * async function boot(): Promise<void> {
 *   await using server = await serveSPAWebApp({
 *     entry: new URL("./client.ts", import.meta.url),
 *     hostname: "127.0.0.1",
 *     port: 0,
 *     title: "My App",
 *   });
 *   console.log(`Listening on http://${server.hostname}:${server.port}`);
 * }
 * console.log(typeof boot);
 * ```
 */
export async function serveSPAWebApp(
  options: ServeSPAWebAppOptions,
): Promise<WebAppServer<DisposableWebApp>> {
  const { appOptions, serveOptions } = splitServeOptions(options);
  const app = await createSPAWebApp(appOptions);
  return bindWebAppServer(app, serveOptions);
}

/**
 * Turns a `BrowserBundleResult` into standard `Route[]` ready for either
 * static ejection via `prerenderRoutesToFileSystem()` (`ttunlov:webapp/ssg`)
 * or live serving via `createWebApp()` (`ttunlov:webapp/server`):
 * - Every bundled JS/CSS asset route tagged with `withSSG(true, ...)`
 * - Root HTML5 shell route (`basePath` -> `index.html`) tagged with `withSSG(true, ...)`
 * - Optional `fallback` HTML route (for example `"/200.html"`) tagged with `withSSG(true, ...)`
 * - Live-server wildcard fallback (`/*`) tagged with `withSSG(false, ...)`
 *
 * @param bundle Output produced by `Bundler.bundleBrowser()`.
 * @param options Optional entry selection, base path, fallback filename, and HTML5 shell options.
 * @returns Flat read-only array of routes.
 * @throws `RangeError` When `options.entryName` is not present in `bundle.entries`.
 * @throws `TypeError` When `options.entryName` is omitted and `bundle.entries` does not have exactly one entry.
 *
 * @example
 * ```ts
 * import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
 * import { createBundler } from "ttunlov:toolchain/bundling";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { defineSPA } from "ttunlov:webapp/spa";
 * import { prerenderRoutesToFileSystem } from "ttunlov:webapp/ssg";
 *
 * async function exportSPA(): Promise<void> {
 *   const bundler = createBundler({ project: createProjectDirectories(".") });
 *   const bundle = await bundler.bundleBrowser({ entries: { app: "src/client.ts" } });
 *   const routes = defineSPA(bundle, { fallback: "200.html", title: "My App" });
 *   await prerenderRoutesToFileSystem(routes, {
 *     fileSystem: LOGICAL_FILE_SYSTEM,
 *     outputDirectory: "dist",
 *     prerenderAll: true,
 *   });
 * }
 * console.log(typeof exportSPA);
 * ```
 */
export function defineSPA(bundle: BrowserBundleResult, options: SPAOptions = {}): readonly Route[] {
  const {
    assetCacheControl = DEFAULT_ASSET_CACHE_CONTROL,
    basePath,
    entryName,
    fallback,
    ...shellOptions
  } = options;

  const entry = resolveBundleEntry(bundle, entryName, "defineSPA");
  const normalizedBasePath = normalizeBasePath(basePath);
  const shellCallback = createShellCallback(entry, shellOptions);

  const assetRoutes = bundle.assets.map((asset) =>
    defineEndpoint(
      joinPathname(normalizedBasePath, asset.filePath),
      createBundleAssetCallback(asset, assetCacheControl),
    ),
  );

  const concreteShellRoutes: Route[] = [defineEndpoint(normalizedBasePath, shellCallback)];
  if (fallback !== undefined && fallback.length > 0) {
    concreteShellRoutes.push(
      defineEndpoint(joinPathname(normalizedBasePath, fallback), shellCallback),
    );
  }

  const wildcardPath = normalizedBasePath === "/" ? "/*" : `${normalizedBasePath}/*`;
  const wildcardFallbackRoutes = withSSG(false, defineEndpoint(wildcardPath, shellCallback));

  return [...withSSG(true, ...assetRoutes, ...concreteShellRoutes), ...wildcardFallbackRoutes];
}

/**
 * Bundles `options.entry` (or uses a prebuilt `options.bundle`) and ejects the
 * static SPA shell, optional `fallback` file, and content-hashed JS/CSS assets
 * to `options.outputDirectory`.
 *
 * @param options Bundle or entrypoint, `outputDirectory`, and optional `fileSystem`, `fallback`, `minify`, and HTML5 shell options.
 * @returns Report listing every written file and any skipped route patterns.
 * @throws `TypeError` When neither `bundle` nor `entry` is provided.
 *
 * @example
 * ```ts
 * import { exportSPAWebApp } from "ttunlov:webapp/spa";
 *
 * async function build(): Promise<void> {
 *   const report = await exportSPAWebApp({
 *     entry: new URL("./client.ts", import.meta.url),
 *     fallback: "200.html",
 *     outputDirectory: "dist",
 *     title: "My App",
 *   });
 *   console.log(report.files.length);
 * }
 * console.log(typeof build);
 * ```
 */
export async function exportSPAWebApp(
  options: ExportSPAWebAppOptions,
): Promise<PrerenderRoutesToFileSystemResult> {
  const {
    bundle,
    entry,
    fileSystem = LOGICAL_FILE_SYSTEM,
    minify,
    origin,
    outputDirectory,
    project,
    publicPath,
    sourceMap,
    ...spaOptions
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
    "exportSPAWebApp",
  );

  const routes = defineSPA(resolvedBundle, spaOptions);
  return prerenderRoutesToFileSystem(routes, {
    fileSystem,
    ...(origin === undefined ? {} : { origin }),
    outputDirectory,
  });
}

/**
 * Renders the HTML5 shell document for a `BrowserBundleEntry`, using either
 * the built-in HTML5 shell or a custom Jinja2 `template`.
 *
 * @param entry Entry metadata from `BrowserBundleResult.entries`.
 * @param options Optional `title`, `lang`, `mountID`, `head`, `nonce`, `template`, and `templateData`.
 * @returns Rendered HTML5 document string.
 *
 * @example
 * ```ts
 * import { renderSPAShell } from "ttunlov:webapp/spa";
 *
 * const html = renderSPAShell(
 *   {
 *     preloadPaths: [],
 *     scriptPath: "/chunks/app-12345678.js",
 *     stylePaths: ["/assets/app-87654321.css"],
 *   },
 *   { title: "My App" },
 * );
 * console.log(html.includes("<title>My App</title>"));
 * ```
 */
export function renderSPAShell(entry: BrowserBundleEntry, options: SPAShellOptions = {}): string {
  const context: SPAShellTemplateContext = {
    data: options.templateData ?? {},
    head: options.head ?? "",
    lang: options.lang ?? DEFAULT_LANG,
    mountID: options.mountID ?? DEFAULT_MOUNT_ID,
    nonce: options.nonce,
    preloadPaths: entry.preloadPaths,
    scriptPath: entry.scriptPath,
    stylePaths: entry.stylePaths,
    title: options.title ?? "",
  };

  if (options.template === undefined) {
    return renderDefaultHTMLShell(context);
  }

  const templateRecord = context as unknown as Record<string, unknown>;
  if (typeof options.template === "string") {
    return renderJinja2Template(options.template, templateRecord);
  }
  return options.template.render(templateRecord);
}
