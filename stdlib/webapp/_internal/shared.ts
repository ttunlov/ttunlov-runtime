/**
 * Internal HTTP helpers shared across `stdlib/webapp/*` modules.
 *
 * @module ttunlov:webapp/_internal/shared
 * @internal
 */

import type {
  BrowserBundleAsset,
  BrowserBundleEntry,
  BrowserBundleResult,
} from "ttunlov:toolchain/bundling";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback, RouteItem } from "ttunlov:webapp/router";
import { encodeText as encodeHTMLEntities } from "ttunlov:encoding/entities";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { HTTP_METHOD } from "ttunlov:net/_http/types";

/** Shared Svelte context key for isomorphic `RouteContext` (`getRouteContext()`). */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Symbol.for() produces a cross-bundle singleton typed as a unique symbol
export const ROUTE_CONTEXT_KEY: unique symbol = Symbol.for(
  "ttunlov.webapp.svelte.routeContext",
) as unknown as typeof ROUTE_CONTEXT_KEY;

/** Shared route metadata key linking `defineStaticDirectory()` (`ttunlov:webapp/vfs`) to `ttunlov:webapp/ssg`. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Symbol.for() produces a cross-bundle singleton typed as a unique symbol
export const STATIC_DIRECTORY_SOURCE: unique symbol = Symbol.for(
  "ttunlov.webapp.staticDirectory",
) as unknown as typeof STATIC_DIRECTORY_SOURCE;

/** Appends `headerName` to `headers`'s `Vary` header if not already present (case-insensitive). */
export function appendVary(headers: Headers, headerName: string): void {
  const existing = headers.get("vary");
  if (existing === null || existing.length === 0) {
    headers.set("vary", headerName);
    return;
  }
  const target = headerName.toLowerCase();
  if (existing.split(",").some((token) => token.trim().toLowerCase() === target)) {
    return;
  }
  headers.set("vary", `${existing}, ${headerName}`);
}

/** Rejects ASCII control characters (`0x00–0x1F`, `0x7F`) and `;` (`0x3B`) in HTTP header values. */
export function assertSafeHeaderValue(label: string, value: string): void {
  for (let index = 0; index < value.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || code === 0x3b) {
      throw new TypeError(`Invalid ${label}: "${value}"`);
    }
  }
}

/** Extracts an integer 4xx/5xx HTTP status from an unknown error, defaulting to `500`. */
export function extractErrorStatus(error: unknown): number {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { readonly status: unknown }).status;
    if (typeof status === "number" && Number.isInteger(status) && status >= 400 && status <= 599) {
      return status;
    }
  }
  return 500;
}

/** Returns `true` when `candidate` is a compiled `Route` or nested `RouteItem` array. */
export function isRouteItem(candidate: unknown): candidate is RouteItem {
  if (Array.isArray(candidate)) {
    return true;
  }
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    "callback" in candidate &&
    "path" in candidate &&
    "urlPattern" in candidate
  );
}

/** Normalizes a URL mount base path to `"/"` or `"/prefix"` without trailing slashes. */
export function normalizeBasePath(basePath: string | undefined): string {
  if (basePath === undefined || basePath.length === 0 || basePath === "/") {
    return "/";
  }
  const withLeadingSlash = basePath.startsWith("/") ? basePath : `/${basePath}`;
  const trimmed = withLeadingSlash.replace(/\/+$/u, "");
  return trimmed.length === 0 ? "/" : trimmed;
}

/** Resolves a named or sole `BrowserBundleEntry` from a `BrowserBundleResult`. */
export function resolveBundleEntry(
  bundle: BrowserBundleResult,
  entryName: string | undefined,
  callerName: string,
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
      `${callerName}() requires options.entryName when bundle.entries contains ${entryNames.length} entries`,
    );
  }
  const soleEntryName = entryNames[0];
  const soleEntry = soleEntryName === undefined ? undefined : bundle.entries[soleEntryName];
  if (soleEntry === undefined) {
    throw new TypeError(`${callerName}() could not resolve the sole bundle entry`);
  }
  return soleEntry;
}

/** Creates a `200` `Response` serving an in-memory `BrowserBundleAsset` (suppressing body on `HEAD`). */
export function createBundleAssetResponse(
  asset: BrowserBundleAsset,
  method: string,
  cacheControl: string,
): Response {
  const headers = new Headers({
    "Cache-Control": cacheControl,
    "Content-Length": asset.bytes.byteLength.toString(),
    "Content-Type": asset.contentType,
  });
  return new Response(method === HTTP_METHOD.head ? null : asset.bytes, {
    headers,
    status: 200,
  });
}

/** Creates a `GET`/`HEAD` endpoint callback serving an in-memory `BrowserBundleAsset`. */
export function createBundleAssetCallback(
  asset: BrowserBundleAsset,
  cacheControl: string,
): EndpointCallback {
  return (context): Response | undefined => {
    const method = context.request.method;
    if (method !== HTTP_METHOD.get && method !== HTTP_METHOD.head) {
      return undefined;
    }
    return createBundleAssetResponse(asset, method, cacheControl);
  };
}

/** Accepted HTTP header inputs normalized into a fresh mutable `Headers` instance. */
export type ReadonlyHeadersInput =
  | Headers
  | Readonly<Record<string, string>>
  | readonly (readonly [string, string])[];

function isHeaderTupleList(
  value: ReadonlyHeadersInput,
): value is readonly (readonly [string, string])[] {
  return Array.isArray(value);
}

