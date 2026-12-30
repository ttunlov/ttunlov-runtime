/**
 * `ttunlov:webapp/prerender`: Declarative route-level prerendering
 * (`withPrerender`, `prerenderRoutes`, `prerenderRoutesToFileSystem`) for
 * Svelte views, layouts, groups, HTTP endpoints, and VFS static routes.
 */

import type { ReadableFileSystem, WritableFileSystem } from "ttunlov:io/types";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback, Route, RouteItem } from "ttunlov:webapp/router";
import type { MapRouteParameters } from "ttunlov:webapp/types";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";
import { createWritableVirtualFileSystem } from "ttunlov:io/vfs";
import { HTTP_METHOD, HTTPRedirect } from "ttunlov:net/_http/types";
import { joinPathname, resolveURL } from "ttunlov:platform/url";
import { test as testGlob } from "ttunlov:text/glob";
import { defineRouter } from "ttunlov:webapp/router";

/**
 * Output file layout strategy for extensionless HTML routes in
 * `prerenderRoutesToFileSystem()`.
 *
 * @example
 * ```ts
 * import { PRERENDER_FILE_FORMAT } from "ttunlov:webapp/prerender";
 *
 * const format = PRERENDER_FILE_FORMAT.directory;
 * ```
 */
export const PRERENDER_FILE_FORMAT = {
  /** Emit extensionless routes as `<path>/index.html` (for example `/about` -> `about/index.html`). */
  directory: "directory",
  /** Emit extensionless routes as `<path>.html` (for example `/about` -> `about.html`). */
  file: "file",
} as const;

/**
 * Union of supported `prerenderRoutesToFileSystem()` file layout formats.
 *
 * @example
 * ```ts
 * import type { PrerenderFileFormat } from "ttunlov:webapp/prerender";
 *
 * const format: PrerenderFileFormat = "directory";
 * ```
 */
export type PrerenderFileFormat =
  (typeof PRERENDER_FILE_FORMAT)[keyof typeof PRERENDER_FILE_FORMAT];

/**
 * Parameter map returned for a single prerendered entry of a parameterized
 * route.
 *
 * @example
 * ```ts
 * import type { PrerenderParameters } from "ttunlov:webapp/prerender";
 *
 * const parameters: PrerenderParameters = { slug: "hello-world" };
 * ```
 */
export type PrerenderParameters = Readonly<Record<string, string>>;

type PrerenderEntryParameters<Path extends string> = string extends Path
  ? PrerenderParameters
  : MapRouteParameters<Path>;

/**
 * Sync or async callback returning the concrete parameter sets to prerender
 * for a parameterized route (such as `"/posts/:slug"`).
 *
 * @example
 * ```ts
 * import type { PrerenderEntries } from "ttunlov:webapp/prerender";
 *
 * const listEntries: PrerenderEntries<"/posts/:slug"> = async () => [
 *   { slug: "hello" },
 *   { slug: "world" },
 * ];
 * ```
 */
export type PrerenderEntries<Path extends string = string> = () =>
  | Promise<readonly PrerenderEntryParameters<Path>[]>
  | readonly PrerenderEntryParameters<Path>[];

/**
 * Prerender rule attached via `withPrerender()`:
 * - `true`: prerender a static route or `defineStaticDirectory()` route.
 * - `false`: explicitly opt a route out of an enclosing `withPrerender(true, ...)` or `prerenderAll: true`.
 * - `() => entries`: prerender a parameterized route for each returned parameter map.
 *
 * @example
 * ```ts
 * import type { PrerenderRule } from "ttunlov:webapp/prerender";
 *
 * const staticRule: PrerenderRule = true;
 * ```
 */
export type PrerenderRule<Path extends string = string> = boolean | PrerenderEntries<Path>;

