/**
 * `ttunlov:platform/url`: URL parsing, validation, resolution, pathname joining,
 * and `file:` URL conversions.
 *
 * @module
 */
import { isAbsolute, normalize, PathError, SEPARATOR } from "ttunlov:platform/path";

const URL_SCHEME_PATTERN = /^[A-Za-z][A-Za-z0-9+.-]*:/u;
const IPV6_BRACKETS_PATTERN = /^\[|\]$/gu;
const WINDOWS_DRIVE_SEGMENT_PATTERN = /^[A-Za-z]:$/u;
const WINDOWS_LEADING_DRIVE_PATTERN = /^\/[A-Za-z]:/u;

/**
 * Normalized network URL components returned by `parseNetworkURL()`.
 *
 * @example
 * ```ts
 * import type { ParsedNetworkURL } from "ttunlov:platform/url";
 * import { parseNetworkURL } from "ttunlov:platform/url";
 *
 * const parsed: ParsedNetworkURL = parseNetworkURL("https://example.com/api?v=1", {
 *   allowedProtocols: ["http:", "https:"],
 *   secureProtocols: ["https:"],
 * });
 * console.log(parsed.hostHeader, parsed.port);
 * ```
 */
export interface ParsedNetworkURL {
  /** Authority string formatted as `host:port` (with brackets around IPv6 hosts). */
  readonly authority: string;
  /** Canonical serialized URL string. */
  readonly href: string;
  /** Host header value omitting the default port (`80` or `443`). */
  readonly hostHeader: string;
  /** Hostname with any surrounding IPv6 brackets removed. */
  readonly hostname: string;
  /** Whether the URL uses one of the configured secure protocols. */
  readonly isSecure: boolean;
  /** Request target combining pathname (defaulting to `"/"`) and query string. */
  readonly pathAndQuery: string;
  /** Resolved numeric port (explicit or default `80` / `443`). */
  readonly port: number;
  /** Lowercase protocol including trailing colon (for example `"https:"`). */
  readonly protocol: string;
}

/**
 * Validation options for `parseNetworkURL()`.
 *
 * @example
 * ```ts
 * import type { ParseNetworkURLOptions } from "ttunlov:platform/url";
 *
 * const options: ParseNetworkURLOptions = {
 *   allowedProtocols: ["http:", "https:"],
 *   secureProtocols: ["https:"],
 *   rejectHash: true,
 *   requireHost: true,
 * };
 * ```
 */
export interface ParseNetworkURLOptions {
  /** Allowed protocols including trailing colons (for example `["http:", "https:"]`). */
  readonly allowedProtocols: readonly string[];
  /**
   * Optional custom error factory invoked when parsing or validation fails.
   *
   * @default `(message) => new TypeError(message)`
   */
  readonly createError?: (message: string) => Error;
  /**
   * Reject URLs containing a `#fragment` component when `true`.
   *
   * @default `false`
   */
  readonly rejectHash?: boolean;
  /**
   * Reject URLs with an empty hostname when `true`.
   *
   * @default `false`
   */
  readonly requireHost?: boolean;
  /** Protocols treated as secure (defaulting to port `443` instead of `80`). */
  readonly secureProtocols: readonly string[];
}

/**
 * Normalizes a URL string or `URL` instance into a `URL`, optionally resolving
 * against a base URL.
 *
 * @param input URL string or existing `URL` instance.
 * @param base Optional base URL used when resolving a relative `input` string.
 * @returns Parsed `URL` instance.
 * @throws `TypeError` When `input` or `base` cannot be parsed as a valid URL.
 *
 * @example
 * ```ts
 * import { toURL } from "ttunlov:platform/url";
 *
 * const resolved = toURL("/users", "https://example.com/api/");
 * console.log(resolved.href);
 * ```
 */
