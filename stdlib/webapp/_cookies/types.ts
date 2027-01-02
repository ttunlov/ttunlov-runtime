/**
 * Shared cookie types, constants, and validation helpers for `ttunlov:webapp/cookies`.
 *
 * @module ttunlov:webapp/_cookies/types
 * @internal
 */

/**
 * Standard `SameSite` attribute values for `Set-Cookie` headers.
 *
 * @example
 * ```ts
 * import { COOKIE_SAME_SITE, serializeCookie } from "ttunlov:webapp/cookies";
 *
 * const header = serializeCookie("session", "abc", {
 *   httpOnly: true,
 *   sameSite: COOKIE_SAME_SITE.lax,
 * });
 * ```
 */
export const COOKIE_SAME_SITE: {
  readonly lax: "Lax";
  readonly none: "None";
  readonly strict: "Strict";
} = {
  lax: "Lax",
  none: "None",
  strict: "Strict",
} as const;

/**
 * Union of valid `SameSite` attribute values derived from `COOKIE_SAME_SITE`.
 *
 * @example
 * ```ts
 * import { COOKIE_SAME_SITE, type CookieSameSite } from "ttunlov:webapp/cookies";
 *
 * const policy: CookieSameSite = COOKIE_SAME_SITE.strict;
 * ```
 */
export type CookieSameSite = (typeof COOKIE_SAME_SITE)[keyof typeof COOKIE_SAME_SITE];

/**
 * Secret key material accepted by `defineSignedCookie()`.
 *
 * @example
 * ```ts
 * import type { CookieSecret } from "ttunlov:webapp/cookies";
 *
 * const secret: CookieSecret = "rotate-me-in-production";
 * ```
 */
export type CookieSecret = string | Readonly<Uint8Array>;

/**
 * Attributes serialized into a `Set-Cookie` response header.
 *
 * @example
 * ```ts
 * import { COOKIE_SAME_SITE, type CookieOptions } from "ttunlov:webapp/cookies";
 *
 * const options: CookieOptions = {
 *   httpOnly: true,
 *   maxAgeSeconds: 60 * 60 * 24 * 7,
 *   path: "/",
 *   sameSite: COOKIE_SAME_SITE.lax,
 *   secure: true,
 * };
 * ```
 */
export interface CookieOptions {
  /** Domain scope for the cookie (`Domain=...`). */
  readonly domain?: string;
  /** Absolute expiration timestamp (`Expires=...`). */
  readonly expires?: Date | Readonly<Temporal.Instant>;
  /** Marks the cookie inaccessible to `document.cookie` (`HttpOnly`). */
  readonly httpOnly?: boolean;
  /** Relative lifetime in seconds (`Max-Age=...`). */
  readonly maxAgeSeconds?: number;
  /** Enables CHIPS partitioned storage (`Partitioned`). */
  readonly partitioned?: boolean;
  /** Path scope for the cookie (`Path=...`). */
  readonly path?: string;
  /** Cross-site delivery policy (`SameSite=...`). */
  readonly sameSite?: CookieSameSite;
  /** Restricts transmission to HTTPS requests (`Secure`). */
  readonly secure?: boolean;
}

/**
 * Subset of `CookieOptions` matching a cookie's scope when deleting it.
 *
 * @example
 * ```ts
 * import type { DeleteCookieOptions } from "ttunlov:webapp/cookies";
 *
 * const options: DeleteCookieOptions = { path: "/admin" };
 * ```
 */
export type DeleteCookieOptions = Pick<
  CookieOptions,
  "domain" | "partitioned" | "path" | "sameSite" | "secure"
>;

/**
 * Configuration options for `defineSignedCookie()`.
 *
 * Provide a single secret or an ordered non-empty array for zero-downtime key
 * rotation: `set()` always signs with the first secret, while `get()` verifies
 * against every secret in order.
 *
 * @example
 * ```ts
 * import { COOKIE_SAME_SITE, type SignedCookieOptions } from "ttunlov:webapp/cookies";
 *
 * const options: SignedCookieOptions = {
 *   httpOnly: true,
 *   path: "/",
 *   sameSite: COOKIE_SAME_SITE.lax,
 *   secrets: ["new-signing-key", "previous-signing-key"],
 * };
 * ```
 */
export interface SignedCookieOptions extends CookieOptions {
  /** Single HMAC-SHA256 secret or ordered rotation list (newest first). */
  readonly secrets: CookieSecret | readonly CookieSecret[];
}

/**
 * Per-request mutable cookie jar bound by `withCookies` /
 * `createCookiesMiddleware()` and retrieved via `getCookies()`.
 *
 * @example
 * ```ts
 * import { getCookies } from "ttunlov:webapp/cookies";
 *
 * function readTheme(): string {
 *   return getCookies().get("theme") ?? "system";
 * }
 * ```
 */