/**
 * Configuration options for `prerenderRoutes()`.
 *
 * @example
 * ```ts
 * import type { PrerenderRoutesOptions } from "ttunlov:webapp/prerender";
 *
 * const options: PrerenderRoutesOptions = {
 *   origin: "https://example.com",
 *   prerenderAll: true,
 * };
 * ```
 */
export interface PrerenderRoutesOptions {
  /**
   * Synthetic origin used when constructing `GET` requests during prerendering.
   *
   * @default `"http://localhost"`
   */
  readonly origin?: string;
  /**
   * Prerender every route unless explicitly opted out via `withPrerender(false, ...)`.
   *
   * @default `false`
   */
  readonly prerenderAll?: boolean;
}

/**
 * Configuration options for `prerenderRoutesToFileSystem()`.
 *
 * @example
 * ```ts
 * import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
 * import type { PrerenderRoutesToFileSystemOptions } from "ttunlov:webapp/prerender";
 *
 * const options: PrerenderRoutesToFileSystemOptions = {
 *   fileSystem: LOGICAL_FILE_SYSTEM,
 *   outputDirectory: "dist",
 *   prerenderAll: true,
 * };
 * ```
 */
export interface PrerenderRoutesToFileSystemOptions extends PrerenderRoutesOptions {
  /** Destination `WritableFileSystem` (such as `ttunlov:io/filesystem` or `ttunlov:io/memory`). */
  readonly fileSystem: WritableFileSystem;
  /**
   * Output file layout for extensionless HTML routes.
   *
   * @default `"directory"`
   */
  readonly format?: PrerenderFileFormat;
  /** Optional subdirectory inside `fileSystem` to confine all writes to. */
  readonly outputDirectory?: string;
}

/**
 * Metadata for a single file emitted by `prerenderRoutesToFileSystem()`.
 *
 * @example
 * ```ts
 * import type { PrerenderedFileEntry } from "ttunlov:webapp/prerender";
 *
 * const entry: PrerenderedFileEntry = {
 *   byteLength: 128,
 *   filePath: "about/index.html",
 *   pathname: "/about",
 *   status: 200,
 * };
 * ```
 */
export interface PrerenderedFileEntry {
  /** Number of bytes written to `filePath`. */
  readonly byteLength: number;
  /** Relative output file path written inside `outputDirectory` (or `fileSystem` root). */
  readonly filePath: string;
  /** Source URL pathname that produced this file. */
  readonly pathname: string;
  /** HTTP status code returned by the route during prerendering. */
  readonly status: number;
}

/**
 * Summary report returned by `prerenderRoutesToFileSystem()`.
 *
 * @example
 * ```ts
 * import type { PrerenderRoutesToFileSystemResult } from "ttunlov:webapp/prerender";
 *
 * const result: PrerenderRoutesToFileSystemResult = { files: [], skipped: [] };
 * ```
 */
export interface PrerenderRoutesToFileSystemResult {
  /** Emitted static files in route order. */
  readonly files: readonly PrerenderedFileEntry[];
  /** Route patterns skipped because they were not marked for prerendering (or opted out via `withPrerender(false, ...)`). */
  readonly skipped: readonly string[];
}

interface CachedPrerenderedResponse {
  readonly body: Uint8Array;
  readonly etag: string;
  readonly headers: Headers;
  readonly status: number;
}

interface StaticDirectorySourceMetadata {
  readonly fileSystem: ReadableFileSystem;
  readonly glob?: string;
}

const PRERENDER_RULE: unique symbol = Symbol.for(
  "ttunlov.webapp.prerenderRule",
) as unknown as typeof PRERENDER_RULE;

const STATIC_DIRECTORY_SOURCE: unique symbol = Symbol.for(
  "ttunlov.webapp.staticDirectory",
) as unknown as typeof STATIC_DIRECTORY_SOURCE;

type PrerenderTaggedRoute = Route & {
  readonly [PRERENDER_RULE]?: PrerenderRule;
  readonly [STATIC_DIRECTORY_SOURCE]?: StaticDirectorySourceMetadata;
};