export function toURL(input: string | URL, base?: string | URL): URL {
  if (input instanceof URL && base === undefined) {
    return input;
  }
  const rawInput = input instanceof URL ? input.href : input;
  if (base === undefined) {
    return new URL(rawInput);
  }
  return new URL(rawInput, base);
}

/**
 * Attempts to parse a URL string or `URL` instance, returning `null` instead of
 * throwing when parsing fails.
 *
 * @param input URL string or existing `URL` instance.
 * @param base Optional base URL used when resolving a relative `input` string.
 * @returns Parsed `URL` instance, or `null` when invalid.
 *
 * @example
 * ```ts
 * import { tryParseURL } from "ttunlov:platform/url";
 *
 * console.log(tryParseURL("not-a-url"));
 * ```
 */
export function tryParseURL(input: string | URL, base?: string | URL): URL | null {
  try {
    return toURL(input, base);
  } catch {
    return null;
  }
}

/**
 * Reports whether a string starts with a syntactically valid URL scheme prefix
 * such as `http:`, `https:`, `file:`, or `data:`.
 *
 * @param input String to inspect.
 * @returns `true` when `input` begins with an ASCII scheme followed by `:`.
 *
 * @example
 * ```ts
 * import { hasURLScheme } from "ttunlov:platform/url";
 *
 * console.log(hasURLScheme("https://example.com"));
 * ```
 */
export function hasURLScheme(input: string): boolean {
  return URL_SCHEME_PATTERN.test(input);
}

/**
 * Reports whether a URL uses a secure scheme (`https:` or `wss:`).
 *
 * @param input URL string or `URL` instance.
 * @returns `true` when the parsed protocol is `"https:"` or `"wss:"`.
 *
 * @example
 * ```ts
 * import { isSecureURL } from "ttunlov:platform/url";
 *
 * console.log(isSecureURL("https://example.com"));
 * ```
 */
export function isSecureURL(input: string | URL): boolean {
  const parsed = tryParseURL(input);
  return parsed !== null && (parsed.protocol === "https:" || parsed.protocol === "wss:");
}

/**
 * Reports whether two URLs share the same non-opaque origin.
 *
 * @param first First URL string or `URL` instance.
 * @param second Second URL string or `URL` instance.
 * @returns `true` when both inputs parse to the same non-`"null"` origin.
 *
 * @example
 * ```ts
 * import { isSameOrigin } from "ttunlov:platform/url";
 *
 * console.log(isSameOrigin("https://example.com/a", "https://example.com/b"));
 * ```
 */
export function isSameOrigin(first: string | URL, second: string | URL): boolean {
  const firstURL = tryParseURL(first);
  const secondURL = tryParseURL(second);
  if (firstURL === null || secondURL === null) {
    return false;
  }
  return firstURL.origin !== "null" && firstURL.origin === secondURL.origin;
}

/**
 * Joins one or more URL pathname segments into a normalized leading-slash path
 * with redundant slashes collapsed.
 *
 * @param segments Pathname segments to join.
 * @returns Normalized pathname starting with `"/"`.
 *
 * @example
 * ```ts
 * import { joinPathname } from "ttunlov:platform/url";
 *
 * console.log(joinPathname("/api/", "/v1/users/"));
 * ```
 */
export function joinPathname(...segments: readonly string[]): string {
  const parts: string[] = [];
  for (const segment of segments) {
    for (const part of segment.split("/")) {
      if (part.length > 0) {
        parts.push(part);
      }
    }
  }
  return parts.length === 0 ? "/" : `/${parts.join("/")}`;
}

/**
 * Resolves a relative or absolute URL string against a base URL.
 *
 * @param input Relative or absolute URL string.
 * @param base Base URL string or `URL` instance.
 * @returns Resolved `URL` instance.
 * @throws `TypeError` When `input` or `base` is not a valid URL.
 *
 * @example
 * ```ts
 * import { resolveURL } from "ttunlov:platform/url";
 *
 * console.log(resolveURL("items/42", "https://example.com/api/").href);
 * ```
 */
