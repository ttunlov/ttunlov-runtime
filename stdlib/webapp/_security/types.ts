/**
 * Shared types, constants, and sentinel tokens for webapp security middlewares.
 *
 * @module ttunlov:webapp/_security/types
 * @internal
 */

import type { HTTPMethod } from "ttunlov:net/_http/types";
import type { RequestContext } from "ttunlov:webapp/request";

/**
 * Valid `X-Frame-Options` header values.
 *
 * @example
 * ```ts
 * import { createSecurityHeadersMiddleware, FRAME_OPTIONS } from "ttunlov:webapp/security";
 *
 * const withHeaders = createSecurityHeadersMiddleware({ frameOptions: FRAME_OPTIONS.sameOrigin });
 * ```
 */
export const FRAME_OPTIONS = {
  deny: "DENY",
  sameOrigin: "SAMEORIGIN",
} as const;

/**
 * Union of valid `X-Frame-Options` values derived from `FRAME_OPTIONS`.
 *
 * @example
 * ```ts
 * import { FRAME_OPTIONS, type FrameOptions } from "ttunlov:webapp/security";
 *
 * const option: FrameOptions = FRAME_OPTIONS.deny;
 * ```
 */
export type FrameOptions = (typeof FRAME_OPTIONS)[keyof typeof FRAME_OPTIONS];

/**
 * Standard `Referrer-Policy` header values.
 *
 * @example
 * ```ts
 * import { createSecurityHeadersMiddleware, REFERRER_POLICY } from "ttunlov:webapp/security";
 *
 * const withHeaders = createSecurityHeadersMiddleware({
 *   referrerPolicy: REFERRER_POLICY.noReferrer,
 * });
 * ```
 */
export const REFERRER_POLICY = {
  noReferrer: "no-referrer",
  noReferrerWhenDowngrade: "no-referrer-when-downgrade",
  origin: "origin",
  originWhenCrossOrigin: "origin-when-cross-origin",
  sameOrigin: "same-origin",
  strictOrigin: "strict-origin",
  strictOriginWhenCrossOrigin: "strict-origin-when-cross-origin",
  unsafeURL: "unsafe-url",
} as const;

/**
 * Union of standard `Referrer-Policy` values derived from `REFERRER_POLICY`.
 *
 * @example
 * ```ts
 * import { REFERRER_POLICY, type ReferrerPolicy } from "ttunlov:webapp/security";
 *
 * const policy: ReferrerPolicy = REFERRER_POLICY.strictOriginWhenCrossOrigin;
 * ```
 */
export type ReferrerPolicy = (typeof REFERRER_POLICY)[keyof typeof REFERRER_POLICY];

/**
 * Standard `Cross-Origin-Opener-Policy` header values.
 *
 * @example
 * ```ts
 * import { CROSS_ORIGIN_OPENER_POLICY } from "ttunlov:webapp/security";
 *
 * const policy = CROSS_ORIGIN_OPENER_POLICY.sameOrigin;
 * ```
 */
export const CROSS_ORIGIN_OPENER_POLICY = {
  sameOrigin: "same-origin",
  sameOriginAllowPopups: "same-origin-allow-popups",
  unsafeNone: "unsafe-none",
} as const;

/**
 * Union of `Cross-Origin-Opener-Policy` values.
 *
 * @example
 * ```ts
 * import { CROSS_ORIGIN_OPENER_POLICY, type CrossOriginOpenerPolicy } from "ttunlov:webapp/security";
 *
 * const policy: CrossOriginOpenerPolicy = CROSS_ORIGIN_OPENER_POLICY.sameOrigin;
 * ```
 */
export type CrossOriginOpenerPolicy =
  (typeof CROSS_ORIGIN_OPENER_POLICY)[keyof typeof CROSS_ORIGIN_OPENER_POLICY];

/**
 * Standard `Cross-Origin-Resource-Policy` header values.
 *
 * @example
 * ```ts
 * import { CROSS_ORIGIN_RESOURCE_POLICY } from "ttunlov:webapp/security";
 *
 * const policy = CROSS_ORIGIN_RESOURCE_POLICY.sameOrigin;
 * ```
 */
export const CROSS_ORIGIN_RESOURCE_POLICY = {
  crossOrigin: "cross-origin",
  sameOrigin: "same-origin",
  sameSite: "same-site",
} as const;

/**
 * Union of `Cross-Origin-Resource-Policy` values.
 *
 * @example
 * ```ts
 * import {
 *   CROSS_ORIGIN_RESOURCE_POLICY,
 *   type CrossOriginResourcePolicy,
 * } from "ttunlov:webapp/security";
 *
 * const policy: CrossOriginResourcePolicy = CROSS_ORIGIN_RESOURCE_POLICY.sameOrigin;
 * ```
 */
export type CrossOriginResourcePolicy =
  (typeof CROSS_ORIGIN_RESOURCE_POLICY)[keyof typeof CROSS_ORIGIN_RESOURCE_POLICY];