const DEFAULT_PRERENDER_ORIGIN = "http://localhost";
const PARAMETER_TOKEN_PATTERN = /:([A-Za-z0-9_]+)/gu;

function getPrerenderRule(route: Route): PrerenderRule | undefined {
  return (route as PrerenderTaggedRoute)[PRERENDER_RULE];
}

function getStaticDirectorySource(route: Route): StaticDirectorySourceMetadata | undefined {
  return (route as PrerenderTaggedRoute)[STATIC_DIRECTORY_SOURCE];
}

function resolveEffectiveRule(route: Route, prerenderAll: boolean): PrerenderRule | undefined {
  const explicitRule = getPrerenderRule(route);
  if (explicitRule === false) {
    return undefined;
  }
  if (explicitRule !== undefined) {
    return explicitRule;
  }
  return prerenderAll ? true : undefined;
}

function hasRouteParameters(path: string): boolean {
  PARAMETER_TOKEN_PATTERN.lastIndex = 0;
  return PARAMETER_TOKEN_PATTERN.test(path) || path.includes("*");
}

function materializeRoutePath(path: string, parameters: PrerenderParameters): string {
  return path.replace(PARAMETER_TOKEN_PATTERN, (_match, parameterName: string) => {
    const rawValue = parameters[parameterName];
    if (rawValue === undefined) {
      throw new TypeError(
        `Prerender entry for "${path}" is missing required parameter "${parameterName}"`,
      );
    }
    return encodeURIComponent(rawValue);
  });
}

async function collectStaticDirectoryFiles(
  fileSystem: ReadableFileSystem,
  glob: string | undefined,
  directoryPath = "",
): Promise<string[]> {
  const collected: string[] = [];
  for await (const entry of fileSystem.readDirectory(directoryPath)) {
    const relativePath = directoryPath.length === 0 ? entry.name : `${directoryPath}/${entry.name}`;
    if (entry.kind === FILE_SYSTEM_ENTRY_KIND.directory) {
      const nested = await collectStaticDirectoryFiles(fileSystem, glob, relativePath);
      for (const nestedPath of nested) {
        collected.push(nestedPath);
      }
    } else if (
      entry.kind === FILE_SYSTEM_ENTRY_KIND.file &&
      (glob === undefined || testGlob(glob, relativePath))
    ) {
      collected.push(relativePath);
    }
  }
  return collected;
}

function buildStaticDirectoryPathname(routePath: string, relativeFilePath: string): string {
  const mountPrefix = routePath.replace(/\{\/\*\}\?$/u, "").replace(/\/\*$/u, "");
  const encodedSegments = relativeFilePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return joinPathname(mountPrefix, encodedSegments);
}

function computeStrongETag(body: Uint8Array): string {
  // Two independent 32-bit FNV-1a lanes avoid pulling in Web Crypto while
  // giving a deterministic strong ETag tied to byte length and content.
  let hashPrimary = 0x811c9dc5;
  let hashSecondary = 0x01000193;
  for (let index = 0; index < body.byteLength; index += 1) {
    const byte = body[index] ?? 0;
    hashPrimary ^= byte;
    hashPrimary = Math.imul(hashPrimary, 0x01000193) >>> 0;
    hashSecondary ^= byte ^ (index & 0xff);
    hashSecondary = Math.imul(hashSecondary, 0x85ebca6b) >>> 0;
  }
  const primaryHex = hashPrimary.toString(16).padStart(8, "0");
  const secondaryHex = hashSecondary.toString(16).padStart(8, "0");
  return `"${body.byteLength.toString(16)}-${primaryHex}${secondaryHex}"`;
}