export function resolveURL(input: string, base: string | URL): URL {
  return new URL(input, base);
}

/**
 * Resolves a relative path against a base directory URL while ensuring the
 * resulting URL stays within the same origin and base pathname prefix.
 *
 * @param input Relative path to resolve.
 * @param base Base URL whose origin and pathname prefix constrain the result.
 * @returns Resolved `URL` within `base`, or `null` when invalid or escaped.
 *
 * @example
 * ```ts
 * import { resolveContainedURL } from "ttunlov:platform/url";
 *
 * console.log(resolveContainedURL("../secret.txt", "https://example.com/assets/"));
 * ```
 */
export function resolveContainedURL(input: string, base: string | URL): URL | null {
  const baseURL = tryParseURL(base);
  if (baseURL === null) {
    return null;
  }
  const hasTrailingSlash = baseURL.pathname.endsWith("/");
  let normalizedBase: URL;
  if (hasTrailingSlash) {
    normalizedBase = baseURL;
  } else {
    const mutableBase = new URL(baseURL.href);
    mutableBase.pathname = `${mutableBase.pathname}/`;
    normalizedBase = mutableBase;
  }
  const targetURL = tryParseURL(input, normalizedBase);
  if (targetURL === null) {
    return null;
  }
  if (targetURL.origin !== normalizedBase.origin) {
    return null;
  }
  if (!targetURL.pathname.startsWith(normalizedBase.pathname)) {
    return null;
  }
  return targetURL;
}

/**
 * Resolves an explicit base URL or falls back to `globalThis.location.href`
 * when running in a browser-like environment.
 *
 * @param explicit Optional explicit base URL string or `URL` instance.
 * @returns Resolved base `URL`.
 * @throws `TypeError` When no explicit URL is provided and `globalThis.location.href` is unavailable, or when the URL is invalid.
 *
 * @example
 * ```ts
 * import { resolveBaseURL } from "ttunlov:platform/url";
 *
 * console.log(resolveBaseURL("https://example.com/api").href);
 * ```
 */
export function resolveBaseURL(explicit?: string | URL): URL {
  if (explicit !== undefined) {
    return toURL(explicit);
  }
  const locationCandidate: unknown = Reflect.get(globalThis, "location");
  if (typeof locationCandidate === "object" && locationCandidate !== null) {
    const hrefCandidate: unknown = Reflect.get(locationCandidate, "href");
    if (typeof hrefCandidate === "string") {
      return new URL(hrefCandidate);
    }
  }
  throw new TypeError("A base URL is required when globalThis.location.href is unavailable");
}

/**
 * Parses and validates a network URL (`http:`, `https:`, `ws:`, `wss:`, etc.),
 * stripping IPv6 brackets and computing default port, authority, and `Host`
 * header values.
 *
 * @param input URL string or `URL` instance to validate.
 * @param options Allowed protocols, secure protocols, and validation flags.
 * @returns Decomposed network URL fields.
 * @throws `Error` Error returned by `options.createError` (or `TypeError` by default) when invalid.
 *
 * @example
 * ```ts
 * import { parseNetworkURL } from "ttunlov:platform/url";
 *
 * const parts = parseNetworkURL("https://example.com/api?v=1", {
 *   allowedProtocols: ["http:", "https:"],
 *   secureProtocols: ["https:"],
 * });
 * console.log(parts.authority);
 * ```
 */
