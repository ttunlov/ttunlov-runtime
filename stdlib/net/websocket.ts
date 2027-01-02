/**
 * Upgrades HTTP/1.1 and HTTP/2 requests into Web `WebSocket` connections.
 *
 * @module ttunlov:net/websocket
 */
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import { encodeBytes } from "ttunlov:encoding/base64";

const WEBSOCKET_ACCEPT_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function computeWebSocketAcceptKey(secWebSocketKey: string): string {
  return encodeBytes(
    digestSync(DIGEST_ALGORITHMS.sha1, `${secWebSocketKey.trim()}${WEBSOCKET_ACCEPT_GUID}`),
  );
}

interface NetWebSocketClosureBridge {
  attachServerSocket(
    url: string,
    protocol: string,
    channel: Readonly<__TtunlovHostChannel>,
    socketId: number,
    registerHandle: (socketId: number, handle: unknown) => void,
  ): WebSocket;
  call(operation: string, payloadJSON: string): string;
  callBinary(
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ArrayBuffer;
  dispatchEvents(
    channel: Readonly<__TtunlovHostChannel>,
    socketMap: Readonly<ReadonlyMap<number, unknown>>,
  ): void;
  setWake(handler: () => void): void;
}

declare const $ttunlov_net_websocket_bridge: NetWebSocketClosureBridge;

/**
 * Thrown synchronously by `upgradeWebSocket()` if `request` is not a valid WebSocket handshake or
 * its body was already consumed.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"WebSocketUpgradeError"`.
 *
 * @example
 * ```ts
 * import { serve } from "ttunlov:net/http";
 * import { upgradeWebSocket, WebSocketUpgradeError } from "ttunlov:net/websocket";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest(request: Request): Response {
 *     try {
 *       const { response } = upgradeWebSocket(request);
 *       return response;
 *     } catch (error: unknown) {
 *       if (error instanceof WebSocketUpgradeError) {
 *         return new Response(`Upgrade rejected: ${error.message}`, { status: 426 });
 *       }
 *       throw error;
 *     }
 *   },
 * });
 *
 * const res = await fetch(`http://${server.hostname}:${server.port}/`);
 * console.log(`${res.status}: ${await res.text()}`);
 * ```
 */
export class WebSocketUpgradeError extends Error {
  /**
   * Creates a new `WebSocketUpgradeError`.
   *
   * @param message Upgrade failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "WebSocketUpgradeError";
  }
}

/**
 * Options for `upgradeWebSocket()`.
 *
 * @example
 * ```ts
 * import type { WebSocketUpgradeOptions } from "ttunlov:net/websocket";
 * import { serve } from "ttunlov:net/http";
 * import { upgradeWebSocket } from "ttunlov:net/websocket";
 *
 * const upgradeOptions: WebSocketUpgradeOptions = {
 *   protocol: "v1.echo",
 * };
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest(request: Request): Response {
 *     const { socket, response } = upgradeWebSocket(request, upgradeOptions);
 *     socket.addEventListener("open", () => {
 *       socket.send(`protocol:${socket.protocol}`);
 *     });
 *     return response;
 *   },
 * });
 *
 * console.log(`WebSocket endpoint ready at ws://${server.hostname}:${server.port}/`);
 * ```
 */
export interface WebSocketUpgradeOptions {
  /** Subprotocol echoed in `Sec-WebSocket-Protocol`. */
  readonly protocol?: string;
}

/**
 * Returned synchronously by `upgradeWebSocket()`.
 *
 * @example
 * ```ts
 * import type { WebSocketUpgradeResult } from "ttunlov:net/websocket";
 * import { serve } from "ttunlov:net/http";
 * import { upgradeWebSocket } from "ttunlov:net/websocket";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest(request: Request): Response {
 *     const result: WebSocketUpgradeResult = upgradeWebSocket(request);
 *     result.socket.addEventListener("message", (event: MessageEvent<unknown>) => {
 *       if (typeof event.data === "string") {
 *         result.socket.send(event.data);
 *       }
 *     });
 *     return result.response;
 *   },
 * });
 *
 * console.log(`Listening on ws://${server.hostname}:${server.port}`);
 * ```
 */
export interface WebSocketUpgradeResult {
  /** Handshake `Response` to return from `onRequest`. */
  readonly response: Response;
  /**
   * Server-side `WebSocket`. Transitions from `CONNECTING` to `OPEN` and fires `"open"` once
   * `response` is returned.
   */
  readonly socket: WebSocket;
}

interface HeaderPair {
  readonly name: string;
  readonly value: string;
}

interface UpgradeRPCResult {
  readonly headers: readonly HeaderPair[];
  readonly httpVersion: string;
  readonly protocol: string;
  readonly socketId: number;
  readonly status: number;
}

const websocketChannel = $ttunlov_create_host_channel($ttunlov_net_websocket_bridge, {
  defaultErrorName: "WebSocketUpgradeError",
  errorConstructors: { WebSocketUpgradeError },
});
const serverSockets = new Map<number, unknown>();

$ttunlov_net_websocket_bridge.setWake(() => {
  $ttunlov_net_websocket_bridge.dispatchEvents(websocketChannel, serverSockets);
});

/**
 * Upgrades an HTTP/1.1 or HTTP/2 `Request` into a server `WebSocket` and handshake `Response`.
 * Returning `response` from `onRequest` completes the handshake, sets `socket.readyState` to
 * `OPEN`, and dispatches `"open"`.
 *
 * @param request Handshake `Request` from `ttunlov:net/http` `onRequest`.
 * @param options Subprotocol selection.
 * @returns `{ response, socket }`.
 * @supports native
 * @throws `WebSocketUpgradeError` When `request` is invalid or its body was already consumed (thrown
 * synchronously).
 *
 * @example
 * ```ts
 * import { serve } from "ttunlov:net/http";
 * import { upgradeWebSocket, WebSocketUpgradeError } from "ttunlov:net/websocket";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest(request: Request): Response {
 *     const url = new URL(request.url);
 *     if (url.pathname !== "/ws") {
 *       return new Response("Not Found", { status: 404 });
 *     }
 *
 *     try {
 *       const { socket, response } = upgradeWebSocket(request, {
 *         protocol: "v1.echo",
 *       });
 *
 *       socket.addEventListener("open", () => {
 *         socket.send("ready");
 *       });
 *
 *       socket.addEventListener("message", (event: MessageEvent<unknown>) => {
 *         if (typeof event.data === "string") {
 *           socket.send(`echo:${event.data}`);
 *         }
 *       });
 *
 *       return response;
 *     } catch (error: unknown) {
 *       if (error instanceof WebSocketUpgradeError) {
 *         return new Response(error.message, { status: 426 });
 *       }
 *       throw error;
 *     }
 *   },
 * });
 *
 * const ws = new WebSocket(`ws://${server.hostname}:${server.port}/ws`, ["v1.echo"]);
 *
 * const { promise: completed, resolve } = Promise.withResolvers<void>();
 * ws.addEventListener("message", (event: MessageEvent<unknown>) => {
 *   if (event.data === "ready") {
 *     ws.send("ping");
 *   } else if (event.data === "echo:ping") {
 *     console.log("WebSocket round-trip complete");
 *     ws.close(1000, "done");
 *     resolve();
 *   }
 * });
 * await completed;
 * ```
 */
export function upgradeWebSocket(
  request: Request,
  options?: WebSocketUpgradeOptions,
): WebSocketUpgradeResult {
  const rawExchangeId: unknown = Reflect.get(request, Symbol.for("ttunlov.net.exchangeId"));
  const exchangeId = typeof rawExchangeId === "number" ? rawExchangeId : undefined;
  if (exchangeId === undefined) {
    throw new WebSocketUpgradeError("Request did not originate from ttunlov:net/http");
  }
  const payload: Record<string, unknown> = { exchangeId };
  if (options?.protocol !== undefined) {
    payload["protocol"] = options.protocol;
  }
  const secWebSocketKey = request.headers.get("sec-websocket-key");
  if (secWebSocketKey !== null && secWebSocketKey.trim().length > 0) {
    payload["acceptKey"] = computeWebSocketAcceptKey(secWebSocketKey);
  }

  const upgraded = websocketChannel.call<UpgradeRPCResult>("upgrade", payload);

  const responseHeaders = new Headers();
  for (let index = 0; index < upgraded.headers.length; index += 1) {
    const pair = upgraded.headers[index];
    if (pair !== undefined) {
      responseHeaders.append(pair.name, pair.value);
    }
  }

  const socket = $ttunlov_net_websocket_bridge.attachServerSocket(
    request.url,
    upgraded.protocol,
    websocketChannel,
    upgraded.socketId,
    (socketId, handle) => {
      serverSockets.set(socketId, handle);
    },
  );

  const response = new Response(null, {
    status: upgraded.status,
    headers: responseHeaders,
  });
  return { response, socket };
}