function matchesIfNoneMatch(headerValue: string | null, etag: string): boolean {
  if (headerValue === null) {
    return false;
  }
  const trimmed = headerValue.trim();
  if (trimmed === "*") {
    return true;
  }
  const normalizedTarget = etag.startsWith("W/") ? etag.slice(2) : etag;
  for (const candidate of trimmed.split(",")) {
    const cleaned = candidate.trim();
    const normalizedCandidate = cleaned.startsWith("W/") ? cleaned.slice(2) : cleaned;
    if (normalizedCandidate === normalizedTarget) {
      return true;
    }
  }
  return false;
}

function resolveOutputFilePath(pathname: string, format: PrerenderFileFormat): string {
  const decoded = decodeURIComponent(pathname);
  const trimmed = decoded.replace(/^\/+/u, "").replace(/\/+$/u, "");
  if (trimmed.length === 0) {
    return "index.html";
  }

  const lastSlashIndex = trimmed.lastIndexOf("/");
  const lastSegment = lastSlashIndex === -1 ? trimmed : trimmed.slice(lastSlashIndex + 1);
  const dotIndex = lastSegment.lastIndexOf(".");
  if (dotIndex > 0 && dotIndex < lastSegment.length - 1) {
    return trimmed;
  }

  return format === PRERENDER_FILE_FORMAT.file ? `${trimmed}.html` : `${trimmed}/index.html`;
}

async function renderSingleEntry(
  route: Route,
  pathname: string,
  origin: string,
): Promise<[string, CachedPrerenderedResponse]> {
  const url = resolveURL(pathname, origin);
  const match = route.urlPattern.exec(url);
  if (match === null) {
    throw new TypeError(
      `Prerender pathname "${pathname}" did not match route pattern "${route.path}"`,
    );
  }
  const parameters: Record<string, string> = {};
  for (const [key, value] of Object.entries(match.pathname.groups)) {
    if (value !== undefined) {
      parameters[key] = value;
    }
  }
  const request = new Request(url, { method: HTTP_METHOD.get });
  const context: RequestContext = { match, parameters, request, url };

  let response: Response | null | void;
  try {
    response = await route.callback(context);
  } catch (thrownError) {
    if (thrownError instanceof HTTPRedirect) {
      response = thrownError.toResponse();
    } else {
      throw thrownError;
    }
  }

  if (!(response instanceof Response)) {
    throw new TypeError(
      `Prerendered route "${route.path}" (${pathname}) did not return a Response`,
    );
  }

  const body = new Uint8Array(await response.arrayBuffer());
  const headers = new Headers(response.headers);
  headers.set("Content-Length", body.byteLength.toString());
  const existingETag = headers.get("ETag");
  const etag = existingETag ?? computeStrongETag(body);
  if (existingETag === null) {
    headers.set("ETag", etag);
  }

  return [url.pathname, { body, etag, headers, status: response.status }];
}

function createPrerenderedCallback(
  route: Route,
  cachedEntries: ReadonlyMap<string, CachedPrerenderedResponse>,
): EndpointCallback {
  return (context) => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return route.callback(context);
    }

    const cached = cachedEntries.get(context.url.pathname);
    if (cached === undefined) {
      return route.callback(context);
    }

    if (matchesIfNoneMatch(context.request.headers.get("If-None-Match"), cached.etag)) {
      return new Response(null, {
        headers: { ETag: cached.etag },
        status: 304,
      });
    }

    const isHead = method === HTTP_METHOD.head;
    return new Response(isHead ? null : cached.body, {
      headers: new Headers(cached.headers),
      status: cached.status,
    });
  };
}

async function resolveRoutePathnames(
  route: Route,
  rule: PrerenderRule,
): Promise<readonly string[]> {
  if (rule === true) {
    const staticDirectory = getStaticDirectorySource(route);
    if (staticDirectory !== undefined) {
      const relativeFiles = await collectStaticDirectoryFiles(
        staticDirectory.fileSystem,
        staticDirectory.glob,
      );
      return relativeFiles.map((relativeFilePath) =>
        buildStaticDirectoryPathname(route.path, relativeFilePath),
      );
    }

    if (hasRouteParameters(route.path)) {
      throw new TypeError(
        `Parameterized route "${route.path}" requires a prerender function returning parameter entries`,
      );
    }
    return [route.path];
  }

  if (typeof rule === "function") {
    const entries = await rule();
    return entries.map((parameters) => materializeRoutePath(route.path, parameters));
  }

  return [];
}