export function parseNetworkURL(
  input: string | URL,
  options: ParseNetworkURLOptions,
): ParsedNetworkURL {
  const createError = options.createError ?? ((message: string): Error => new TypeError(message));
  let parsed: URL;
  try {
    parsed = toURL(input);
  } catch {
    throw createError(`Invalid URL: ${String(input)}`);
  }

  if (!options.allowedProtocols.includes(parsed.protocol)) {
    throw createError(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  if (options.rejectHash === true && parsed.hash.length > 0) {
    throw createError("URL must not contain a fragment");
  }

  const isSecure = options.secureProtocols.includes(parsed.protocol);
  const defaultPort = isSecure ? 443 : 80;
  const port = parsed.port.length > 0 ? Math.trunc(Number(parsed.port)) : defaultPort;
  const hostname = parsed.hostname.replaceAll(IPV6_BRACKETS_PATTERN, "");
  if (options.requireHost === true && hostname.length === 0) {
    throw createError(`URL is missing a host: ${parsed.href}`);
  }
  const isIPv6 = hostname.includes(":");
  const bracketedHost = isIPv6 ? `[${hostname}]` : hostname;
  const authority = `${bracketedHost}:${port}`;
  const hostHeader = port === defaultPort ? bracketedHost : authority;
  const pathAndQuery = `${parsed.pathname || "/"}${parsed.search}`;

  return {
    authority,
    href: parsed.href,
    hostHeader,
    hostname,
    isSecure,
    pathAndQuery,
    port,
    protocol: parsed.protocol,
  };
}

/**
 * Converts an absolute platform file path into a `file:` `URL`.
 *
 * @param path Absolute file path to convert.
 * @returns Standard `URL` instance with the `"file:"` protocol.
 * @throws `PathError` When `path` is not an absolute path.
 *
 * @example
 * ```ts
 * import { APPLICATION_DIRECTORIES } from "ttunlov:platform/path";
 * import { toFileURL } from "ttunlov:platform/url";
 *
 * const url = toFileURL(APPLICATION_DIRECTORIES.data);
 * console.log(url.href);
 * ```
 */
export function toFileURL(path: string): URL {
  if (!isAbsolute(path)) {
    throw new PathError(`Cannot convert relative path to file URL: '${path}'`);
  }
  const isWindows = SEPARATOR === "\\";
  const normalizedPath = normalize(path);
  const posixPath = isWindows ? `/${normalizedPath.replaceAll("\\", "/")}` : normalizedPath;
  const encodedPath = posixPath
    .split("/")
    .map((segment, index) => {
      if (isWindows && index === 1 && WINDOWS_DRIVE_SEGMENT_PATTERN.test(segment)) {
        return segment;
      }
      return encodeURIComponent(segment);
    })
    .join("/");
  return new URL(`file://${encodedPath}`);
}

/**
 * Converts a `file:` `URL` or URL string into a platform file path.
 *
 * @param url `URL` object or `file:` URL string.
 * @returns Native platform file path string.
 * @throws `PathError` When `url` is invalid, not a `file:` URL, or contains a disallowed host.
 *
 * @example
 * ```ts
 * import { fromFileURL } from "ttunlov:platform/url";
 *
 * console.log(fromFileURL("file:///tmp/example.txt"));
 * ```
 */
export function fromFileURL(url: URL | string): string {
  let parsed: URL;
  try {
    parsed = toURL(url);
  } catch (error: unknown) {
    throw new PathError(`Invalid file URL: ${String(url)}`, { cause: error });
  }
  if (parsed.protocol !== "file:") {
    throw new PathError(`Expected a 'file:' URL, received '${parsed.protocol}'`);
  }
  if (parsed.hostname.length > 0 && parsed.hostname !== "localhost") {
    throw new PathError(`Non-local file URL host is not supported: '${parsed.hostname}'`);
  }
  let decodedPathname: string;
  try {
    decodedPathname = decodeURIComponent(parsed.pathname);
  } catch (error: unknown) {
    throw new PathError(`Invalid percent-encoding in file URL: '${parsed.href}'`, { cause: error });
  }
  const isWindows = SEPARATOR === "\\";
  if (isWindows) {
    const trimmed =
      decodedPathname.startsWith("/") && WINDOWS_LEADING_DRIVE_PATTERN.test(decodedPathname)
        ? decodedPathname.slice(1)
        : decodedPathname;
    return trimmed.replaceAll("/", "\\");
  }
  return decodedPathname;
}
