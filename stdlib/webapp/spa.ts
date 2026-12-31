/**
 * `ttunlov:webapp/spa`: Single-page application HTML5 shell rendering and
 * standard route generation (`renderSPAShell`, `defineSPA`) for
 * `BrowserBundleResult` outputs, compatible with both `createWebApp()` and
 * `prerenderRoutesToFileSystem()`.
 *
 * @module
 */

import type { Jinja2Template } from "ttunlov:text/jinja2";
import type {
  BrowserBundleAsset,
  BrowserBundleEntry,
  BrowserBundleResult,
} from "ttunlov:toolchain/bundling";
import type { EndpointCallback, Route } from "ttunlov:webapp/router";
import { encodeText as encodeHTMLEntities } from "ttunlov:encoding/entities";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { joinPathname } from "ttunlov:platform/url";
import { render as renderJinja2Template } from "ttunlov:text/jinja2";
import { defineEndpoint } from "ttunlov:webapp/router";
import { getCSPNonce } from "ttunlov:webapp/security";
import { withSSG } from "ttunlov:webapp/ssg";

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

const DEFAULT_ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";
const DEFAULT_LANG = "en";
const DEFAULT_MOUNT_ID = "app";

function normalizeBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath.length === 0 || basePath === "/") {
    return "/";
  }
  const withLeadingSlash = basePath.startsWith("/") ? basePath : `/${basePath}`;
  const trimmed = withLeadingSlash.replace(/\/+$/u, "");
  return trimmed.length === 0 ? "/" : trimmed;
}

function resolveBundleEntry(
  bundle: BrowserBundleResult,
  entryName: string | undefined,
): BrowserBundleEntry {
  if (entryName !== undefined) {
    const selected = bundle.entries[entryName];
    if (selected === undefined) {
      throw new RangeError(`Browser bundle does not contain entry "${entryName}"`);
    }
    return selected;
  }

  const entryNames = Object.keys(bundle.entries);
  if (entryNames.length !== 1) {
    throw new TypeError(
      `defineSPA() requires options.entryName when bundle.entries contains ${entryNames.length} entries`,
    );
  }
  const soleEntryName = entryNames[0];
  const soleEntry = soleEntryName === undefined ? undefined : bundle.entries[soleEntryName];
  if (soleEntry === undefined) {
    throw new TypeError("defineSPA() could not resolve the sole bundle entry");
  }
  return soleEntry;
}

function renderDefaultHTMLShell(context: SPAShellTemplateContext): string {
  const safeLang = encodeHTMLEntities(context.lang);
  const safeMountID = encodeHTMLEntities(context.mountID);
  const safeScriptPath = encodeHTMLEntities(context.scriptPath);
  const titleTag =
    context.title.length > 0 ? `<title>${encodeHTMLEntities(context.title)}</title>` : "";
  const styleTags = context.stylePaths
    .map((stylePath) => `<link rel="stylesheet" href="${encodeHTMLEntities(stylePath)}">`)
    .join("");
  const preloadTags = context.preloadPaths
    .map((preloadPath) => `<link rel="modulepreload" href="${encodeHTMLEntities(preloadPath)}">`)
    .join("");
  const nonceAttribute =
    context.nonce === undefined ? "" : ` nonce="${encodeHTMLEntities(context.nonce)}"`;

  return `<!DOCTYPE html>\n<html lang="${safeLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${titleTag}${styleTags}${preloadTags}${context.head}</head><body><div id="${safeMountID}"></div><script type="module"${nonceAttribute} src="${safeScriptPath}"></script></body></html>`;
}

function createAssetCallback(
  asset: BrowserBundleAsset,
  assetCacheControl: string,
): EndpointCallback {
  const contentType = asset.contentType;
  const contentLength = asset.bytes.byteLength.toString();

  return (context) => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return;
    }
    const headers = new Headers({
      "Cache-Control": assetCacheControl,
      "Content-Length": contentLength,
      "Content-Type": contentType,
    });
    return new Response(method === HTTP_METHOD.head ? null : asset.bytes, {
      headers,
      status: 200,
    });
  };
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
    const bytes = encodeUTF8Text(html);
    const headers = new Headers({
      "Content-Length": bytes.byteLength.toString(),
      "Content-Type": "text/html; charset=utf-8",
    });
    return new Response(method === HTTP_METHOD.head ? null : bytes, {
      headers,
      status: 200,
    });
  };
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

  const entry = resolveBundleEntry(bundle, entryName);
  const normalizedBasePath = normalizeBasePath(basePath);
  const shellCallback = createShellCallback(entry, shellOptions);

  const assetRoutes = bundle.assets.map((asset) =>
    defineEndpoint(
      joinPathname(normalizedBasePath, asset.filePath),
      createAssetCallback(asset, assetCacheControl),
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