function attachPrerenderRule(route: Route, prerender: PrerenderRule): Route {
  if (getPrerenderRule(route) !== undefined) {
    return route;
  }
  const taggedRoute = {
    ...route,
    [PRERENDER_RULE]: prerender,
  };
  return taggedRoute;
}

async function prerenderSingleRoute(
  route: Route,
  origin: string,
  prerenderAll: boolean,
): Promise<Route> {
  const rule = resolveEffectiveRule(route, prerenderAll);
  if (rule === undefined) {
    return route;
  }

  const pathnames = await resolveRoutePathnames(route, rule);
  const renderedPairs = await Promise.all(
    pathnames.map((pathname) => renderSingleEntry(route, pathname, origin)),
  );
  const cachedEntries = new Map<string, CachedPrerenderedResponse>(renderedPairs);

  return {
    ...route,
    callback: createPrerenderedCallback(route, cachedEntries),
  };
}

/**
 * Attaches a prerender rule to every route in `routes` (flattening nested
 * groups, layouts, boundaries, endpoints, views, and static routes). Innermost
 * `withPrerender()` rules take precedence, so `withPrerender(false, ...)` can
 * opt individual routes out of an enclosing `withPrerender(true, ...)` or
 * `prerenderAll: true`.
 *
 * @param prerender `true` for static routes, `false` to opt out, or a callback returning parameter entries.
 * @param routes Routes to tag with the prerender rule.
 * @returns Flat read-only array of tagged routes.
 *
 * @example
 * ```ts
 * import { withPrerender } from "ttunlov:webapp/prerender";
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const staticRoutes = withPrerender(
 *   true,
 *   defineEndpoint("/robots.txt", () => new Response("User-agent: *\nAllow: /\n")),
 * );
 * ```
 */
export function withPrerender(
  prerender: PrerenderRule,
  ...routes: readonly RouteItem[]
): readonly Route[] {
  return defineRouter(...routes).map((route) => attachPrerenderRule(route, prerender));
}

/**
 * Prerenders routes into immutable in-memory responses (with precomputed
 * `Content-Length`, `ETag`, `If-None-Match` `304`, and `HEAD` support) and
 * returns a new flat router array ready for `createWebApp({ router })`.
 *
 * By default (`prerenderAll: false`), only routes tagged with
 * `withPrerender()` are prerendered. With `prerenderAll: true`, every route
 * except those opted out via `withPrerender(false, ...)` is prerendered.
 * For parameterized routes, any request whose parameters were not prerendered
 * falls back to the live route handler, and non-`GET`/`HEAD` methods always
 * delegate to the live handler.
 *
 * @param routes Route tree (may contain nested arrays, groups, layouts, views, endpoints, and static routes).
 * @param options Optional prerendering configuration (`origin`, `prerenderAll`).
 * @returns New flat read-only route array serving cached responses for prerendered routes.
 *
 * @example
 * ```ts
 * import { prerenderRoutes, withPrerender } from "ttunlov:webapp/prerender";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { createWebApp } from "ttunlov:webapp/server";
 *
 * const rawRoutes = defineRouter(
 *   withPrerender(true, defineEndpoint("/sitemap.xml", () => new Response("<urlset/>"))),
 * );
 * const app = createWebApp({ router: await prerenderRoutes(rawRoutes) });
 * ```
 */
