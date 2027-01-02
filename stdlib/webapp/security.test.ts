/**
 * Unit tests for `ttunlov:webapp/security`: CORS, CSRF, CSP + per-request
 * nonces (both plain endpoints and Svelte SSR), and OWASP security headers.
 */

import { HTTP_METHOD } from "ttunlov:net/http";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import {
  createCORSMiddleware,
  createCSPMiddleware,
  createCSRFMiddleware,
  createSecurityHeadersMiddleware,
  CROSS_ORIGIN_EMBEDDER_POLICY,
  CSP_NONCE,
  FRAME_OPTIONS,
  getCSPNonce,
  REFERRER_POLICY,
  serializeCSP,
  withCSRF,
  withSecurityHeaders,
} from "ttunlov:webapp/security";
import { createWebApp } from "ttunlov:webapp/server";

describe("ttunlov:webapp/security", () => {
  test("createCORSMiddleware enforces origin rules, preflights, Vary, and rejects wildcard credentials", async () => {
    expect(() => createCORSMiddleware({ allowCredentials: true, origin: "*" })).toThrow(TypeError);
    expect(() => createCORSMiddleware({ maxAgeSeconds: -1, origin: "*" })).toThrow(RangeError);

    const router = defineRouter(
      useMiddleware(
        [
          createCORSMiddleware({
            allowCredentials: true,
            allowedMethods: [HTTP_METHOD.get, HTTP_METHOD.post],
            exposedHeaders: ["X-Request-Id"],
            maxAgeSeconds: 600,
            origin: ["https://allowed.example.test"],
          }),
        ],
        defineEndpoint("/api/data", () => Response.json({ ok: true })),
      ),
    );
    const app = createWebApp({ router });

    // Allowed preflight
    const preflightAllowed = await app.fetch("https://api.example.test/api/data", {
      headers: {
        "access-control-request-headers": "authorization, content-type",
        "access-control-request-method": "POST",
        origin: "https://allowed.example.test",
      },
      method: "OPTIONS",
    });
    expect(preflightAllowed.status).toBe(204);
    expect(preflightAllowed.headers.get("access-control-allow-origin")).toBe(
      "https://allowed.example.test",
    );
    expect(preflightAllowed.headers.get("access-control-allow-credentials")).toBe("true");
    expect(preflightAllowed.headers.get("access-control-allow-methods")).toBe("GET, POST");
    expect(preflightAllowed.headers.get("access-control-allow-headers")).toBe(
      "authorization, content-type",
    );
    expect(preflightAllowed.headers.get("access-control-max-age")).toBe("600");
    expect(preflightAllowed.headers.get("vary")).toContain("Origin");

    // Disallowed preflight omits ACAO
    const preflightBlocked = await app.fetch("https://api.example.test/api/data", {
      headers: {
        "access-control-request-method": "POST",
        origin: "https://evil.example.test",
      },
      method: "OPTIONS",
    });
    expect(preflightBlocked.status).toBe(204);
    expect(preflightBlocked.headers.get("access-control-allow-origin")).toBeNull();

    // Actual request from allowed origin
    const actualAllowed = await app.fetch("https://api.example.test/api/data", {
      headers: { origin: "https://allowed.example.test" },
    });
    expect(actualAllowed.headers.get("access-control-allow-origin")).toBe(
      "https://allowed.example.test",
    );
    expect(actualAllowed.headers.get("access-control-expose-headers")).toBe("X-Request-Id");
    expect(actualAllowed.headers.get("vary")).toBe("Origin");
  });

  test("withCSRF and createCSRFMiddleware enforce Sec-Fetch-Site and Origin verification", async () => {
    const router = defineRouter(
      useMiddleware(
        [withCSRF],
        defineEndpoint("/mutate", () => new Response("ok")),
      ),
      useMiddleware(
        [
          createCSRFMiddleware({
            requireOrigin: true,
            trustedOrigins: ["https://trusted.example.test"],
          }),
        ],
        defineEndpoint("/strict", () => new Response("strict-ok")),
      ),
    );
    const app = createWebApp({ router });

    // Safe GET passes regardless of cross-site
    const safeGet = await app.fetch("https://app.example.test/mutate", {
      headers: { "sec-fetch-site": "cross-site" },
      method: "GET",
    });
    expect(safeGet.status).toBe(200);

    // Same-origin POST passes
    const sameOriginPost = await app.fetch("https://app.example.test/mutate", {
      headers: { "sec-fetch-site": "same-origin" },
      method: "POST",
    });
    expect(sameOriginPost.status).toBe(200);

    // Cross-site and same-site (subdomain) POSTs are rejected
    const crossSitePost = await app.fetch("https://app.example.test/mutate", {
      headers: { "sec-fetch-site": "cross-site" },
      method: "POST",
    });
    expect(crossSitePost.status).toBe(403);

    const sameSitePost = await app.fetch("https://app.example.test/mutate", {
      headers: { "sec-fetch-site": "same-site" },
      method: "POST",
    });
    expect(sameSitePost.status).toBe(403);

    // Origin fallback mismatch rejected; match allowed
    const badOriginPost = await app.fetch("https://app.example.test/mutate", {
      headers: { origin: "https://evil.example.test" },
      method: "POST",
    });
    expect(badOriginPost.status).toBe(403);

    const goodOriginPost = await app.fetch("https://app.example.test/mutate", {
      headers: { origin: "https://app.example.test" },
      method: "POST",
    });
    expect(goodOriginPost.status).toBe(200);

    // Headerless non-browser POST allowed by default, rejected with requireOrigin: true
    const curlDefault = await app.fetch("https://app.example.test/mutate", { method: "POST" });
    expect(curlDefault.status).toBe(200);

    const curlStrict = await app.fetch("https://app.example.test/strict", { method: "POST" });
    expect(curlStrict.status).toBe(403);

    // Trusted cross-origin allowed
    const trustedPost = await app.fetch("https://app.example.test/strict", {
      headers: {
        origin: "https://trusted.example.test",
        "sec-fetch-site": "cross-site",
      },
      method: "POST",
    });
    expect(trustedPost.status).toBe(200);
  });

  test("serializeCSP and createCSPMiddleware emit headers and unique per-request nonces", async () => {
    expect(getCSPNonce()).toBeUndefined();
    expect(() => serializeCSP({ scriptSrc: [CSP_NONCE] })).toThrow(TypeError);
    expect(() => serializeCSP({ defaultSrc: ["'self'; evil"] })).toThrow(TypeError);

    expect(
      serializeCSP(
        {
          baseURI: ["'self'"],
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", CSP_NONCE],
          upgradeInsecureRequests: true,
        },
        "test-nonce",
      ),
    ).toBe(
      "default-src 'self'; base-uri 'self'; script-src 'self' 'nonce-test-nonce'; upgrade-insecure-requests",
    );

    const withNonceCSP = createCSPMiddleware({
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", CSP_NONCE],
        styleSrc: ["'self'", CSP_NONCE],
      },
    });
    const withStaticCSP = createCSPMiddleware({
      directives: { defaultSrc: ["'none'"] },
      reportOnly: true,
    });

    const router = defineRouter(
      useMiddleware(
        [withNonceCSP],
        defineEndpoint("/page", () => {
          const nonce = getCSPNonce();
          return Response.json({ nonce });
        }),
      ),
      useMiddleware(
        [withStaticCSP],
        defineEndpoint("/static", () => Response.json({ nonce: getCSPNonce() ?? null })),
      ),
    );
    const app = createWebApp({ router });

    const first = await app.fetch("https://app.example.test/page");
    const firstBody: unknown = await first.json();
    const second = await app.fetch("https://app.example.test/page");
    const secondBody: unknown = await second.json();

    const firstNonce =
      typeof firstBody === "object" &&
      firstBody !== null &&
      "nonce" in firstBody &&
      typeof firstBody.nonce === "string"
        ? firstBody.nonce
        : "";
    const secondNonce =
      typeof secondBody === "object" &&
      secondBody !== null &&
      "nonce" in secondBody &&
      typeof secondBody.nonce === "string"
        ? secondBody.nonce
        : "";

    expect(firstNonce.length).toBeGreaterThan(16);
    expect(firstNonce).not.toBe(secondNonce);
    expect(first.headers.get("content-security-policy")).toBe(
      `default-src 'self'; script-src 'self' 'nonce-${firstNonce}'; style-src 'self' 'nonce-${firstNonce}'`,
    );

    const staticResponse = await app.fetch("https://app.example.test/static");
    expect(await staticResponse.json()).toEqual({ nonce: null });
    expect(staticResponse.headers.get("content-security-policy-report-only")).toBe(
      "default-src 'none'",
    );
  });

  test("withSecurityHeaders applies OWASP defaults, gates HSTS to https, and preserves route overrides", async () => {
    const withCustomHeaders = createSecurityHeadersMiddleware({
      crossOriginEmbedderPolicy: CROSS_ORIGIN_EMBEDDER_POLICY.credentialless,
      frameOptions: false,
      permissionsPolicy: { camera: "", geolocation: "self" },
      referrerPolicy: REFERRER_POLICY.noReferrer,
    });

    const router = defineRouter(
      useMiddleware(
        [withSecurityHeaders],
        defineEndpoint("/default", () => new Response("ok")),
      ),
      useMiddleware(
        [withSecurityHeaders],
        defineEndpoint("/override", () => {
          return new Response("embed", {
            headers: { "x-frame-options": FRAME_OPTIONS.sameOrigin },
          });
        }),
      ),
      useMiddleware(
        [withCustomHeaders],
        defineEndpoint("/custom", () => new Response("ok")),
      ),
    );
    const app = createWebApp({ router });

    const httpsResponse = await app.fetch("https://app.example.test/default");
    expect(httpsResponse.headers.get("x-content-type-options")).toBe("nosniff");
    expect(httpsResponse.headers.get("x-frame-options")).toBe("DENY");
    expect(httpsResponse.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(httpsResponse.headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(httpsResponse.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(httpsResponse.headers.get("strict-transport-security")).toBe(
      "max-age=31536000; includeSubDomains",
    );

    const httpResponse = await app.fetch("http://localhost:8080/default");
    expect(httpResponse.headers.get("strict-transport-security")).toBeNull();
    expect(httpResponse.headers.get("x-content-type-options")).toBe("nosniff");

    const overrideResponse = await app.fetch("https://app.example.test/override");
    expect(overrideResponse.headers.get("x-frame-options")).toBe("SAMEORIGIN");

    const customResponse = await app.fetch("https://app.example.test/custom");
    expect(customResponse.headers.get("x-frame-options")).toBeNull();
    expect(customResponse.headers.get("referrer-policy")).toBe("no-referrer");
    expect(customResponse.headers.get("cross-origin-embedder-policy")).toBe("credentialless");
    expect(customResponse.headers.get("permissions-policy")).toBe("camera=(), geolocation=(self)");
  });
});
