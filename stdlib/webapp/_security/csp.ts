/**
 * Content Security Policy serialization and nonce middleware for webapp routes.
 *
 * @module ttunlov:webapp/_security/csp
 * @internal
 */

import type { CSPDirectives, CSPOptions } from "ttunlov:webapp/_security/types";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback } from "ttunlov:webapp/router";
import { encodeBytes } from "ttunlov:encoding/base64";
import { assertSafeHeaderValue } from "ttunlov:webapp/_internal/shared";
import { CSP_NONCE } from "ttunlov:webapp/_security/types";

const CSP_DIRECTIVE_MAP: readonly (readonly [
  keyof Omit<CSPDirectives, "upgradeInsecureRequests">,
  string,
])[] = [
  ["defaultSrc", "default-src"],
  ["baseURI", "base-uri"],
  ["connectSrc", "connect-src"],
  ["fontSrc", "font-src"],
  ["formAction", "form-action"],
  ["frameAncestors", "frame-ancestors"],
  ["frameSrc", "frame-src"],
  ["imgSrc", "img-src"],
  ["mediaSrc", "media-src"],
  ["objectSrc", "object-src"],
  ["scriptSrc", "script-src"],
  ["styleSrc", "style-src"],
  ["workerSrc", "worker-src"],
];

const cspNonceVariable = new AsyncContext.Variable<string | undefined>({
  defaultValue: undefined,
  name: "cspNonce",
});

function generateCSPNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return encodeBytes(bytes);
}

function directivesUseNonce(directives: CSPDirectives): boolean {
  return CSP_DIRECTIVE_MAP.some(([key]) => directives[key]?.includes(CSP_NONCE) === true);
}

/**
 * Serializes structured `CSPDirectives` into a `Content-Security-Policy` header
 * value, substituting `CSP_NONCE` tokens with `'nonce-<nonce>'`.
 *
 * @param directives Structured CSP directives.
 * @param nonce Per-request nonce string (required when `CSP_NONCE` is present).
 * @returns Serialized CSP header string.
 * @throws `TypeError` If `CSP_NONCE` is present without `nonce` or a source contains unsafe characters.
 *
 * @example
 * ```ts
 * import { CSP_NONCE, serializeCSP } from "ttunlov:webapp/security";
 *
 * const header = serializeCSP(
 *   { defaultSrc: ["'self'"], scriptSrc: ["'self'", CSP_NONCE] },
 *   "abc123",
 * );
 * ```
 */
export function serializeCSP(directives: CSPDirectives, nonce?: string): string {
  const parts: string[] = [];

  for (const [key, directiveName] of CSP_DIRECTIVE_MAP) {
    const sources = directives[key];
    if (sources === undefined || sources.length === 0) {
      continue;
    }

    const renderedSources: string[] = [];
    for (const source of sources) {
      if (source === CSP_NONCE) {
        if (nonce === undefined || nonce.length === 0) {
          throw new TypeError("CSP_NONCE token requires a non-empty nonce value");
        }
        assertSafeHeaderValue("CSP nonce", nonce);
        renderedSources.push(`'nonce-${nonce}'`);
      } else {
        assertSafeHeaderValue(`CSP ${directiveName}`, source);
        renderedSources.push(source);
      }
    }

    parts.push(`${directiveName} ${renderedSources.join(" ")}`);
  }

  if (directives.upgradeInsecureRequests === true) {
    parts.push("upgrade-insecure-requests");
  }

  return parts.join("; ");
}

/**
 * Creates endpoint middleware emitting `Content-Security-Policy` (or
 * `Content-Security-Policy-Report-Only`) and binding a fresh 128-bit per-request
 * nonce into `AsyncContext` whenever `CSP_NONCE` appears in `directives`.
 *
 * @param options CSP directives and enforcement mode.
 * @returns Composable endpoint middleware.
 * @throws `TypeError` When any CSP directive or source entry is invalid.
 *
 * @example
 * ```ts
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 * import { createCSPMiddleware, CSP_NONCE, getCSPNonce } from "ttunlov:webapp/security";
 *
 * const withCSP = createCSPMiddleware({
 *   directives: {
 *     defaultSrc: ["'self'"],
 *     scriptSrc: ["'self'", CSP_NONCE],
 *   },
 * });
 *
 * const router = defineRouter(
 *   useMiddleware(
 *     [withCSP],
 *     defineEndpoint("/page", () => {
 *       const nonce = getCSPNonce();
 *       return new Response(`<script nonce="${nonce}"></script>`, {
 *         headers: { "content-type": "text/html; charset=utf-8" },
 *       });
 *     }),
 *   ),
 * );
 * ```
 */
export function createCSPMiddleware(options: CSPOptions): Middleware {
  const { directives, reportOnly = false } = options;
  const headerName = reportOnly ? "content-security-policy-report-only" : "content-security-policy";
  const usesNonce = directivesUseNonce(directives);

  // Validate static sources eagerly at middleware creation time.
  const staticPolicy = usesNonce
    ? serializeCSP(directives, "validation-placeholder")
    : serializeCSP(directives);

  return (callback) => {
    return async (context) => {
      let policy = staticPolicy;
      let outcome: Awaited<ReturnType<EndpointCallback>>;

      if (usesNonce) {
        const nonce = generateCSPNonce();
        policy = serializeCSP(directives, nonce);
        outcome = await cspNonceVariable.run(nonce, () => callback(context));
      } else {
        outcome = await callback(context);
      }

      if (outcome instanceof Response && policy.length > 0) {
        outcome.headers.set(headerName, policy);
      }
      return outcome;
    };
  };
}

/**
 * Returns the active request's CSP nonce generated by `createCSPMiddleware()`,
 * or `undefined` when no nonce-enabled CSP middleware is active.
 *
 * @returns Active base64 CSP nonce, or `undefined`.
 *
 * @example
 * ```ts
 * import { getCSPNonce } from "ttunlov:webapp/security";
 *
 * const nonce = getCSPNonce();
 * ```
 */
export function getCSPNonce(): string | undefined {
  return cspNonceVariable.get();
}
