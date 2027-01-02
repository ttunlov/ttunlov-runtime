/**
 * HTTP constants, types, error classes, and redirect helpers for `ttunlov:net/http`.
 *
 * @module ttunlov:net/_http/types
 * @internal
 */

/**
 * Rejected by `serve()` when binding the TCP or co-bound UDP port fails (e.g., port in use,
 * privileged port denied, or invalid hostname).
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"HTTPBindError"`.
 *
 * @example
 * ```ts
 * import { HTTPBindError, serve } from "ttunlov:net/http";
 *
 * await using first = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest() { return new Response("ok"); },
 * });
 *
 * try {
 *   await using second = await serve({
 *     hostname: "127.0.0.1",
 *     port: first.port,
 *     onRequest() { return new Response("duplicate"); },
 *   });
 *   console.log(`Bound unexpectedly on ${second.port}`);
 * } catch (error: unknown) {
 *   if (error instanceof HTTPBindError) {
 *     console.log(`Caught ${error.name} on port ${first.port}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class HTTPBindError extends Error {
  /**
   * Creates a new `HTTPBindError`.
   *
   * @param message Bind failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "HTTPBindError";
  }
}

/**
 * Standard HTTP request method names.
 *
 * @example
 * ```ts
 * import { HTTP_METHOD } from "ttunlov:net/http";
 *
 * console.log(HTTP_METHOD.get); // "GET"
 * ```
 */
export const HTTP_METHOD = {
  connect: "CONNECT",
  delete: "DELETE",
  get: "GET",
  head: "HEAD",
  options: "OPTIONS",
  patch: "PATCH",
  post: "POST",
  put: "PUT",
  trace: "TRACE",
} as const;

/**
 * Union of standard HTTP request method names derived from `HTTP_METHOD`.
 *
 * @example
 * ```ts
 * import type { HTTPMethod } from "ttunlov:net/http";
 * import { HTTP_METHOD } from "ttunlov:net/http";
 *
 * const method: HTTPMethod = HTTP_METHOD.get;
 * ```
 */
export type HTTPMethod = (typeof HTTP_METHOD)[keyof typeof HTTP_METHOD];

/**
 * Standard HTTP redirect status codes accepted by `createRedirectResponse()`
 * and `HTTPRedirect`.
 *
 * @example
 * ```ts
 * import { HTTP_REDIRECT_STATUS } from "ttunlov:net/http";
 *
 * console.log(HTTP_REDIRECT_STATUS.seeOther); // 303
 * ```
 */
export const HTTP_REDIRECT_STATUS = {
  found: 302,
  movedPermanently: 301,
  permanentRedirect: 308,
  seeOther: 303,
  temporaryRedirect: 307,
} as const;

/**
 * Union of HTTP redirect status codes derived from `HTTP_REDIRECT_STATUS`.
 *
 * @example
 * ```ts
 * import type { HTTPRedirectStatus } from "ttunlov:net/http";
 *
 * const status: HTTPRedirectStatus = 303;
 * ```
 */
export type HTTPRedirectStatus = (typeof HTTP_REDIRECT_STATUS)[keyof typeof HTTP_REDIRECT_STATUS];

function isHeaderEntryArray(
  headers: Readonly<Record<string, string>> | readonly (readonly [string, string])[],
): headers is readonly (readonly [string, string])[] {
  return Array.isArray(headers);
}

function createHeadersFromInit(
  initialHeaders?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[],
): Headers {
  if (initialHeaders === undefined) {
    return new Headers();
  }
  if (initialHeaders instanceof Headers) {
    return new Headers(initialHeaders);
  }
  const responseHeaders = new Headers();
  if (isHeaderEntryArray(initialHeaders)) {
    for (const pair of initialHeaders) {
      responseHeaders.append(pair[0], pair[1]);
    }
    return responseHeaders;
  }
  for (const [name, value] of Object.entries(initialHeaders)) {
    responseHeaders.append(name, value);
  }
  return responseHeaders;
}

/**
 * Creates an HTTP redirect `Response` with a `Location` header. Unlike
 * `Response.redirect()`, supports both absolute URLs and relative paths (for
 * example `"/login"`).
 *
 * @param location Target URL or relative pathname.
 * @param status Redirect HTTP status code (defaults to `303`).
 * @param headers Optional extra HTTP headers merged onto the response.
 * @returns Redirect `Response`.
 *
 * @example
 * ```ts
 * import { createRedirectResponse } from "ttunlov:net/http";
 *
 * const response = createRedirectResponse("/login", 303);
 * console.log(response.status, response.headers.get("location"));
 * ```
 */
export function createRedirectResponse(
  location: string | URL,
  status: HTTPRedirectStatus = HTTP_REDIRECT_STATUS.seeOther,
  headers?: Headers | Readonly<Record<string, string>> | readonly (readonly [string, string])[],
): Response {
  const locationValue = location instanceof URL ? location.href : location;
  const responseHeaders = createHeadersFromInit(headers);
  responseHeaders.set("Location", locationValue);
  return new Response(null, {
    headers: responseHeaders,
    status,
  });
}

