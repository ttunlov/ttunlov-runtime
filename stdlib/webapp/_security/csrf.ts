/**
 * Cross-Site Request Forgery protection middleware implementation for webapp routes.
 *
 * @module
 * @internal
 */

import type { HTTPMethod } from "ttunlov:net/_http/types";
import type { CSRFOptions } from "ttunlov:webapp/_security/types";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback } from "ttunlov:webapp/router";
import { ForbiddenError, HTTP_METHOD } from "ttunlov:net/_http/types";
import { isSameOrigin } from "ttunlov:platform/url";

const DEFAULT_SAFE_CSRF_METHODS: readonly HTTPMethod[] = [
  HTTP_METHOD.get,
  HTTP_METHOD.head,
  HTTP_METHOD.options,
  HTTP_METHOD.trace,
];

/**
 * Creates endpoint middleware defending state-changing requests against
 * Cross-Site Request Forgery (CSRF) using Fetch Metadata (`Sec-Fetch-Site`) and
 * `Origin` verification.
 *
 * Safe methods (`GET`, `HEAD`, `OPTIONS`, `TRACE`) pass through. State-changing
 * requests are verified against `Sec-Fetch-Site`, `Origin`, and `trustedOrigins`.
 *
 * @param options Optional CSRF configuration.
 * @returns Composable endpoint middleware.
 * @throws `ForbiddenError` When a state-changing request fails CSRF verification.
 *
 * @example
 * ```ts
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { createCSRFMiddleware } from "ttunlov:webapp/security";
 *
 * const router = defineRouter(
 *   useMiddleware(
 *     [createCSRFMiddleware({ trustedOrigins: ["https://checkout.example.test"] })],
 *     defineEndpoint("/submit", () => new Response("ok")),
 *   ),
 * );
 * ```
 */
export function createCSRFMiddleware(options: CSRFOptions = {}): Middleware<EndpointCallback> {
  const {
    requireOrigin = false,
    safeMethods = DEFAULT_SAFE_CSRF_METHODS,
    trustedOrigins = [],
  } = options;

  const safeMethodSet = new Set<string>(safeMethods);
  const trustedOriginSet = new Set<string>(trustedOrigins);

  return (callback) => {
    return (context) => {
      if (safeMethodSet.has(context.request.method)) {
        return callback(context);
      }

      const secFetchSite = context.request.headers.get("sec-fetch-site")?.toLowerCase() ?? null;
      const origin = context.request.headers.get("origin");

      if (secFetchSite !== null) {
        if (secFetchSite === "same-origin" || secFetchSite === "none") {
          return callback(context);
        }
        if (origin !== null && trustedOriginSet.has(origin)) {
          return callback(context);
        }
        throw new ForbiddenError("Cross-site request blocked by CSRF protection");
      }

      if (origin !== null) {
        if (isSameOrigin(origin, context.url) || trustedOriginSet.has(origin)) {
          return callback(context);
        }
        throw new ForbiddenError("Cross-origin request blocked by CSRF protection");
      }

      if (requireOrigin) {
        throw new ForbiddenError("Missing Origin header for state-changing request");
      }

      return callback(context);
    };
  };
}

/**
 * Endpoint middleware enforcing default CSRF protection (`Sec-Fetch-Site` +
 * `Origin` verification on state-changing HTTP methods).
 *
 * @example
 * ```ts
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { withCSRF } from "ttunlov:webapp/security";
 *
 * const router = defineRouter(
 *   useMiddleware([withCSRF], defineEndpoint("/update", () => new Response("updated"))),
 * );
 * ```
 */
export const withCSRF: Middleware<EndpointCallback> = createCSRFMiddleware();
