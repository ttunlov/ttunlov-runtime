/**
 * Security response header middleware implementation for webapp routes.
 *
 * @module
 * @internal
 */

import type {
  SecurityHeadersOptions,
  StrictTransportSecurityOptions,
} from "ttunlov:webapp/_security/types";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback } from "ttunlov:webapp/router";
import { isSecureURL } from "ttunlov:platform/url";
import { assertSafeHeaderValue } from "ttunlov:webapp/_internal/shared";
import {
  CROSS_ORIGIN_OPENER_POLICY,
  CROSS_ORIGIN_RESOURCE_POLICY,
  FRAME_OPTIONS,
  REFERRER_POLICY,
} from "ttunlov:webapp/_security/types";

const DEFAULT_HSTS_OPTIONS: StrictTransportSecurityOptions = {
  includeSubDomains: true,
  maxAgeSeconds: 31_536_000,
  preload: false,
};

function serializeHSTS(options: StrictTransportSecurityOptions): string {
  if (!Number.isFinite(options.maxAgeSeconds) || options.maxAgeSeconds < 0) {
    throw new RangeError("Strict-Transport-Security maxAgeSeconds must be a non-negative number");
  }
  const parts = [`max-age=${Math.trunc(options.maxAgeSeconds)}`];
  if (options.includeSubDomains === true) {
    parts.push("includeSubDomains");
  }
  if (options.preload === true) {
    parts.push("preload");
  }
  return parts.join("; ");
}

function serializePermissionsPolicy(policy: Readonly<Record<string, string>>): string {
  return Object.entries(policy)
    .map(([feature, allowList]) => {
      assertSafeHeaderValue("Permissions-Policy feature", feature);
      assertSafeHeaderValue("Permissions-Policy allowlist", allowList);
      return `${feature}=(${allowList})`;
    })
    .join(", ");
}

/**
 * Creates endpoint middleware applying modern OWASP security response headers
 * (preserving any header already explicitly set by the route handler).
 *
 * `Strict-Transport-Security` is emitted only on `https:` requests.
 *
 * @param options Security header overrides (pass `false` to disable any header).
 * @returns Composable endpoint middleware.
 * @throws `RangeError` When `strictTransportSecurity.maxAgeSeconds` is negative or non-finite.
 * @throws `TypeError` When a configured header name or value contains unsafe characters.
 *
 * @example
 * ```ts
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { createSecurityHeadersMiddleware, FRAME_OPTIONS } from "ttunlov:webapp/security";
 *
 * const router = defineRouter(
 *   useMiddleware(
 *     [createSecurityHeadersMiddleware({ frameOptions: FRAME_OPTIONS.sameOrigin })],
 *     defineEndpoint("/embed", () => new Response("ok")),
 *   ),
 * );
 * ```
 */
export function createSecurityHeadersMiddleware(
  options: SecurityHeadersOptions = {},
): Middleware<EndpointCallback> {
  const {
    contentTypeOptions = true,
    crossOriginEmbedderPolicy = false,
    crossOriginOpenerPolicy = CROSS_ORIGIN_OPENER_POLICY.sameOrigin,
    crossOriginResourcePolicy = CROSS_ORIGIN_RESOURCE_POLICY.sameOrigin,
    frameOptions = FRAME_OPTIONS.deny,
    permissionsPolicy = false,
    referrerPolicy = REFERRER_POLICY.strictOriginWhenCrossOrigin,
    strictTransportSecurity = DEFAULT_HSTS_OPTIONS,
  } = options;

  const serializedPermissionsPolicy =
    permissionsPolicy === false ? "" : serializePermissionsPolicy(permissionsPolicy);

  const candidates: readonly (readonly [string, string | false])[] = [
    ["x-content-type-options", contentTypeOptions ? "nosniff" : false],
    ["x-frame-options", frameOptions],
    ["referrer-policy", referrerPolicy],
    ["cross-origin-opener-policy", crossOriginOpenerPolicy],
    ["cross-origin-resource-policy", crossOriginResourcePolicy],
    ["cross-origin-embedder-policy", crossOriginEmbedderPolicy],
    [
      "permissions-policy",
      serializedPermissionsPolicy.length > 0 ? serializedPermissionsPolicy : false,
    ],
  ];
  const staticHeaders = candidates.filter(
    (entry): entry is readonly [string, string] => entry[1] !== false,
  );

  const serializedHSTS =
    strictTransportSecurity === false ? undefined : serializeHSTS(strictTransportSecurity);

  return (callback) => {
    return async (context) => {
      const outcome = await callback(context);
      if (!(outcome instanceof Response)) {
        return outcome;
      }

      for (const [name, value] of staticHeaders) {
        if (!outcome.headers.has(name)) {
          outcome.headers.set(name, value);
        }
      }

      if (
        serializedHSTS !== undefined &&
        isSecureURL(context.url) &&
        !outcome.headers.has("strict-transport-security")
      ) {
        outcome.headers.set("strict-transport-security", serializedHSTS);
      }

      return outcome;
    };
  };
}

/**
 * Endpoint middleware applying default OWASP security headers
 * (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
 * `Referrer-Policy: strict-origin-when-cross-origin`,
 * `Cross-Origin-Opener-Policy: same-origin`,
 * `Cross-Origin-Resource-Policy: same-origin`, and `Strict-Transport-Security`
 * on `https:` requests).
 *
 * @example
 * ```ts
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { withSecurityHeaders } from "ttunlov:webapp/security";
 *
 * const router = defineRouter(
 *   useMiddleware([withSecurityHeaders], defineEndpoint("/health", () => new Response("ok"))),
 * );
 * ```
 */
export const withSecurityHeaders: Middleware<EndpointCallback> = createSecurityHeadersMiddleware();
