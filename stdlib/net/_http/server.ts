/**
 * Native host HTTP/1.1, HTTP/2, and HTTP/3 server bridge for `ttunlov:net/http`.
 *
 * @module ttunlov:net/_http/server
 * @internal
 */
import type { TLSServerOptions } from "ttunlov:net/tls";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { isStringPairTuple } from "ttunlov:shared/_values/guards";
import { HTTPBindError } from "ttunlov:net/_http/types";
import { TLSError } from "ttunlov:net/tls";

declare const $ttunlov_net_http_bridge: __TtunlovHostChannelBridge;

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
 * await using server: HTTPServer = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest() { return new Response("hello"); },
 * });
 * console.log(`Listening at http://${server.hostname}:${server.port}`);
 * const res = await fetch(`http://${server.hostname}:${server.port}/`);
 * console.log(await res.text());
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

const serverHandlers = new Map<number, HTTPRequestHandler>();
let cachedHTTPChannel: __TtunlovHostChannel | undefined;

function getHTTPChannel(): __TtunlovHostChannel {
  if (cachedHTTPChannel === undefined) {
    // Defer channel creation and event subscription until serve() runs so importing
    // ttunlov:net/http for pure types or helpers never touches the host bridge.
    const channel = $ttunlov_create_host_channel($ttunlov_net_http_bridge, {
      defaultErrorName: "HTTPBindError",
      errorConstructors: { HTTPBindError, TLSError },
      autoSettleRequests: true,
    });
    channel.onEvents<HTTPEventRecord>((eventRecord) => {
      if (eventRecord.type === "incoming_request" && eventRecord.serverId !== undefined) {
        const handler = serverHandlers.get(eventRecord.serverId);
        if (handler !== undefined) {
          void handleIncomingRequest(channel, handler, eventRecord);
        }
      }
    });
    cachedHTTPChannel = channel;
  }
  return cachedHTTPChannel;
}

function serializeResponseHeaders(headers: Headers): readonly HTTPHeaderPair[] {
  const pairs: HTTPHeaderPair[] = [];
  const rawHeaders: unknown = headers;
  if (typeof rawHeaders === "object" && rawHeaders !== null) {
    const internalEntries: unknown = Reflect.get(rawHeaders, "headerEntries");
    if (Array.isArray(internalEntries)) {
      for (const pair of internalEntries) {
        if (isStringPairTuple(pair)) {
          pairs.push({ name: pair[0], value: pair[1] });
        }
      }
      return pairs;
    }
  }
  headers.forEach((value, key) => {
    pairs.push({ name: key, value });
  });
  return pairs;
}

function buildIncomingRequest(
  httpChannel: Readonly<__TtunlovHostChannel>,
  exchangeId: number,
  eventRecord: HTTPEventRecord,
): Request {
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
    ? $ttunlov_create_binary_readable_stream(httpChannel, "read_request_chunk", { exchangeId })
    : null;

  const request = new Request(eventRecord.url ?? "http://127.0.0.1/", {
    method,
    headers: requestHeaders,
    body: requestBody,
  });
  Object.defineProperty(request, Symbol.for("ttunlov.net.exchangeId"), {
    value: exchangeId,
    enumerable: false,
    configurable: false,
  });
  return request;
}

async function pumpResponseChunks(
  httpChannel: Readonly<__TtunlovHostChannel>,
  exchangeId: number,
  responseBody: ReadableStream<Uint8Array>,
): Promise<void> {
  const reader = responseBody.getReader();
  async function readNextChunk(): Promise<void> {
    const step = await reader.read();
    if (step.done) {
      return;
    }
    if (step.value !== undefined && step.value.byteLength > 0) {
      httpChannel.callBinary("respond_chunk", { exchangeId }, step.value);
    }
    await readNextChunk();
  }
  try {
    await readNextChunk();
  } finally {
    reader.releaseLock();
  }
}

async function handleIncomingRequest(
  httpChannel: Readonly<__TtunlovHostChannel>,
  handler: HTTPRequestHandler,
  eventRecord: HTTPEventRecord,
): Promise<void> {
  const exchangeId = eventRecord.exchangeId;
  if (exchangeId === undefined) {
    return;
  }
  const request = buildIncomingRequest(httpChannel, exchangeId, eventRecord);

  let response: Response;
  try {
    response = await handler(request);
  } catch (handlerError: unknown) {
    if (typeof reportError === "function") {
      reportError(handlerError);
    }
    response = new Response("Internal Server Error", { status: 500 });
  }

  if (Reflect.get(response, Symbol.for("ttunlov.net.skipRespond")) === true) {
    return;
  }

  const responseHeaders = serializeResponseHeaders(response.headers);
  const responseBody = response.body;
  httpChannel.call("respond_start", {
    exchangeId,
    status: response.status,
    headers: responseHeaders,
    endBody: responseBody === null,
  });
  if (responseBody === null) {
    return;
  }

  try {
    await pumpResponseChunks(httpChannel, exchangeId, responseBody);
  } finally {
    httpChannel.call("respond_end", { exchangeId });
  }
}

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
  const httpChannel = getHTTPChannel();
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
  const serverDisposable = $ttunlov_create_disposable((): void => {
    serverHandlers.delete(serverId);
    httpChannel.call("close_server", { serverId });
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
    ...(options.tls === undefined ? {} : { tls: options.tls }),
    [Symbol.asyncDispose](): Promise<void> {
      serverDisposable[Symbol.dispose]();
      return Promise.resolve();
    },
  };
}