/**
 * Throwable HTTP redirect control-flow signal. Useful inside Svelte views,
 * layouts, or nested request helpers where returning a `Response` directly is
 * not possible. Automatically intercepted by `createWebApp()` and
 * `defineView()` (bypassing error boundaries).
 *
 * @example
 * ```ts
 * import { HTTPRedirect } from "ttunlov:net/http";
 *
 * const redirect = new HTTPRedirect("/login", 303);
 * const response = redirect.toResponse();
 * ```
 */
export class HTTPRedirect extends Error {
  /** Extra headers attached to the redirect response. */
  public readonly headers: Headers;
  /** Target URL or relative pathname. */
  public readonly location: string;
  /** HTTP redirect status code (`301`, `302`, `303`, `307`, or `308`). */
  public readonly status: HTTPRedirectStatus;

  public constructor(
    location: string | URL,
    status: HTTPRedirectStatus = HTTP_REDIRECT_STATUS.seeOther,
    headers?: Headers | Readonly<Record<string, string>> | readonly (readonly [string, string])[],
  ) {
    const locationValue = location instanceof URL ? location.href : location;
    super(`Redirect (${status}) -> ${locationValue}`);
    this.name = "HTTPRedirect";
    this.location = locationValue;
    this.status = status;
    this.headers = createHeadersFromInit(headers);
  }

  /**
   * Converts this redirect signal into a standard `Response`.
   *
   * @returns HTTP redirect `Response` carrying `status`, `Location`, and `headers`.
   */
  public toResponse(): Response {
    return createRedirectResponse(this.location, this.status, this.headers);
  }
}

/**
 * Base class for HTTP status errors (`4xx` / `5xx`) carrying a numeric
 * `status` and a `.toResponse()` helper.
 *
 * @example
 * ```ts
 * import { HTTPError } from "ttunlov:net/http";
 *
 * const error = new HTTPError(418, "I'm a teapot");
 * const response = error.toResponse();
 * ```
 */
export class HTTPError extends Error {
  /** HTTP status code associated with this error. */
  public readonly status: number;

  public constructor(status: number, message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "HTTPError";
    this.status = status;
  }

  /**
   * Converts this HTTP error into a plain-text `Response` with `this.status`.
   *
   * @returns Plain-text HTTP error `Response`.
   */
  public toResponse(): Response {
    return new Response(this.message.length > 0 ? this.message : this.name, {
      status: this.status,
    });
  }
}

/**
 * HTTP `400 Bad Request` error.
 *
 * @example
 * ```ts
 * import { BadRequestError } from "ttunlov:net/http";
 *
 * throw new BadRequestError("Missing required field");
 * ```
 */
export class BadRequestError extends HTTPError {
  public constructor(message = "Bad Request", options?: Readonly<ErrorOptions>) {
    super(400, message, options);
    this.name = "BadRequestError";
  }
}

/**
 * HTTP `401 Unauthorized` error.
 *
 * @example
 * ```ts
 * import { UnauthorizedError } from "ttunlov:net/http";
 *
 * throw new UnauthorizedError("Authentication required");
 * ```
 */
export class UnauthorizedError extends HTTPError {
  public constructor(message = "Unauthorized", options?: Readonly<ErrorOptions>) {
    super(401, message, options);
    this.name = "UnauthorizedError";
  }
}

/**
 * HTTP `403 Forbidden` error.
 *
 * @example
 * ```ts
 * import { ForbiddenError } from "ttunlov:net/http";
 *
 * throw new ForbiddenError("Insufficient permissions");
 * ```
 */
export class ForbiddenError extends HTTPError {
  public constructor(message = "Forbidden", options?: Readonly<ErrorOptions>) {
    super(403, message, options);
    this.name = "ForbiddenError";
  }
}

/**
 * HTTP `404 Not Found` error.
 *
 * @example
 * ```ts
 * import { NotFoundError } from "ttunlov:net/http";
 *
 * throw new NotFoundError("Post not found");
 * ```
 */
export class NotFoundError extends HTTPError {
  public constructor(message = "Not Found", options?: Readonly<ErrorOptions>) {
    super(404, message, options);
    this.name = "NotFoundError";
  }
}

/**
 * HTTP `405 Method Not Allowed` error.
 *
 * @example
 * ```ts
 * import { MethodNotAllowedError } from "ttunlov:net/http";
 *
 * throw new MethodNotAllowedError();
 * ```
 */
export class MethodNotAllowedError extends HTTPError {
  public constructor(message = "Method Not Allowed", options?: Readonly<ErrorOptions>) {
    super(405, message, options);
    this.name = "MethodNotAllowedError";
  }
}

