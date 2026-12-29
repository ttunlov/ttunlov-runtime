/**
 * Unit tests for `ttunlov:webapp/cookies`: RFC 6265 parsing & serialization,
 * `withCookies` / `createCookiesMiddleware` / `getCookies`, `defineCookie`, and
 * `defineSignedCookie` with single-secret and key-rotation verification.
 */

import { HTTPRedirect } from "ttunlov:net/http";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import {
  COOKIE_SAME_SITE,
  createCookiesMiddleware,
  defineCookie,
  defineSignedCookie,
  getCookies,
  parseCookies,
  serializeCookie,
  serializeDeleteCookie,
  withCookies,
} from "ttunlov:webapp/cookies";
import { useMiddleware } from "ttunlov:webapp/middleware";
import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
import { createWebApp } from "ttunlov:webapp/server";

describe("ttunlov:webapp/cookies", () => {
  test("parseCookies decodes standard, quoted, percent-encoded, and duplicate cookies", () => {
    expect(parseCookies(null).size).toBe(0);
    expect(parseCookies("").size).toBe(0);

    const parsed = parseCookies(
      'session=abc=123; greeting="hello%20world"; session=ignored-duplicate; broken=%E0%A4%A; empty=',
    );
    expect(parsed.get("session")).toBe("abc=123");
    expect(parsed.get("greeting")).toBe("hello world");
    expect(parsed.get("broken")).toBe("%E0%A4%A");
    expect(parsed.get("empty")).toBe("");
  });

  test("serializeCookie and serializeDeleteCookie format RFC 6265 attributes and reject unsafe inputs", () => {
    const expiresInstant = Temporal.Instant.from("2030-01-02T03:04:05Z");
    const header = serializeCookie("session", "hello world", {
      domain: "example.test",
      expires: expiresInstant,
      httpOnly: true,
      maxAgeSeconds: 3600.9,
      partitioned: true,
      path: "/app",
      sameSite: COOKIE_SAME_SITE.strict,
      secure: true,
    });

    expect(header).toBe(
      "session=hello%20world; Max-Age=3600; Domain=example.test; Path=/app; Expires=Wed, 02 Jan 2030 03:04:05 GMT; HttpOnly; Secure; SameSite=Strict; Partitioned",
    );

    const dateHeader = serializeCookie("flag", "1", {
      expires: new Date("2031-05-06T07:08:09Z"),
    });
    expect(dateHeader).toBe("flag=1; Expires=Tue, 06 May 2031 07:08:09 GMT");

    const deleteHeader = serializeDeleteCookie("session", {
      domain: "example.test",
      path: "/app",
      secure: true,
    });
    expect(deleteHeader).toBe(
      "session=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=example.test; Path=/app; Secure",
    );

    expect(() => serializeCookie("bad name", "1")).toThrow(TypeError);
    expect(() => serializeCookie("ok", "1", { path: "/; injected=1" })).toThrow(TypeError);
    expect(() => serializeCookie("ok", "1", { domain: "evil\r\nX-Test: 1" })).toThrow(TypeError);
    expect(() => serializeCookie("ok", "1", { maxAgeSeconds: Number.NaN })).toThrow(RangeError);
  });

  test("withCookies binds per-request CookieJar, applies secure defaults, and flushes Set-Cookie", async () => {
    expect(() => getCookies()).toThrow();

    const router = defineRouter(
      useMiddleware(
        [withCookies],
        defineEndpoint("/prefs", () => {
          const cookies = getCookies();
          const previousTheme = cookies.get("theme") ?? "none";
          cookies.set("theme", "dark");
          cookies.set("theme", "light");
          const updatedTheme = cookies.get("theme");
          cookies.delete("legacy");
          return Response.json({
            hasLegacy: cookies.has("legacy"),
            previousTheme,
            updatedTheme,
          });
        }),
      ),
    );
    const app = createWebApp({ router });

    const httpsResponse = await app.fetch("https://example.test/prefs", {
      headers: { cookie: "theme=system; legacy=old" },
    });
    expect(await httpsResponse.json()).toEqual({
      hasLegacy: false,
      previousTheme: "system",
      updatedTheme: "light",
    });

    const setCookies = httpsResponse.headers.getSetCookie();
    expect(setCookies.length).toBe(2);
    expect(setCookies[0]).toBe("theme=light; Path=/; HttpOnly; Secure; SameSite=Lax");
    expect(setCookies[1]).toBe(
      "legacy=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure; SameSite=Lax",
    );

    const httpResponse = await app.fetch("http://localhost:8080/prefs");
    const httpSetCookies = httpResponse.headers.getSetCookie();
    expect(httpSetCookies[0]).toBe("theme=light; Path=/; HttpOnly; SameSite=Lax");
  });

  test("withCookies attaches queued Set-Cookie headers onto thrown HTTPRedirect responses", async () => {
    const router = defineRouter(
      useMiddleware(
        [withCookies],
        defineEndpoint("/login", () => {
          getCookies().set("session", "tok_42", { maxAgeSeconds: 600 });
          throw new HTTPRedirect("/dashboard");
        }),
      ),
    );
    const app = createWebApp({ router });

    const response = await app.fetch("https://example.test/login");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/dashboard");
    expect(response.headers.getSetCookie()).toEqual([
      "session=tok_42; Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax",
    ]);
  });

  test("createCookiesMiddleware overrides defaults and defineCookie shares scope on set and delete", async () => {
    const adminCookie = defineCookie("admin_tab", {
      httpOnly: false,
      path: "/admin",
    });
    const withStrictCookies = createCookiesMiddleware({
      sameSite: COOKIE_SAME_SITE.strict,
    });

    const router = defineRouter(
      useMiddleware(
        [withStrictCookies],
        defineEndpoint("/admin/set", () => {
          adminCookie.set("users");
          return Response.json({ has: adminCookie.has(), value: adminCookie.get() });
        }),
        defineEndpoint("/admin/clear", () => {
          adminCookie.delete();
          return Response.json({ has: adminCookie.has() });
        }),
      ),
    );
    const app = createWebApp({ router });

    const setResponse = await app.fetch("https://example.test/admin/set");
    expect(await setResponse.json()).toEqual({ has: true, value: "users" });
    expect(setResponse.headers.getSetCookie()).toEqual([
      "admin_tab=users; Path=/admin; Secure; SameSite=Strict",
    ]);

    const clearResponse = await app.fetch("https://example.test/admin/clear", {
      headers: { cookie: "admin_tab=users" },
    });
    expect(await clearResponse.json()).toEqual({ has: false });
    expect(clearResponse.headers.getSetCookie()).toEqual([
      "admin_tab=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/admin; Secure; SameSite=Strict",
    ]);
  });

  test("defineSignedCookie verifies single secrets, rejects tampering, and supports key rotation", async () => {
    expect(() => defineSignedCookie("s", { secrets: "" })).toThrow(RangeError);
    expect(() => defineSignedCookie("s", { secrets: [] })).toThrow(RangeError);

    const oldSecret = new TextEncoder().encode("old-secret-bytes");
    const newSecret = "new-secret-string";

    const oldSession = defineSignedCookie("session", {
      path: "/",
      secrets: oldSecret,
    });
    const rotatedSession = defineSignedCookie("session", {
      path: "/",
      secrets: [newSecret, oldSecret],
    });
    const retiredOldSession = defineSignedCookie("session", {
      path: "/",
      secrets: newSecret,
    });

    const router = defineRouter(
      useMiddleware(
        [withCookies],
        defineEndpoint("/issue-old", async () => {
          await oldSession.set("user.42");
          return new Response("ok");
        }),
        defineEndpoint("/issue-new", async () => {
          await rotatedSession.set("user.99");
          return new Response("ok");
        }),
        defineEndpoint("/verify-rotated", async () => {
          return Response.json({
            has: await rotatedSession.has(),
            value: await rotatedSession.get(),
          });
        }),
        defineEndpoint("/verify-retired", async () => {
          return Response.json({
            has: await retiredOldSession.has(),
            value: (await retiredOldSession.get()) ?? null,
          });
        }),
      ),
    );
    const app = createWebApp({ router });

    // Issue a cookie signed with the old secret
    const oldIssueResponse = await app.fetch("https://example.test/issue-old");
    const oldSetCookie = oldIssueResponse.headers.getSetCookie()[0] ?? "";
    const oldCookiePair = oldSetCookie.split(";")[0] ?? "";

    // Rotated handle [newSecret, oldSecret] verifies the old-secret cookie
    const verifiedOldResponse = await app.fetch("https://example.test/verify-rotated", {
      headers: { cookie: oldCookiePair },
    });
    expect(await verifiedOldResponse.json()).toEqual({ has: true, value: "user.42" });

    // Retired handle [newSecret] rejects the old-secret cookie
    const retiredResponse = await app.fetch("https://example.test/verify-retired", {
      headers: { cookie: oldCookiePair },
    });
    expect(await retiredResponse.json()).toEqual({ has: false, value: null });

    // Tampering with payload or signature fails verification
    const tamperedCookie = oldCookiePair.replace("user.42", "user.43");
    const tamperedResponse = await app.fetch("https://example.test/verify-rotated", {
      headers: { cookie: tamperedCookie },
    });
    expect(await tamperedResponse.json()).toEqual({ has: false });

    // Rotated handle signs new cookies with secrets[0] (newSecret)
    const newIssueResponse = await app.fetch("https://example.test/issue-new");
    const newCookiePair = (newIssueResponse.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
    const verifiedNewResponse = await app.fetch("https://example.test/verify-retired", {
      headers: { cookie: newCookiePair },
    });
    expect(await verifiedNewResponse.json()).toEqual({ has: true, value: "user.99" });
  });
});
