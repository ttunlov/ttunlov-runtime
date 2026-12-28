/**
 * `ttunlov:webapp/security`: Framework-agnostic web security middlewares
 * (`createCORSMiddleware`, `createCSRFMiddleware` / `withCSRF`,
 * `createCSPMiddleware` / `getCSPNonce`, `createSecurityHeadersMiddleware` /
 * `withSecurityHeaders`) with OWASP-aligned secure defaults.
 *
 * @module
 */

export { createCORSMiddleware } from "ttunlov:webapp/_security/cors";
export { createCSPMiddleware, getCSPNonce, serializeCSP } from "ttunlov:webapp/_security/csp";
export { createCSRFMiddleware, withCSRF } from "ttunlov:webapp/_security/csrf";
export {
  createSecurityHeadersMiddleware,
  withSecurityHeaders,
} from "ttunlov:webapp/_security/headers";
export {
  CROSS_ORIGIN_EMBEDDER_POLICY,
  CROSS_ORIGIN_OPENER_POLICY,
  CROSS_ORIGIN_RESOURCE_POLICY,
  CSP_NONCE,
  FRAME_OPTIONS,
  REFERRER_POLICY,
} from "ttunlov:webapp/_security/types";
export type {
  CORSOptions,
  CORSOriginPredicate,
  CrossOriginEmbedderPolicy,
  CrossOriginOpenerPolicy,
  CrossOriginResourcePolicy,
  CSPDirectives,
  CSPOptions,
  CSPSource,
  CSRFOptions,
  FrameOptions,
  ReferrerPolicy,
  SecurityHeadersOptions,
  StrictTransportSecurityOptions,
} from "ttunlov:webapp/_security/types";