/** Copies any `Headers`, tuple list, or string record into a fresh `Headers` instance. */
export function createHeadersFromInput(extraHeaders?: ReadonlyHeadersInput): Headers {
  const headers = new Headers();
  if (extraHeaders === undefined) {
    return headers;
  }
  if (extraHeaders instanceof Headers) {
    return new Headers(extraHeaders);
  }
  if (isHeaderTupleList(extraHeaders)) {
    for (const [headerName, headerValue] of extraHeaders) {
      headers.append(headerName, headerValue);
    }
    return headers;
  }
  for (const [headerName, headerValue] of Object.entries(extraHeaders)) {
    headers.set(headerName, headerValue);
  }
  return headers;
}

/** Creates a UTF-8 `text/html; charset=utf-8` `Response` with `Content-Length` and `HEAD` support. */
export function createUTF8HTMLResponse(
  html: string,
  options: {
    readonly headers?: ReadonlyHeadersInput;
    readonly isHead?: boolean;
    readonly status?: number;
  } = {},
): Response {
  const bytes = encodeUTF8Text(html);
  const headers = createHeadersFromInput(options.headers);
  headers.set("Content-Length", bytes.byteLength.toString());
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "text/html; charset=utf-8");
  }
  return new Response(options.isHead === true ? null : bytes, {
    headers,
    status: options.status ?? 200,
  });
}

/** Wraps an endpoint callback to transform non-`HEAD` `text/html` `Response` bodies and update `Content-Length`. */
export function createHTMLTransformMiddleware(
  transform: (html: string, context: RequestContext, headers: Headers) => Promise<string> | string,
  options: { readonly wrapExecution?: <Result>(run: () => Result) => Result } = {},
): Middleware {
  return (callback) => {
    return async (context) => {
      const outcome =
        options.wrapExecution === undefined
          ? await callback(context)
          : await options.wrapExecution(() => callback(context));
      if (!(outcome instanceof Response) || context.request.method === HTTP_METHOD.head) {
        return outcome;
      }

      const contentType = outcome.headers.get("content-type");
      if (contentType === null || !contentType.toLowerCase().includes("text/html")) {
        return outcome;
      }

      const headers = new Headers(outcome.headers);
      const transformedHTML = await transform(await outcome.text(), context, headers);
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

/** Extracts defined `:parameter` string values from a `URLPatternResult`. */
export function extractRouteParameters(
  match: {
    readonly pathname: {
      readonly groups: Readonly<Record<string, string | undefined>>;
    };
  } | null,
): Readonly<Record<string, string>> {
  const parameters: Record<string, string> = {};
  if (match === null) {
    return parameters;
  }
  for (const [key, value] of Object.entries(match.pathname.groups)) {
    if (value !== undefined) {
      parameters[key] = value;
    }
  }
  return parameters;
}

/** Renders `<link rel="stylesheet">` and `<link rel="modulepreload">` tags for a `BrowserBundleEntry`. */
export function renderBundleHeadLinks(entry: BrowserBundleEntry): string {
  const styleTags = entry.stylePaths
    .map((stylePath) => `<link rel="stylesheet" href="${encodeHTMLEntities(stylePath)}">`)
    .join("");
  const preloadTags = entry.preloadPaths
    .map((preloadPath) => `<link rel="modulepreload" href="${encodeHTMLEntities(preloadPath)}">`)
    .join("");
  return `${styleTags}${preloadTags}`;
}

/** Element ID of the `<script type="application/json">` tag carrying captured SSR RPC payloads. */
export const RPC_HYDRATION_SCRIPT_ID = "__ttunlov_rpc__";

/** Default relative directory holding statically exported RPC response JSON files. */
export const DEFAULT_STATIC_RPC_DIRECTORY = "__ttunlov_rpc";

/** Single serialized RPC HTTP response embedded for hydration or static replay. */
export interface CapturedRPCPayload {
  readonly body: string;
  readonly contentType: string;
}

/** Envelope serialized inside `<script id="__ttunlov_rpc__" type="application/json">`. */
export interface RPCHydrationEnvelope {
  readonly entries?: Readonly<Record<string, CapturedRPCPayload>>;
  readonly staticBasePath?: string;
}

/**
 * Computes a deterministic, browser-safe 64-bit hex cache key (dual-seed
 * FNV-1a) from an RPC endpoint pathname and serialized request body.
 */
export function computeRPCCacheKey(pathname: string, requestBody: string): string {
  const input = `${pathname}\0${requestBody}`;
  let hashLow = 0x811c9dc5;
  let hashHigh = 0x050c5d1f;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.codePointAt(index) ?? 0;
    hashLow = Math.imul(hashLow ^ code, 0x01000193) >>> 0;
    hashHigh = Math.imul(hashHigh ^ (code + index), 0x01000193) >>> 0;
  }
  return `${hashHigh.toString(16).padStart(8, "0")}${hashLow.toString(16).padStart(8, "0")}`;
}

/** Serializes a JSON value with HTML-safe Unicode escapes for inline `<script type="application/json">` tags. */
export function serializeSafeInlineJSON(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/** Splits an optional leading options object from variadic `RouteItem` arguments. */
export function splitOptionalRouteOptions<Options extends object>(
  optionsOrFirstRoute: Options | RouteItem | undefined,
  remainingRoutes: readonly RouteItem[],
): { readonly options: Options; readonly routes: readonly RouteItem[] } {
  const hasExplicitOptions = optionsOrFirstRoute !== undefined && !isRouteItem(optionsOrFirstRoute);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- empty record represents omitted optional Options object
  const options = (hasExplicitOptions ? optionsOrFirstRoute : {}) as Options;
  const routes: readonly RouteItem[] =
    optionsOrFirstRoute === undefined
      ? remainingRoutes
      : hasExplicitOptions
        ? remainingRoutes
        : [optionsOrFirstRoute, ...remainingRoutes];
  return { options, routes };
}
