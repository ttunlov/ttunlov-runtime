/**
 * Upgrades HTTP/3 requests into Web `WebTransport` sessions.
 *
 * @module ttunlov:net/webtransport
 */

interface NetWebTransportClosureBridge {
  attachServerTransport(
    channel: Readonly<__TtunlovHostChannel>,
    transportId: number,
    maxDatagramSize: number,
    registerHandle: (transportId: number, handle: unknown) => void,
  ): WebTransport;
  call(operation: string, payloadJSON: string): string;
  callBinary(
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ArrayBuffer;
  dispatchEvents(
    channel: Readonly<__TtunlovHostChannel>,
    transportMap: Readonly<ReadonlyMap<number, unknown>>,
  ): void;
  setWake(handler: () => void): void;
}

declare const $ttunlov_net_webtransport_bridge: NetWebTransportClosureBridge;

/**
 * Thrown synchronously by `upgradeWebTransport()` if `request` did not arrive over an HTTP/3
 * Extended `CONNECT` WebTransport stream.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"WebTransportUpgradeError"`.
 *
 * @example
 * ```ts
 * import { serve } from "ttunlov:net/http";
 * import { upgradeWebTransport, WebTransportUpgradeError } from "ttunlov:net/webtransport";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onRequest(request: Request): Response {
 *     try {
 *       const { response } = upgradeWebTransport(request);
 *       return response;
 *     } catch (error: unknown) {
 *       if (error instanceof WebTransportUpgradeError) {
 *         return new Response(`WebTransport required: ${error.message}`, { status: 400 });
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
export class WebTransportUpgradeError extends Error {
  /**
   * Creates a new `WebTransportUpgradeError`.
   *
   * @param message Upgrade failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "WebTransportUpgradeError";
  }
}

/**
 * Returned synchronously by `upgradeWebTransport()`.
 *
 * @example
 * ```ts
 * import type { TLSServerOptions } from "ttunlov:net/tls";
 * import type { WebTransportUpgradeResult } from "ttunlov:net/webtransport";
 * import { readText } from "ttunlov:io/filesystem";
 * import { serve } from "ttunlov:net/http";
 * import { upgradeWebTransport } from "ttunlov:net/webtransport";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const [certPEM, keyPEM] = await Promise.all([
 *   readText(join(APPLICATION_DIRECTORIES.config, "cert.pem")),
 *   readText(join(APPLICATION_DIRECTORIES.config, "key.pem")),
 * ]);
 * const tls: TLSServerOptions = {
 *   certPEM,
 *   keyPEM,
 * };
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   tls,
 *   onRequest(request: Request): Response {
 *     const result: WebTransportUpgradeResult = upgradeWebTransport(request);
 *     result.session.ready
 *       .then(() => {
 *         console.log("WebTransport session ready");
 *       })
 *       .catch(() => {});
 *     return result.response;
 *   },
 * });
 *
 * console.log(`WebTransport server on https://${server.hostname}:${server.port}`);
 * ```
 */
export interface WebTransportUpgradeResult {
  /** `200 OK` acceptance `Response` to return from `onRequest`. */
  readonly response: Response;
  /**
   * Server-side `WebTransport` session (bidirectional/unidirectional streams and datagrams).
   * `session.ready` resolves once `response` is returned.
   */
  readonly session: WebTransport;
}

interface UpgradeRPCResult {
  readonly maxDatagramSize: number;
  readonly status: number;
  readonly transportId: number;
}

const webtransportChannel = $ttunlov_create_host_channel($ttunlov_net_webtransport_bridge, {
  defaultErrorName: "WebTransportUpgradeError",
  errorConstructors: { WebTransportUpgradeError },
});
const serverTransports = new Map<number, unknown>();

$ttunlov_net_webtransport_bridge.setWake(() => {
  $ttunlov_net_webtransport_bridge.dispatchEvents(webtransportChannel, serverTransports);
});

/**
 * Upgrades an HTTP/3 Extended `CONNECT` (`:protocol: webtransport`) `Request` into a `WebTransport`
 * session and `200 OK` `Response`. `session.ready` resolves once `response` is returned from
 * `onRequest`.
 *
 * @param request Incoming HTTP/3 Extended `CONNECT` `Request` on a TLS-enabled `ttunlov:net/http`
 * server.
 * @returns `{ response, session }`.
 * @supports native
 * @throws `WebTransportUpgradeError` When `request` is not an HTTP/3 Extended `CONNECT`
 * WebTransport stream (thrown synchronously).
 *
 * @example
 * ```ts
 * import type { TLSServerOptions } from "ttunlov:net/tls";
 * import { readText } from "ttunlov:io/filesystem";
 * import { serve } from "ttunlov:net/http";
 * import { upgradeWebTransport, WebTransportUpgradeError } from "ttunlov:net/webtransport";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * async function loadServerTLS(): Promise<TLSServerOptions> {
 *   const [certPEM, keyPEM] = await Promise.all([
 *     readText(join(APPLICATION_DIRECTORIES.config, "cert.pem")),
 *     readText(join(APPLICATION_DIRECTORIES.config, "key.pem")),
 *   ]);
 *   return { certPEM, keyPEM };
 * }
 *
 * async function runSession(session: WebTransport): Promise<void> {
 *   await session.ready;
 *
 *   async function pumpDatagrams(): Promise<void> {
 *     const reader = session.datagrams.readable.getReader();
 *     const writer = session.datagrams.writable.getWriter();
 *     try {
 *       while (true) {
 *         const { value, done } = await reader.read();
 *         if (done) {
 *           break;
 *         }
 *         await writer.write(value);
 *       }
 *     } finally {
 *       reader.releaseLock();
 *       writer.releaseLock();
 *     }
 *   }
 *
 *   async function pumpBiStreams(): Promise<void> {
 *     const reader = session.incomingBidirectionalStreams.getReader();
 *     try {
 *       while (true) {
 *         const { value: stream, done } = await reader.read();
 *         if (done) {
 *           break;
 *         }
 *         stream.readable.pipeTo(stream.writable).catch(() => {});
 *       }
 *     } finally {
 *       reader.releaseLock();
 *     }
 *   }
 *
 *   await Promise.race([Promise.all([pumpDatagrams(), pumpBiStreams()]), session.closed]);
 * }
 *
 * const tls = await loadServerTLS();
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   port: 8443,
 *   tls,
 *   onRequest(request: Request): Response {
 *     const url = new URL(request.url);
 *     if (url.pathname === "/wt") {
 *       try {
 *         const { session, response } = upgradeWebTransport(request);
 *         runSession(session).catch((error: unknown) => {
 *           console.error("WebTransport session error:", error);
 *         });
 *         return response;
 *       } catch (error: unknown) {
 *         if (error instanceof WebTransportUpgradeError) {
 *           return new Response(error.message, { status: 400 });
 *         }
 *         throw error;
 *       }
 *     }
 *     return new Response("Not Found", { status: 404 });
 *   },
 * });
 *
 * console.log(`WebTransport listening on https://${server.hostname}:${server.port}/wt`);
 * ```
 */
export function upgradeWebTransport(request: Request): WebTransportUpgradeResult {
  const rawExchangeId: unknown = Reflect.get(request, Symbol.for("ttunlov.net.exchangeId"));
  const exchangeId = typeof rawExchangeId === "number" ? rawExchangeId : undefined;
  if (exchangeId === undefined) {
    throw new WebTransportUpgradeError("Request did not originate from ttunlov:net/http");
  }

  const upgraded = webtransportChannel.call<UpgradeRPCResult>("upgrade", { exchangeId });

  const session = $ttunlov_net_webtransport_bridge.attachServerTransport(
    webtransportChannel,
    upgraded.transportId,
    upgraded.maxDatagramSize,
    (transportId, handle) => {
      serverTransports.set(transportId, handle);
    },
  );

  const response = new Response(null, { status: upgraded.status });
  Object.defineProperty(response, Symbol.for("ttunlov.net.skipRespond"), {
    value: true,
    enumerable: false,
    configurable: false,
  });

  return { response, session };
}