/**
 * Standard `Cross-Origin-Embedder-Policy` header values.
 *
 * @example
 * ```ts
 * import { CROSS_ORIGIN_EMBEDDER_POLICY } from "ttunlov:webapp/security";
 *
 * const policy = CROSS_ORIGIN_EMBEDDER_POLICY.requireCorp;
 * ```
 */
export const CROSS_ORIGIN_EMBEDDER_POLICY = {
  credentialless: "credentialless",
  requireCorp: "require-corp",
  unsafeNone: "unsafe-none",
} as const;

/**
 * Union of `Cross-Origin-Embedder-Policy` values.
 *
 * @example
 * ```ts
 * import {
 *   CROSS_ORIGIN_EMBEDDER_POLICY,
 *   type CrossOriginEmbedderPolicy,
 * } from "ttunlov:webapp/security";
 *
 * const policy: CrossOriginEmbedderPolicy = CROSS_ORIGIN_EMBEDDER_POLICY.credentialless;
 * ```
 */
export type CrossOriginEmbedderPolicy =
  (typeof CROSS_ORIGIN_EMBEDDER_POLICY)[keyof typeof CROSS_ORIGIN_EMBEDDER_POLICY];

/**
 * Sentinel token placed inside `CSPDirectives` source lists (for example
 * `scriptSrc: ["'self'", CSP_NONCE]`) to request a fresh 128-bit per-request
 * cryptographic nonce accessible via `getCSPNonce()`.
 *
 * @example
 * ```ts
 * import { createCSPMiddleware, CSP_NONCE } from "ttunlov:webapp/security";
 *
 * const withCSP = createCSPMiddleware({
 *   directives: {
 *     defaultSrc: ["'self'"],
 *     scriptSrc: ["'self'", CSP_NONCE],
 *   },
 * });
 * ```
 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Symbol.for() produces a cross-bundle singleton typed as a unique symbol
export const CSP_NONCE: unique symbol = Symbol.for(
  "ttunlov.webapp.cspNonce",
) as unknown as typeof CSP_NONCE;

/**
 * Single source expression inside a `CSPDirectives` list.
 *
 * @example
 * ```ts
 * import { CSP_NONCE, type CSPSource } from "ttunlov:webapp/security";
 *
 * const sources: readonly CSPSource[] = ["'self'", CSP_NONCE];
 * ```
 */
export type CSPSource = string | typeof CSP_NONCE;

/**
 * Predicate callback deciding whether a cross-origin request `origin` is
 * allowed by `createCORSMiddleware()`.
 *
 * @example
 * ```ts
 * import type { CORSOriginPredicate } from "ttunlov:webapp/security";
 *
 * const allowSubdomains: CORSOriginPredicate = (origin) => origin.endsWith(".example.test");
 * ```
 */
export type CORSOriginPredicate = (
  origin: string,
  context: RequestContext,
) => Promise<boolean> | boolean;

/**
 * Configuration options for `createCORSMiddleware()`.
 *
 * `origin` is intentionally required so APIs are never accidentally opened to
 * `"*"`. Combining `origin: "*"` with `allowCredentials: true` is rejected.
 *
 * @example
 * ```ts
 * import { HTTP_METHOD } from "ttunlov:net/http";
 * import type { CORSOptions } from "ttunlov:webapp/security";
 *
 * const options: CORSOptions = {
 *   allowCredentials: true,
 *   allowedMethods: [HTTP_METHOD.get, HTTP_METHOD.post],
 *   origin: ["https://app.example.test"],
 * };
 * ```
 */
export interface CORSOptions {
  /** Sets `Access-Control-Allow-Credentials: true` (forbidden with `origin: "*"`). */
  readonly allowCredentials?: boolean;
  /**
   * Explicit `Access-Control-Allow-Headers` list.
   *
   * @default reflects preflight request headers
   */
  readonly allowedHeaders?: readonly string[];
  /**
   * Explicit `Access-Control-Allow-Methods` list.
   *
   * @default `["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE"]`
   */
  readonly allowedMethods?: readonly HTTPMethod[];
  /** Headers exposed to browser scripts via `Access-Control-Expose-Headers`. */
  readonly exposedHeaders?: readonly string[];
  /** Preflight cache duration in seconds (`Access-Control-Max-Age`). */
  readonly maxAgeSeconds?: number;
  /** Allowed origin (`"*"`, exact origin string, allow-list, or predicate). */
  readonly origin: string | readonly string[] | CORSOriginPredicate;
}

/**
 * Configuration options for `createCSRFMiddleware()`.
 *
 * @example
 * ```ts
 * import type { CSRFOptions } from "ttunlov:webapp/security";
 *
 * const options: CSRFOptions = {
 *   trustedOrigins: ["https://checkout.example.test"],
 * };
 * ```
 */
export interface CSRFOptions {
  /** When `true`, rejects state-changing requests missing both `Sec-Fetch-Site` and `Origin`. */
  readonly requireOrigin?: boolean;
  /**
   * HTTP methods exempt from CSRF verification.
   *
   * @default `["GET", "HEAD", "OPTIONS", "TRACE"]`
   */
  readonly safeMethods?: readonly HTTPMethod[];
  /** Additional cross-origin origins explicitly permitted to submit state-changing requests. */
  readonly trustedOrigins?: readonly string[];
}