/**
 * HTTP `409 Conflict` error.
 *
 * @example
 * ```ts
 * import { ConflictError } from "ttunlov:net/http";
 *
 * throw new ConflictError("Email already registered");
 * ```
 */
export class ConflictError extends HTTPError {
  public constructor(message = "Conflict", options?: Readonly<ErrorOptions>) {
    super(409, message, options);
    this.name = "ConflictError";
  }
}

/**
 * HTTP `410 Gone` error.
 *
 * @example
 * ```ts
 * import { GoneError } from "ttunlov:net/http";
 *
 * throw new GoneError();
 * ```
 */
export class GoneError extends HTTPError {
  public constructor(message = "Gone", options?: Readonly<ErrorOptions>) {
    super(410, message, options);
    this.name = "GoneError";
  }
}

/**
 * HTTP `413 Payload Too Large` error.
 *
 * @example
 * ```ts
 * import { PayloadTooLargeError } from "ttunlov:net/http";
 *
 * throw new PayloadTooLargeError();
 * ```
 */
export class PayloadTooLargeError extends HTTPError {
  public constructor(message = "Payload Too Large", options?: Readonly<ErrorOptions>) {
    super(413, message, options);
    this.name = "PayloadTooLargeError";
  }
}

/**
 * HTTP `415 Unsupported Media Type` error.
 *
 * @example
 * ```ts
 * import { UnsupportedMediaTypeError } from "ttunlov:net/http";
 *
 * throw new UnsupportedMediaTypeError();
 * ```
 */
export class UnsupportedMediaTypeError extends HTTPError {
  public constructor(message = "Unsupported Media Type", options?: Readonly<ErrorOptions>) {
    super(415, message, options);
    this.name = "UnsupportedMediaTypeError";
  }
}

/**
 * HTTP `422 Unprocessable Entity` error.
 *
 * @example
 * ```ts
 * import { UnprocessableEntityError } from "ttunlov:net/http";
 *
 * throw new UnprocessableEntityError("Invalid input");
 * ```
 */
export class UnprocessableEntityError extends HTTPError {
  public constructor(message = "Unprocessable Entity", options?: Readonly<ErrorOptions>) {
    super(422, message, options);
    this.name = "UnprocessableEntityError";
  }
}

/**
 * HTTP `429 Too Many Requests` error.
 *
 * @example
 * ```ts
 * import { TooManyRequestsError } from "ttunlov:net/http";
 *
 * throw new TooManyRequestsError();
 * ```
 */
export class TooManyRequestsError extends HTTPError {
  public constructor(message = "Too Many Requests", options?: Readonly<ErrorOptions>) {
    super(429, message, options);
    this.name = "TooManyRequestsError";
  }
}

/**
 * HTTP `500 Internal Server Error`.
 *
 * @example
 * ```ts
 * import { InternalServerError } from "ttunlov:net/http";
 *
 * throw new InternalServerError();
 * ```
 */
export class InternalServerError extends HTTPError {
  public constructor(message = "Internal Server Error", options?: Readonly<ErrorOptions>) {
    super(500, message, options);
    this.name = "InternalServerError";
  }
}

/**
 * HTTP `501 Not Implemented` error.
 *
 * @example
 * ```ts
 * import { NotImplementedError } from "ttunlov:net/http";
 *
 * throw new NotImplementedError();
 * ```
 */
export class NotImplementedError extends HTTPError {
  public constructor(message = "Not Implemented", options?: Readonly<ErrorOptions>) {
    super(501, message, options);
    this.name = "NotImplementedError";
  }
}

/**
 * HTTP `502 Bad Gateway` error.
 *
 * @example
 * ```ts
 * import { BadGatewayError } from "ttunlov:net/http";
 *
 * throw new BadGatewayError();
 * ```
 */
export class BadGatewayError extends HTTPError {
  public constructor(message = "Bad Gateway", options?: Readonly<ErrorOptions>) {
    super(502, message, options);
    this.name = "BadGatewayError";
  }
}

/**
 * HTTP `503 Service Unavailable` error.
 *
 * @example
 * ```ts
 * import { ServiceUnavailableError } from "ttunlov:net/http";
 *
 * throw new ServiceUnavailableError();
 * ```
 */
export class ServiceUnavailableError extends HTTPError {
  public constructor(message = "Service Unavailable", options?: Readonly<ErrorOptions>) {
    super(503, message, options);
    this.name = "ServiceUnavailableError";
  }
}

/**
 * HTTP `504 Gateway Timeout` error.
 *
 * @example
 * ```ts
 * import { GatewayTimeoutError } from "ttunlov:net/http";
 *
 * throw new GatewayTimeoutError();
 * ```
 */
export class GatewayTimeoutError extends HTTPError {
  public constructor(message = "Gateway Timeout", options?: Readonly<ErrorOptions>) {
    super(504, message, options);
    this.name = "GatewayTimeoutError";
  }
}
