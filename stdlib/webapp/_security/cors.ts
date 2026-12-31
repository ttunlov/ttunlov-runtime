/**
 * Cross-Origin Resource Sharing middleware implementation for webapp routes.
 *
 * @module
 * @internal
 */

import type { HTTPMethod } from "ttunlov:net/_http/types";
import type { CORSOptions, CORSOriginPredicate } from "ttunlov:webapp/_security/types";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { RequestContext } from "ttunlov:webapp/request";
import type { EndpointCallback } from "ttunlov:webapp/router";
import { HTTP_METHOD } from "ttunlov:net/_http/types";
import { appendVary } from "ttunlov:webapp/_internal/shared";

const DEFAULT_CORS_METHODS: readonly HTTPMethod[] = [
  HTTP_METHOD.get,
  HTTP_METHOD.head,
  HTTP_METHOD.put,
  HTTP_METHOD.patch,
  HTTP_METHOD.post,
  HTTP_METHOD.delete,
];

/**
 * Creates endpoint middleware enforcing Cross-Origin Resource Sharing (CORS)
 * headers and handling `OPTIONS` preflight requests.
 *
 * @param options CORS configuration (`origin` is required).
 * @returns Composable endpoint middleware.
 * @throws `RangeError` If `maxAgeSeconds` is negative or non-finite.
 * @throws `TypeError` If `origin: "*"` is combined with `allowCredentials: true`.
 *
 * @example
 * ```ts
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { createCORSMiddleware } from "ttunlov:webapp/security";
 *
 * const router = defineRouter(
 *   useMiddleware(
 *     [createCORSMiddleware({ origin: ["https://app.example.test"] })],
 *     defineEndpoint("/api/ping", () => Response.json({ ok: true })),
 *   ),
 * );
 * ```
 */
export function createCORSMiddleware(options: CORSOptions): Middleware<EndpointCallback> {
  const {
    allowCredentials = false,
    allowedHeaders,
    allowedMethods = DEFAULT_CORS_METHODS,
    exposedHeaders,
    maxAgeSeconds,
    origin,
  } = options;

  if (origin === "*" && allowCredentials) {
    throw new TypeError("CORS origin '*' cannot be combined with allowCredentials: true");
  }

  if (maxAgeSeconds !== undefined && (!Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0)) {
    throw new RangeError("CORS maxAgeSeconds must be a non-negative finite number");
  }

  const isWildcard = origin === "*";
  const allowedOriginSet = Array.isArray(origin) ? new Set<string>(origin) : undefined;
  const serializedMethods = allowedMethods.join(", ");
  const serializedAllowedHeaders = allowedHeaders?.join(", ");
  const serializedExposedHeaders = exposedHeaders?.join(", ");
  const serializedMaxAge =
    maxAgeSeconds === undefined ? undefined : Math.trunc(maxAgeSeconds).toString();

  async function resolveAllowedOrigin(
    requestOrigin: string,
    context: RequestContext,
  ): Promise<string | null> {
    if (isWildcard) {
      return "*";
    }
    if (typeof origin === "string") {
      return requestOrigin === origin ? requestOrigin : null;
    }
    if (allowedOriginSet !== undefined) {
      return allowedOriginSet.has(requestOrigin) ? requestOrigin : null;
    }
    const isPermitted = await (origin as CORSOriginPredicate)(requestOrigin, context);
    return isPermitted ? requestOrigin : null;
  }

  function applyAllowedOriginHeaders(headers: Headers, allowedOrigin: string): void {
    headers.set("access-control-allow-origin", allowedOrigin);
    if (allowCredentials) {
      headers.set("access-control-allow-credentials", "true");
    }
  }

  return (callback) => {
    return async (context) => {
      const requestOrigin = context.request.headers.get("origin");
      const requestMethod = context.request.headers.get("access-control-request-method");
      const isPreflight =
        context.request.method === HTTP_METHOD.options &&
        requestOrigin !== null &&
        requestMethod !== null;

      if (isPreflight) {
        const headers = new Headers();
        if (!isWildcard) {
          appendVary(headers, "Origin");
          appendVary(headers, "Access-Control-Request-Method");
          appendVary(headers, "Access-Control-Request-Headers");
        }

        const allowedOrigin = await resolveAllowedOrigin(requestOrigin, context);
        if (allowedOrigin !== null) {
          applyAllowedOriginHeaders(headers, allowedOrigin);
          headers.set("access-control-allow-methods", serializedMethods);

          const allowHeadersValue =
            serializedAllowedHeaders ??
            context.request.headers.get("access-control-request-headers");
          if (allowHeadersValue !== null && allowHeadersValue.length > 0) {
            headers.set("access-control-allow-headers", allowHeadersValue);
          }

          if (serializedMaxAge !== undefined) {
            headers.set("access-control-max-age", serializedMaxAge);
          }
        }

        return new Response(null, { headers, status: 204 });
      }

      const outcome = await callback(context);
      if (!(outcome instanceof Response)) {
        return outcome;
      }

      if (!isWildcard) {
        appendVary(outcome.headers, "Origin");
      }

      if (requestOrigin !== null) {
        const allowedOrigin = await resolveAllowedOrigin(requestOrigin, context);
        if (allowedOrigin !== null) {
          applyAllowedOriginHeaders(outcome.headers, allowedOrigin);
          if (serializedExposedHeaders !== undefined && serializedExposedHeaders.length > 0) {
            outcome.headers.set("access-control-expose-headers", serializedExposedHeaders);
          }
        }
      }

      return outcome;
    };
  };
}