export interface CookieJar {
  /**
   * Queues a `Set-Cookie` deletion header and removes `name` from the active jar.
   *
   * @param name Cookie name to delete.
   * @param options Optional scope attributes matching the original cookie.
   */
  readonly delete: (name: string, options?: DeleteCookieOptions) => void;
  /**
   * Returns the current value for `name`, or `undefined` if absent.
   *
   * @param name Cookie name to look up.
   * @returns Cookie value, or `undefined` when not present.
   */
  readonly get: (name: string) => string | undefined;
  /**
   * Returns a read-only snapshot of all cookies currently in the jar.
   *
   * @returns Read-only map of cookie names to values.
   */
  readonly getAll: () => Readonly<ReadonlyMap<string, string>>;
  /**
   * Returns `true` when `name` is currently present in the jar.
   *
   * @param name Cookie name to check.
   * @returns Whether `name` exists in the jar.
   */
  readonly has: (name: string) => boolean;
  /**
   * Sets `name` to `value` and queues the corresponding `Set-Cookie` header.
   *
   * @param name Cookie name to set.
   * @param value Cookie value to store.
   * @param options Optional cookie attributes.
   */
  readonly set: (name: string, value: string, options?: CookieOptions) => void;
  /**
   * Returns all queued `Set-Cookie` header strings in insertion order.
   *
   * @returns Read-only list of serialized `Set-Cookie` headers.
   */
  readonly toSetCookieHeaders: () => readonly string[];
}

/**
 * Declarative handle for an unsigned cookie backed by the active `CookieJar`.
 *
 * @example
 * ```ts
 * import { defineCookie } from "ttunlov:webapp/cookies";
 *
 * const themeCookie = defineCookie("theme", { httpOnly: false, path: "/" });
 * ```
 */
export interface CookieHandle {
  /** Cookie name. */
  readonly name: string;
  /** Default options applied to `set()` and scope-matched on `delete()`. */
  readonly options: CookieOptions;
  /** Deletes this cookie using its configured `path`/`domain` scope. */
  readonly delete: () => void;
  /**
   * Reads this cookie from the active `CookieJar`.
   *
   * @returns Cookie value, or `undefined` when absent.
   */
  readonly get: () => string | undefined;
  /**
   * Returns `true` if this cookie exists in the active `CookieJar`.
   *
   * @returns Whether this cookie is present.
   */
  readonly has: () => boolean;
  /**
   * Writes `value` into the active `CookieJar` with optional per-call overrides.
   *
   * @param value Cookie value to store.
   * @param overrides Optional cookie attribute overrides.
   */
  readonly set: (value: string, overrides?: CookieOptions) => void;
}

/**
 * Declarative handle for an HMAC-SHA256 signed cookie backed by the active
 * `CookieJar`.
 *
 * @example
 * ```ts
 * import { defineSignedCookie } from "ttunlov:webapp/cookies";
 *
 * const sessionCookie = defineSignedCookie("session", {
 *   path: "/",
 *   secrets: "super-secret-key",
 * });
 * ```
 */
export interface SignedCookieHandle {
  /** Cookie name. */
  readonly name: string;
  /** Default cookie attributes (excluding `secrets`). */
  readonly options: CookieOptions;
  /** Deletes this cookie using its configured `path`/`domain` scope. */
  readonly delete: () => void;
  /**
   * Reads and verifies this signed cookie.
   *
   * @returns Verified cookie value, or `undefined` if missing or tampered.
   */
  readonly get: () => Promise<string | undefined>;
  /**
   * Returns `true` when a valid, verified value exists in the active `CookieJar`.
   *
   * @returns Whether a verified value is present.
   */
  readonly has: () => Promise<boolean>;
  /**
   * Signs `value` with the primary secret and writes it to the active `CookieJar`.
   *
   * @param value Cookie value to sign and store.
   * @param overrides Optional cookie attribute overrides.
   */
  readonly set: (value: string, overrides?: CookieOptions) => Promise<void>;
}

const COOKIE_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

/**
 * Validates that `name` is a legal HTTP cookie token.
 *
 * @param name Candidate cookie name.
 * @throws `TypeError` If `name` contains illegal characters.
 */
export function assertValidCookieName(name: string): void {
  if (!COOKIE_NAME_PATTERN.test(name)) {
    throw new TypeError(`Invalid cookie name: "${name}"`);
  }
}

/**
 * Extracts only the scope-matching attributes needed when deleting a cookie.
 *
 * @param options Source cookie options.
 * @returns Scope subset for `serializeDeleteCookie()` or `CookieJar.delete()`.
 */
export function extractDeleteScope(options: CookieOptions): DeleteCookieOptions {
  return {
    ...(options.domain === undefined ? {} : { domain: options.domain }),
    ...(options.partitioned === undefined ? {} : { partitioned: options.partitioned }),
    ...(options.path === undefined ? {} : { path: options.path }),
    ...(options.sameSite === undefined ? {} : { sameSite: options.sameSite }),
    ...(options.secure === undefined ? {} : { secure: options.secure }),
  };
}