/**
 * Structured Content Security Policy directives accepted by `serializeCSP()`
 * and `createCSPMiddleware()`.
 *
 * @example
 * ```ts
 * import { CSP_NONCE, type CSPDirectives } from "ttunlov:webapp/security";
 *
 * const directives: CSPDirectives = {
 *   baseURI: ["'self'"],
 *   defaultSrc: ["'self'"],
 *   frameAncestors: ["'none'"],
 *   objectSrc: ["'none'"],
 *   scriptSrc: ["'self'", CSP_NONCE],
 *   styleSrc: ["'self'", CSP_NONCE],
 * };
 * ```
 */
export interface CSPDirectives {
  readonly baseURI?: readonly CSPSource[];
  readonly connectSrc?: readonly CSPSource[];
  readonly defaultSrc?: readonly CSPSource[];
  readonly fontSrc?: readonly CSPSource[];
  readonly formAction?: readonly CSPSource[];
  readonly frameAncestors?: readonly CSPSource[];
  readonly frameSrc?: readonly CSPSource[];
  readonly imgSrc?: readonly CSPSource[];
  readonly mediaSrc?: readonly CSPSource[];
  readonly objectSrc?: readonly CSPSource[];
  readonly scriptSrc?: readonly CSPSource[];
  readonly styleSrc?: readonly CSPSource[];
  readonly upgradeInsecureRequests?: boolean;
  readonly workerSrc?: readonly CSPSource[];
}

/**
 * Configuration options for `createCSPMiddleware()`.
 *
 * @example
 * ```ts
 * import type { CSPOptions } from "ttunlov:webapp/security";
 *
 * const options: CSPOptions = {
 *   directives: { defaultSrc: ["'self'"] },
 *   reportOnly: true,
 * };
 * ```
 */
export interface CSPOptions {
  /** CSP directives to serialize into the policy header. */
  readonly directives: CSPDirectives;
  /** Emits `Content-Security-Policy-Report-Only` instead of enforcing when `true`. */
  readonly reportOnly?: boolean;
}

/**
 * Configuration options for `Strict-Transport-Security` (HSTS).
 *
 * @example
 * ```ts
 * import type { StrictTransportSecurityOptions } from "ttunlov:webapp/security";
 *
 * const hsts: StrictTransportSecurityOptions = {
 *   includeSubDomains: true,
 *   maxAgeSeconds: 31_536_000,
 * };
 * ```
 */
export interface StrictTransportSecurityOptions {
  /** Appends `; includeSubDomains` when `true`. */
  readonly includeSubDomains?: boolean;
  /** HSTS cache lifetime in seconds (`max-age=...`). */
  readonly maxAgeSeconds: number;
  /** Appends `; preload` when `true` (opt-in only, browser preload lists are irreversible). */
  readonly preload?: boolean;
}

/**
 * Configuration options for `createSecurityHeadersMiddleware()`.
 *
 * Any header can be disabled by passing `false`.
 *
 * @example
 * ```ts
 * import { FRAME_OPTIONS, type SecurityHeadersOptions } from "ttunlov:webapp/security";
 *
 * const options: SecurityHeadersOptions = {
 *   frameOptions: FRAME_OPTIONS.sameOrigin,
 * };
 * ```
 */
export interface SecurityHeadersOptions {
  /**
   * Emits `X-Content-Type-Options: nosniff` when `true`.
   *
   * @default `true`
   */
  readonly contentTypeOptions?: boolean;
  /**
   * Emits `Cross-Origin-Embedder-Policy`.
   *
   * @default `false`
   */
  readonly crossOriginEmbedderPolicy?: CrossOriginEmbedderPolicy | false;
  /**
   * Emits `Cross-Origin-Opener-Policy`.
   *
   * @default `"same-origin"`
   */
  readonly crossOriginOpenerPolicy?: CrossOriginOpenerPolicy | false;
  /**
   * Emits `Cross-Origin-Resource-Policy`.
   *
   * @default `"same-origin"`
   */
  readonly crossOriginResourcePolicy?: CrossOriginResourcePolicy | false;
  /**
   * Emits `X-Frame-Options`.
   *
   * @default `"DENY"`
   */
  readonly frameOptions?: FrameOptions | false;
  /**
   * Emits `Permissions-Policy` directive map.
   *
   * @default `false`
   */
  readonly permissionsPolicy?: Readonly<Record<string, string>> | false;
  /**
   * Emits `Referrer-Policy`.
   *
   * @default `"strict-origin-when-cross-origin"`
   */
  readonly referrerPolicy?: ReferrerPolicy | false;
  /**
   * Emits `Strict-Transport-Security` on `https:` requests.
   *
   * @default 1 year with `includeSubDomains`
   */
  readonly strictTransportSecurity?: StrictTransportSecurityOptions | false;
}
