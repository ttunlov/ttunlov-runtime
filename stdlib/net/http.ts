/* oxlint-disable max-lines, max-classes-per-file */
/**
 * `ttunlov:net/http`: Serves HTTP/1.1, HTTP/2, and HTTP/3 requests using Web `Request` and `Response` objects.
 */
import type { TLSServerOptions } from "ttunlov:net/tls";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { TLSError } from "ttunlov:net/tls";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_net_http_bridge: __TtunlovHostChannelBridge;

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
  constructor(message?: string, options?: ErrorOptions) {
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
  headers?: HeadersInit,
): Response {
  const locationValue = location instanceof URL ? location.href : location;
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Location", locationValue);
  return new Response(null, {
    headers: responseHeaders,
    status,
  });
}

/**
 * Throwable HTTP redirect control-flow signal. Useful inside Svelte views,
 * layouts, or nested request helpers where returning a `Response` directly is
 * not possible. Automatically intercepted by `createWebApp()`, `defineView()`,
 * and `ttunlov:webapp/rpc` (bypassing error boundaries).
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
    headers?: HeadersInit,
  ) {
    const locationValue = location instanceof URL ? location.href : location;
    super(`Redirect (${status}) -> ${locationValue}`);
    this.name = "HTTPRedirect";
    this.location = locationValue;
    this.status = status;
    this.headers = new Headers(headers);
  }

  /** Converts this redirect signal into a standard `Response`. */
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

  public constructor(status: number, message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "HTTPError";
    this.status = status;
  }

  /** Converts this HTTP error into a plain-text `Response` with `this.status`. */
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
  public constructor(message = "Bad Request", options?: ErrorOptions) {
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
  public constructor(message = "Unauthorized", options?: ErrorOptions) {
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
  public constructor(message = "Forbidden", options?: ErrorOptions) {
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
  public constructor(message = "Not Found", options?: ErrorOptions) {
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
  public constructor(message = "Method Not Allowed", options?: ErrorOptions) {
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
  public constructor(message = "Conflict", options?: ErrorOptions) {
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
  public constructor(message = "Gone", options?: ErrorOptions) {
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
  public constructor(message = "Payload Too Large", options?: ErrorOptions) {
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
  public constructor(message = "Unsupported Media Type", options?: ErrorOptions) {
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
  public constructor(message = "Unprocessable Entity", options?: ErrorOptions) {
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
  public constructor(message = "Too Many Requests", options?: ErrorOptions) {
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
  public constructor(message = "Internal Server Error", options?: ErrorOptions) {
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
  public constructor(message = "Not Implemented", options?: ErrorOptions) {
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
  public constructor(message = "Bad Gateway", options?: ErrorOptions) {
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
  public constructor(message = "Service Unavailable", options?: ErrorOptions) {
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
  public constructor(message = "Gateway Timeout", options?: ErrorOptions) {
    super(504, message, options);
    this.name = "GatewayTimeoutError";
  }
}

/**
 * Options for `serve()`.
 *
 * @example
 * ```ts
 * import type { HTTPServeOptions } from "ttunlov:net/http";
 * import { serve } from "ttunlov:net/http";
 *
 * const options: HTTPServeOptions = {
 *   hostname: "127.0.0.1",
 *   port: 0,
 *   onRequest(request: Request): Response {
 *     const url = new URL(request.url);
 *     return Response.json({ path: url.pathname });
 *   },
 * };
 *
 * await using server = await serve(options);
 * const res = await fetch(`http://${server.hostname}:${server.port}/health`);
 * console.log(await res.text());
 * ```
 */
export interface HTTPServeOptions {
  /**
   * Bind IP or hostname (IPv4, IPv6, or DNS).
   *
   * @default "127.0.0.1"
   */
  readonly hostname?: string;
  /** Incoming request callback. */
  readonly onRequest: HTTPRequestHandler;
  /**
   * Bind port (`0` for ephemeral).
   *
   * @default 0
   */
  readonly port?: number;
  /**
   * Certificate and key (`TLSServerOptions` from `ttunlov:net/tls`). When omitted, serves
   * plaintext HTTP/1.1 and `h2c`. When provided, serves TLS HTTP/1.1, `h2`, and `h3` on the same
   * port.
   */
  readonly tls?: TLSServerOptions;
}

/**
 * Active server handle from `serve()`. Keeps the event loop alive until `[Symbol.asyncDispose]()`
 * is awaited.
 *
 * Inherited properties and methods:
 * - `onRequest`: Handler from `options`.
 * - `tls`: Optional `TLSServerOptions` (from `ttunlov:net/tls`) config from `options`.
 * - `[Symbol.asyncDispose]()`: Stops accepting connections and releases sockets.
 *
 * @example
 * ```ts
 * import type { HTTPServer } from "ttunlov:net/http";
 * import { serve } from "ttunlov:net/http";
 *
 * const server: HTTPServer = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest() { return new Response("hello"); },
 * });
 *
 * try {
 *   console.log(`Listening at http://${server.hostname}:${server.port}`);
 *   const res = await fetch(`http://${server.hostname}:${server.port}/`);
 *   console.log(await res.text());
 * } finally {
 *   await server[Symbol.asyncDispose]();
 * }
 * ```
 */
export interface HTTPServer extends Omit<HTTPServeOptions, "hostname" | "port">, AsyncDisposable {
  /** Bound hostname or IP. */
  readonly hostname: string;
  /** Bound port (never `0`). */
  readonly port: number;
}

/**
 * Invoked per request. Thrown errors and rejections are reported via `reportError()` and return
 * `500 Internal Server Error`.
 *
 * @param request Incoming Web `Request`.
 * @returns Response to send.
 *
 * @example
 * ```ts
 * import type { HTTPRequestHandler } from "ttunlov:net/http";
 * import { serve } from "ttunlov:net/http";
 *
 * async function handleRequest(request: Request): Promise<Response> {
 *   const body = await request.text();
 *   return new Response(body.toUpperCase(), {
 *     status: 200,
 *     headers: { "content-type": "text/plain; charset=utf-8" },
 *   });
 * }
 *
 * const handler: HTTPRequestHandler = handleRequest;
 *
 * await using server = await serve({ onRequest: handler });
 * const response = await fetch(`http://${server.hostname}:${server.port}/`, {
 *   method: "POST",
 *   body: "ping",
 * });
 * console.log(await response.text());
 * ```
 */
export type HTTPRequestHandler = (request: Request) => Response | Promise<Response>;

interface HTTPHeaderPair {
  readonly name: string;
  readonly value: string;
}

interface HTTPEventRecord {
  readonly done?: boolean;
  readonly exchangeId?: number;
  readonly hasUpgrade?: boolean;
  readonly headers?: readonly HTTPHeaderPair[];
  readonly hex?: string;
  readonly hostname?: string;
  readonly method?: string;
  readonly port?: number;
  readonly protocol?: string;
  readonly requestId?: number;
  readonly serverId?: number;
  readonly tls?: boolean;
  readonly type: string;
  readonly url?: string;
}

const httpChannel = __ttunlov_create_host_channel(__ttunlov_net_http_bridge, {
  defaultErrorName: "HTTPBindError",
  errorConstructors: { HTTPBindError, TLSError },
  autoSettleRequests: true,
});
const serverHandlers = new Map<number, HTTPRequestHandler>();

function serializeResponseHeaders(headers: Headers): readonly HTTPHeaderPair[] {
  const pairs: HTTPHeaderPair[] = [];
  const rawHeaders = headers as unknown as {
    readonly headerEntries?: readonly (readonly [string, string])[];
  };
  const internalEntries = rawHeaders.headerEntries;
  if (Array.isArray(internalEntries)) {
    for (let index = 0; index < internalEntries.length; index += 1) {
      const pair = internalEntries[index];
      if (pair !== undefined) {
        pairs.push({ name: pair[0], value: pair[1] });
      }
    }
    return pairs;
  }
  headers.forEach((value, key) => {
    pairs.push({ name: key, value });
  });
  return pairs;
}

function buildIncomingRequest(exchangeId: number, eventRecord: HTTPEventRecord): Request {
  const method = eventRecord.method ?? "GET";
  const requestHeaders = new Headers();
  const headerList = eventRecord.headers ?? [];
  for (let index = 0; index < headerList.length; index += 1) {
    const pair = headerList[index];
    if (pair !== undefined) {
      requestHeaders.append(pair.name, pair.value);
    }
  }

  const hasBody = method !== "GET" && method !== "HEAD";
  const requestBody = hasBody
    ? __ttunlov_create_binary_readable_stream(httpChannel, "read_request_chunk", { exchangeId })
    : null;

  const request = new Request(eventRecord.url ?? "http://127.0.0.1/", {
    method,
    headers: requestHeaders,
    body: requestBody,
  });
  Object.defineProperty(request, "__ttunlovExchangeId", {
    value: exchangeId,
    enumerable: false,
    configurable: false,
  });
  return request;
}

async function pumpResponseChunks(
  exchangeId: number,
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<void> {
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop
    const step = await reader.read();
    if (step.done) {
      return;
    }
    if (step.value !== undefined && step.value.byteLength > 0) {
      httpChannel.callBinary("respond_chunk", { exchangeId }, step.value);
    }
  }
}

async function handleIncomingRequest(
  handler: HTTPRequestHandler,
  eventRecord: HTTPEventRecord,
): Promise<void> {
  const exchangeId = eventRecord.exchangeId;
  if (exchangeId === undefined) {
    return;
  }
  const request = buildIncomingRequest(exchangeId, eventRecord);

  let response: Response;
  try {
    response = await handler(request);
  } catch (handlerError: unknown) {
    if (typeof reportError === "function") {
      reportError(handlerError);
    }
    response = new Response("Internal Server Error", { status: 500 });
  }

  // oxlint-disable-next-line no-underscore-dangle
  if (
    (response as unknown as { readonly __ttunlovSkipRespond?: boolean }).__ttunlovSkipRespond ===
    true
  ) {
    return;
  }

  const responseHeaders = serializeResponseHeaders(response.headers);
  const responseBody = response.body;
  httpChannel.call<unknown>("respond_start", {
    exchangeId,
    status: response.status,
    headers: responseHeaders,
    endBody: responseBody === null,
  });
  if (responseBody === null) {
    return;
  }

  const reader = responseBody.getReader();
  try {
    await pumpResponseChunks(exchangeId, reader);
  } finally {
    reader.releaseLock();
    httpChannel.call<unknown>("respond_end", { exchangeId });
  }
}

httpChannel.onEvents<HTTPEventRecord>((eventRecord) => {
  if (eventRecord.type === "incoming_request" && eventRecord.serverId !== undefined) {
    const handler = serverHandlers.get(eventRecord.serverId);
    if (handler !== undefined) {
      void handleIncomingRequest(handler, eventRecord);
    }
  }
});

/**
 * Binds an HTTP server on `(options.hostname ?? "127.0.0.1", options.port ?? 0)`.
 *
 * - **Plaintext (`options.tls` omitted):** TCP listener serving HTTP/1.1 and `h2c`.
 * - **TLS + HTTP/3 (`options.tls` provided):** Co-binds TCP (HTTP/1.1, `h2` via ALPN unless
 *   overridden by `tls.alpnProtocols`) and UDP (`h3`) on the same port. When `port` is `0`/omitted,
 *   TCP binds first and UDP reuses that port. HTTP/1.1 and HTTP/2 responses include
 *   `Alt-Svc: h3=":<port>"; ma=86400` unless already set.
 *
 * @param options Bind address, optional TLS config, and request handler.
 * @returns Resolves to an active `HTTPServer` once sockets are listening.
 * @supports native
 * @throws `HTTPBindError` When TCP or UDP binding fails.
 * @throws `TLSError` When `options.tls` PEM credentials are invalid (from `ttunlov:net/tls`).
 *
 * @example
 * ```ts
 * import { HTTPBindError, serve } from "ttunlov:net/http";
 *
 * try {
 *   await using server = await serve({
 *     hostname: "127.0.0.1",
 *     async onRequest(request: Request): Promise<Response> {
 *       const url = new URL(request.url);
 *       if (request.method === "GET" && url.pathname === "/status") {
 *         return Response.json({ ok: true });
 *       }
 *       return new Response("Not Found", { status: 404 });
 *     },
 *   });
 *
 *   const res = await fetch(`http://${server.hostname}:${server.port}/status`);
 *   console.log(await res.text());
 * } catch (error: unknown) {
 *   if (error instanceof HTTPBindError) {
 *     console.error(`Failed to bind HTTP server: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export async function serve(options: HTTPServeOptions): Promise<HTTPServer> {
  const resultEvent = await httpChannel.request<HTTPEventRecord>("serve", {
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
    tls: options.tls,
  });
  const serverId = resultEvent.serverId;
  if (serverId === undefined) {
    throw new HTTPBindError("Missing serverId in HTTP serve response");
  }
  const boundHostname = resultEvent.hostname ?? "127.0.0.1";
  const boundPort = resultEvent.port ?? 0;
  serverHandlers.set(serverId, options.onRequest);
  const serverDisposable = __ttunlov_create_disposable((): void => {
    serverHandlers.delete(serverId);
    httpChannel.call<unknown>("close_server", { serverId });
  });

  return {
    get disposed(): boolean {
      return serverDisposable.disposed;
    },
    get hostname(): string {
      return boundHostname;
    },
    get port(): number {
      return boundPort;
    },
    onRequest: options.onRequest,
    tls: options.tls,
    [Symbol.asyncDispose](): Promise<void> {
      serverDisposable[Symbol.dispose]();
      return Promise.resolve();
    },
  };
}