export function prerenderRoutes(
  routes: readonly RouteItem[],
  options: PrerenderRoutesOptions = {},
): Promise<readonly Route[]> {
  try {
    const origin = options.origin ?? DEFAULT_PRERENDER_ORIGIN;
    const prerenderAll = options.prerenderAll ?? false;
    const flatRoutes = defineRouter(...routes);

    return Promise.all(
      flatRoutes.map((route) => prerenderSingleRoute(route, origin, prerenderAll)),
    );
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

/**
 * Prerenders routes to a `WritableFileSystem` for static site generation (SSG)
 * or `--embed-directory` packaging.
 *
 * Follows the same route selection rules as `prerenderRoutes()`: only routes
 * tagged with `withPrerender()` are emitted by default, or every route except
 * those opted out via `withPrerender(false, ...)` when `prerenderAll: true`.
 * Paths with file extensions (such as `/sitemap.xml` or `/assets/app.css`) are
 * written verbatim, while extensionless HTML paths use `format`
 * (`"directory"` -> `about/index.html`, `"file"` -> `about.html`).
 *
 * @param routes Route tree to export.
 * @param options Destination `fileSystem`, optional `outputDirectory`, `format`, `origin`, and `prerenderAll`.
 * @returns Report listing every written file and any skipped route patterns.
 *
 * @example
 * ```ts
 * import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
 * import { prerenderRoutesToFileSystem } from "ttunlov:webapp/prerender";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const routes = defineRouter(
 *   defineEndpoint("/", () => new Response("<h1>Hello</h1>")),
 * );
 * const report = await prerenderRoutesToFileSystem(routes, {
 *   fileSystem: LOGICAL_FILE_SYSTEM,
 *   outputDirectory: "dist",
 *   prerenderAll: true,
 * });
 * ```
 */
export async function prerenderRoutesToFileSystem(
  routes: readonly RouteItem[],
  options: PrerenderRoutesToFileSystemOptions,
): Promise<PrerenderRoutesToFileSystemResult> {
  const format = options.format ?? PRERENDER_FILE_FORMAT.directory;
  const origin = options.origin ?? DEFAULT_PRERENDER_ORIGIN;
  const prerenderAll = options.prerenderAll ?? false;
  const flatRoutes = defineRouter(...routes);

  if (options.outputDirectory !== undefined && options.outputDirectory.length > 0) {
    await options.fileSystem.createDirectory(options.outputDirectory, { recursive: true });
  }
  const outputVFS = createWritableVirtualFileSystem({
    fileSystem: options.fileSystem,
    ...(options.outputDirectory === undefined ? {} : { path: options.outputDirectory }),
  });

  const activeEntries: { readonly route: Route; readonly rule: PrerenderRule }[] = [];
  const skipped: string[] = [];

  for (const route of flatRoutes) {
    const rule = resolveEffectiveRule(route, prerenderAll);
    if (rule === undefined) {
      skipped.push(route.path);
      continue;
    }
    activeEntries.push({ route, rule });
  }

  const writeRenderedEntry = async (
    pathname: string,
    cached: CachedPrerenderedResponse,
  ): Promise<PrerenderedFileEntry> => {
    const filePath = resolveOutputFilePath(pathname, format);
    const lastSlashIndex = filePath.lastIndexOf("/");
    if (lastSlashIndex !== -1) {
      await outputVFS.createDirectory(filePath.slice(0, lastSlashIndex), { recursive: true });
    }
    await outputVFS.writeBytes(filePath, cached.body);
    return {
      byteLength: cached.body.byteLength,
      filePath,
      pathname,
      status: cached.status,
    };
  };

  const renderedGroups = await Promise.all(
    activeEntries.map(async ({ route, rule }) => {
      const pathnames = await resolveRoutePathnames(route, rule);
      const renderedPairs = await Promise.all(
        pathnames.map((pathname) => renderSingleEntry(route, pathname, origin)),
      );
      return Promise.all(
        renderedPairs.map(([pathname, cached]) => writeRenderedEntry(pathname, cached)),
      );
    }),
  );

  const files = renderedGroups.flat();
  return { files, skipped };
}
