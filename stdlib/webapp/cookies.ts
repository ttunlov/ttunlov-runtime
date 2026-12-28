/**
 * `ttunlov:webapp/cookies`: HTTP cookie parsing and serialization,
 * `AsyncContext`-backed request cookie jar middleware (`withCookies`,
 * `createCookiesMiddleware`, `getCookies`), and declarative unsigned/signed
 * cookie handles (`defineCookie`, `defineSignedCookie`) with HMAC-SHA256 key
 * rotation.
 *
 * @module
 */
export type {
  CookieHandle,
  CookieJar,
  CookieOptions,
  CookieSameSite,
  CookieSecret,
  DeleteCookieOptions,
  SignedCookieHandle,
  SignedCookieOptions,
} from "ttunlov:webapp/_cookies/types";
export { COOKIE_SAME_SITE } from "ttunlov:webapp/_cookies/types";
export {
  parseCookies,
  serializeCookie,
  serializeDeleteCookie,
} from "ttunlov:webapp/_cookies/codec";
export { createCookiesMiddleware, getCookies, withCookies } from "ttunlov:webapp/_cookies/jar";
export { defineCookie, defineSignedCookie } from "ttunlov:webapp/_cookies/handles";
