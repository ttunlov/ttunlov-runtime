/**
 * `AsyncContext`-backed request cookie jar middleware for `ttunlov:webapp/cookies`.
 *
 * @module
 * @internal
 */
import type { CookieJar, CookieOptions, DeleteCookieOptions } from "ttunlov:webapp/_cookies/types";
import type { Middleware } from "ttunlov:webapp/middleware";
import type { EndpointCallback } from "ttunlov:webapp/router";
import { HTTPRedirect } from "ttunlov:net/_http/types";
import { isSecureURL } from "ttunlov:platform/url";
import {
  parseCookies,
  serializeCookie,
  serializeDeleteCookie,
} from "ttunlov:webapp/_cookies/codec";
import { COOKIE_SAME_SITE, extractDeleteScope } from "ttunlov:webapp/_cookies/types";

const cookieJarVariable = new AsyncContext.Variable<CookieJar | undefined>({
  defaultValue: undefined,
  name: "cookies",
});

function createRequestCookieJar(
  cookieHeader: string | null,
  url: URL,
  defaults: CookieOptions,
): CookieJar {
  const values = new Map<string, string>(parseCookies(cookieHeader));
  const pendingHeaders = new Map<string, string>();

  const defaultOptions: CookieOptions = {
    httpOnly: true,
    path: "/",
    sameSite: COOKIE_SAME_SITE.lax,
    secure: isSecureURL(url),
    ...defaults,
  };

  return {
    delete(name: string, options: DeleteCookieOptions = {}): void {
      const mergedScope: DeleteCookieOptions = {
        ...extractDeleteScope(defaultOptions),
        ...options,
      };
      const header = serializeDeleteCookie(name, mergedScope);
      values.delete(name);
      pendingHeaders.set(name, header);
    },
    get(name: string): string | undefined {
      return values.get(name);
    },
    getAll(): ReadonlyMap<string, string> {
      return new Map(values);
    },
    has(name: string): boolean {
      return values.has(name);
    },
    set(name: string, value: string, options: CookieOptions = {}): void {
      const mergedOptions: CookieOptions = {
        ...defaultOptions,
        ...options,
      };
      const header = serializeCookie(name, value, mergedOptions);
      values.set(name, value);
      pendingHeaders.set(name, header);
    },
    toSetCookieHeaders(): readonly string[] {
      return Array.from(pendingHeaders.values());
    },
  };
}

function appendSetCookieHeaders(headers: Headers, setCookieHeaders: readonly string[]): void {
  for (const header of setCookieHeaders) {
    headers.append("set-cookie", header);
  }
}

/**
 * Creates endpoint middleware that binds a per-request `CookieJar` into
 * `AsyncContext` (accessible via `getCookies()`) and flushes all queued
 * `Set-Cookie` headers onto returned `Response`s and thrown `HTTPRedirect`s.
 *
 * By default, `set()` applies `path: "/"`, `httpOnly: true`, `sameSite: "Lax"`,
 * and `secure: url.protocol === "https:"`, merged with `defaults` and any
 * per-call options.
 *
 * @param defaults Optional default `CookieOptions` for every `set()`/`delete()` in scope.
 * @returns Composable endpoint middleware.
 *
 * @example
 * ```ts
 * import { COOKIE_SAME_SITE, createCookiesMiddleware, getCookies } from "ttunlov:webapp/cookies";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const withStrictCookies = createCookiesMiddleware({ sameSite: COOKIE_SAME_SITE.strict });
 * const router = defineRouter(
 *   useMiddleware(
 *     [withStrictCookies],
 *     defineEndpoint("/set", () => {
 *       getCookies().set("seen", "1");
 *       return new Response("ok");
 *     }),
 *   ),
 * );
 * ```
 */
export function createCookiesMiddleware(
  defaults: CookieOptions = {},
): Middleware<EndpointCallback> {
  return (callback) => {
    return async (context) => {
      const jar = createRequestCookieJar(
        context.request.headers.get("cookie"),
        context.url,
        defaults,
      );

      try {
        const outcome = await cookieJarVariable.run(jar, () => callback(context));
        if (outcome instanceof Response) {
          appendSetCookieHeaders(outcome.headers, jar.toSetCookieHeaders());
        }
        return outcome;
      } catch (thrownError) {
        if (thrownError instanceof HTTPRedirect) {
          appendSetCookieHeaders(thrownError.headers, jar.toSetCookieHeaders());
        }
        throw thrownError;
      }
    };
  };
}

/**
 * Endpoint middleware binding a per-request `CookieJar` with secure defaults
 * (`path: "/"`, `httpOnly: true`, `sameSite: "Lax"`, `secure` on HTTPS).
 *
 * @example
 * ```ts
 * import { getCookies, withCookies } from "ttunlov:webapp/cookies";
 * import { useMiddleware } from "ttunlov:webapp/middleware";
 * import { defineEndpoint, defineRouter } from "ttunlov:webapp/router";
 *
 * const router = defineRouter(
 *   useMiddleware(
 *     [withCookies],
 *     defineEndpoint("/hello", () => new Response(getCookies().get("name") ?? "guest")),
 *   ),
 * );
 * ```
 */
export const withCookies: Middleware<EndpointCallback> = createCookiesMiddleware();

/**
 * Returns the active request's `CookieJar` bound by `withCookies` or
 * `createCookiesMiddleware()`.
 *
 * @returns Active `CookieJar`.
 * @throws `Error` If called outside a `withCookies` middleware scope.
 *
 * @example
 * ```ts
 * import { getCookies } from "ttunlov:webapp/cookies";
 *
 * function readSessionID(): string | undefined {
 *   return getCookies().get("session");
 * }
 * ```
 */
export function getCookies(): CookieJar {
  const jar = cookieJarVariable.get();
  if (jar === undefined) {
    throw new Error(
      "Cookie jar is not available outside a cookies middleware scope; wrap the endpoint with withCookies or createCookiesMiddleware().",
    );
  }
  return jar;
}
