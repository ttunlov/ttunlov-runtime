/**
 * HTTP `Cookie` parsing and `Set-Cookie` serialization helpers for `ttunlov:webapp/cookies`.
 *
 * @module ttunlov:webapp/_cookies/codec
 * @internal
 */
import type { CookieOptions, DeleteCookieOptions } from "ttunlov:webapp/_cookies/types";
import { assertValidCookieName } from "ttunlov:webapp/_cookies/types";
import { assertSafeHeaderValue } from "ttunlov:webapp/_internal/shared";

const UNIX_EPOCH_UTC = "Thu, 01 Jan 1970 00:00:00 GMT";

function decodeCookieValue(rawValue: string): string {
  const unquoted =
    rawValue.length >= 2 && rawValue.startsWith('"') && rawValue.endsWith('"')
      ? rawValue.slice(1, -1)
      : rawValue;
  try {
    return decodeURIComponent(unquoted);
  } catch {
    return unquoted;
  }
}

function formatExpiresTimestamp(expires: Date | Readonly<Temporal.Instant>): string {
  const date = expires instanceof Date ? expires : new Date(expires.epochMilliseconds);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("Invalid cookie expires timestamp");
  }
  return date.toUTCString();
}

function buildCookieScopeAttributes(options: CookieOptions): readonly string[] {
  const segments: string[] = [];
  if (options.domain !== undefined) {
    assertSafeHeaderValue("cookie domain attribute", options.domain);
    segments.push(`Domain=${options.domain}`);
  }

  if (options.path !== undefined) {
    assertSafeHeaderValue("cookie path attribute", options.path);
    segments.push(`Path=${options.path}`);
  }

  if (options.expires !== undefined) {
    segments.push(`Expires=${formatExpiresTimestamp(options.expires)}`);
  }

  if (options.httpOnly === true) {
    segments.push("HttpOnly");
  }

  if (options.secure === true) {
    segments.push("Secure");
  }

  if (options.sameSite !== undefined) {
    segments.push(`SameSite=${options.sameSite}`);
  }

  if (options.partitioned === true) {
    segments.push("Partitioned");
  }
  return segments;
}

/**
 * Parses an HTTP `Cookie` request header into an immutable `ReadonlyMap`.
 *
 * Preserves the first occurrence of duplicate cookie names, strips optional
 * surrounding double quotes, and decodes percent-encoded values gracefully.
 *
 * @param cookieHeader Raw `Cookie` header string, or `null` when absent.
 * @returns Read-only map of cookie names to decoded values.
 *
 * @example
 * ```ts
 * import { parseCookies } from "ttunlov:webapp/cookies";
 *
 * const cookies = parseCookies("session=abc123; theme=dark");
 * const theme = cookies.get("theme");
 * ```
 */
export function parseCookies(cookieHeader: string | null): ReadonlyMap<string, string> {
  const cookies = new Map<string, string>();
  if (cookieHeader === null || cookieHeader.length === 0) {
    return cookies;
  }

  for (const pair of cookieHeader.split(";")) {
    const separatorIndex = pair.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const name = pair.slice(0, separatorIndex).trim();
    if (name.length === 0 || cookies.has(name)) {
      continue;
    }

    const rawValue = pair.slice(separatorIndex + 1).trim();
    cookies.set(name, decodeCookieValue(rawValue));
  }

  return cookies;
}

/**
 * Serializes a cookie name, value, and optional attributes into a
 * `Set-Cookie` header value.
 *
 * @param name Cookie token name.
 * @param value Cookie value (percent-encoded for header safety).
 * @param options Optional `Set-Cookie` attributes.
 * @returns Formatted `Set-Cookie` header string.
 * @throws `RangeError` If `maxAgeSeconds` or `expires` is invalid.
 * @throws `TypeError` If `name`, `domain`, or `path` contains illegal characters.
 *
 * @example
 * ```ts
 * import { COOKIE_SAME_SITE, serializeCookie } from "ttunlov:webapp/cookies";
 *
 * const header = serializeCookie("session", "tok_123", {
 *   httpOnly: true,
 *   path: "/",
 *   sameSite: COOKIE_SAME_SITE.lax,
 *   secure: true,
 * });
 * ```
 */
export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  assertValidCookieName(name);

  const segments: readonly string[] = [
    `${name}=${encodeURIComponent(value)}`,
    ...(options.maxAgeSeconds === undefined
      ? []
      : (() => {
          if (!Number.isFinite(options.maxAgeSeconds)) {
            throw new RangeError("Cookie maxAgeSeconds must be a finite number");
          }
          return [`Max-Age=${Math.trunc(options.maxAgeSeconds)}`];
        })()),
    ...buildCookieScopeAttributes(options),
  ];

  return segments.join("; ");
}

/**
 * Serializes a `Set-Cookie` header that immediately expires `name` (`Max-Age=0`
 * and `Expires=Thu, 01 Jan 1970 00:00:00 GMT`).
 *
 * @param name Cookie name to expire.
 * @param options Scope attributes (`path`, `domain`, etc.) matching the original cookie.
 * @returns Formatted deletion `Set-Cookie` header string.
 * @throws `RangeError` When a numeric scope attribute is out of range.
 * @throws `TypeError` When `name` or a scope attribute contains invalid characters.
 *
 * @example
 * ```ts
 * import { serializeDeleteCookie } from "ttunlov:webapp/cookies";
 *
 * const header = serializeDeleteCookie("session", { path: "/" });
 * ```
 */
export function serializeDeleteCookie(name: string, options: DeleteCookieOptions = {}): string {
  assertValidCookieName(name);

  const segments: readonly string[] = [
    `${name}=`,
    "Max-Age=0",
    `Expires=${UNIX_EPOCH_UTC}`,
    ...buildCookieScopeAttributes(options),
  ];

  return segments.join("; ");
}
