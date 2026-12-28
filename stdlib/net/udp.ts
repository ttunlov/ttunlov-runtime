/* oxlint-disable max-lines, max-classes-per-file */
/**
 * `ttunlov:net/udp`: Creates bound and peer-connected UDP datagram sockets.
 */
import type { AsyncDisposable } from "ttunlov:shared/types";
import { decodeBytes } from "ttunlov:encoding/hex";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_net_udp_bridge: __TtunlovHostChannelBridge;

/**
 * Rejected by `serve()` or `connect()` when binding the UDP socket fails.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"UDPBindError"`.
 *
 * @example
 * ```ts
 * import { serve, UDPBindError } from "ttunlov:net/udp";
 *
 * await using first = await serve({
 *   hostname: "127.0.0.1",
 *   onDatagram() {},
 * });
 *
 * try {
 *   await using second = await serve({
 *     hostname: "127.0.0.1",
 *     port: first.port,
 *     onDatagram() {},
 *   });
 *   console.log(`Bound unexpectedly on ${second.port}`);
 * } catch (error: unknown) {
 *   if (error instanceof UDPBindError) {
 *     console.log(`Caught ${error.name} on port ${first.port}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class UDPBindError extends Error {
  /**
   * Creates a new `UDPBindError`.
   *
   * @param message Bind failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UDPBindError";
  }
}

/**
 * Rejected by `send()` on `UDPServer` or `UDPConnection` when transmission
 * fails (e.g., payload exceeds OS max datagram size or hostname fails to
 * resolve).
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"UDPSendError"`.
 *
 * @example
 * ```ts
 * import { serve, UDPSendError } from "ttunlov:net/udp";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onDatagram() {},
 * });
 *
 * try {
 *   const oversized = new Uint8Array(128 * 1024);
 *   await server.send(oversized, { hostname: "127.0.0.1", port: server.port });
 * } catch (error: unknown) {
 *   if (error instanceof UDPSendError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class UDPSendError extends Error {
  /**
   * Creates a new `UDPSendError`.
   *
   * @param message Send failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UDPSendError";
  }
}

/**
 * Network endpoint address identifying a UDP peer.
 *
 * @example
 * ```ts
 * import type { UDPAddress } from "ttunlov:net/udp";
 * import { serve } from "ttunlov:net/udp";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onDatagram() {},
 * });
 *
 * const target: UDPAddress = {
 *   hostname: server.hostname,
 *   port: server.port,
 * };
 *
 * await server.send(new TextEncoder().encode("self-ping"), target);
 * ```
 */
export interface UDPAddress {
  /** IP address or hostname. */
  readonly hostname: string;
  /** UDP port number. */
  readonly port: number;
}

/**
 * Active peer-filtered socket from `connect()`. Keeps the event loop alive
 * until `[Symbol.asyncDispose]()` is awaited, which closes the socket and
 * releases resources.
 *
 * @example
 * ```ts
 * import type { UDPConnection } from "ttunlov:net/udp";
 * import { connect, serve } from "ttunlov:net/udp";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   async onDatagram(datagram) {
 *     await server.send(datagram.data, datagram.remoteAddress);
 *   },
 * });
 *
 * await using client: UDPConnection = await connect({
 *   hostname: server.hostname,
 *   port: server.port,
 * });
 * await client.send(new TextEncoder().encode("ping"));
 * console.log(`Connected UDP ${client.localPort} -> ${client.remotePort}`);
 * ```
 */
export interface UDPConnection extends AsyncDisposable {
  /** Local bound IP or hostname. */
  readonly localHostname: string;
  /** Local UDP port. */
  readonly localPort: number;
  /** Connected peer IP or hostname. */
  readonly remoteHostname: string;
  /** Connected peer UDP port. */
  readonly remotePort: number;
  /**
   * Sends a datagram to the connected peer.
   *
   * @param data Datagram payload bytes to transmit.
   * @returns Resolves when the datagram has been handed to the OS socket.
   * @throws `UDPSendError` When transmission fails.
   */
  send(data: Uint8Array): Promise<void>;
}

/**
 * Options for `connect()`.
 *
 * @example
 * ```ts
 * import type { UDPConnectOptions, UDPDatagram } from "ttunlov:net/udp";
 * import { connect, serve } from "ttunlov:net/udp";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   async onDatagram(d: UDPDatagram) {
 *     await server.send(d.data, d.remoteAddress);
 *   },
 * });
 *
 * const { promise, resolve } = Promise.withResolvers<string>();
 * const options: UDPConnectOptions = {
 *   hostname: server.hostname,
 *   port: server.port,
 *   onDatagram(d: UDPDatagram) {
 *     resolve(new TextDecoder().decode(d.data));
 *   },
 * };
 *
 * await using client = await connect(options);
 * await client.send(new TextEncoder().encode("hello"));
 * console.log(await promise);
 * ```
 */
export interface UDPConnectOptions {
  /** Target hostname or IP. */
  readonly hostname: string;
  /** Handler for datagrams from the connected peer. */
  readonly onDatagram?: UDPDatagramHandler;
  /** Target UDP port. */
  readonly port: number;
}

/**
 * Datagram payload and sender metadata delivered to `UDPDatagramHandler`.
 *
 * @example
 * ```ts
 * import type { UDPDatagram } from "ttunlov:net/udp";
 * import { serve } from "ttunlov:net/udp";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onDatagram(datagram: UDPDatagram) {
 *     console.log(
 *       `Received ${datagram.data.byteLength} bytes from ${datagram.remoteAddress.hostname}:${datagram.remoteAddress.port}`,
 *     );
 *   },
 * });
 *
 * console.log(`UDP listener on ${server.hostname}:${server.port}`);
 * ```
 */
export interface UDPDatagram {
  /** Received datagram bytes. */
  readonly data: Uint8Array;
  /** Source IP/hostname and port of the sender. */
  readonly remoteAddress: UDPAddress;
}

/**
 * Options for `serve()`.
 *
 * @example
 * ```ts
 * import type { UDPDatagram, UDPServeOptions } from "ttunlov:net/udp";
 * import { serve } from "ttunlov:net/udp";
 *
 * const options: UDPServeOptions = {
 *   hostname: "127.0.0.1",
 *   port: 0,
 *   onDatagram(datagram: UDPDatagram) {
 *     console.log(`Datagram from ${datagram.remoteAddress.port}`);
 *   },
 * };
 *
 * await using server = await serve(options);
 * console.log(`Bound UDP server on ${server.hostname}:${server.port}`);
 * ```
 */
export interface UDPServeOptions {
  /**
   * Bind IP or hostname.
   *
   * @default "127.0.0.1"
   */
  readonly hostname?: string;
  /** Incoming datagram callback. */
  readonly onDatagram: UDPDatagramHandler;
  /**
   * Bind UDP port (`0` for ephemeral).
   *
   * @default 0
   */
  readonly port?: number;
}

/**
 * Active unconnected socket from `serve()`. Keeps the event loop alive until
 * `[Symbol.asyncDispose]()` is awaited, which closes the socket and stops
 * receiving.
 *
 * Inherited properties from `UDPServeOptions`:
 * - `onDatagram`: Handler from `options`.
 *
 * @example
 * ```ts
 * import type { UDPServer } from "ttunlov:net/udp";
 * import { serve } from "ttunlov:net/udp";
 *
 * const server: UDPServer = await serve({
 *   hostname: "127.0.0.1",
 *   onDatagram() {},
 * });
 *
 * try {
 *   console.log(`UDP server on ${server.hostname}:${server.port}`);
 * } finally {
 *   await server[Symbol.asyncDispose]();
 * }
 * ```
 */
export interface UDPServer extends Omit<UDPServeOptions, "hostname" | "port">, AsyncDisposable {
  /** Bound hostname or IP. */
  readonly hostname: string;
  /** Bound UDP port (never `0`). */
  readonly port: number;
  /**
   * Sends a datagram to `target`.
   *
   * @param data Datagram payload bytes to transmit.
   * @param target Destination `UDPAddress` endpoint.
   * @returns Resolves when the datagram has been handed to the OS socket.
   * @throws `UDPSendError` When transmission fails.
   */
  send(data: Uint8Array, target: UDPAddress): Promise<void>;
}

/**
 * Callback invoked for each received UDP datagram.
 *
 * @param datagram Received `UDPDatagram` payload and sender address.
 * @returns `void` or a `Promise<void>` that resolves when handling completes.
 *
 * @example
 * ```ts
 * import type { UDPDatagram, UDPDatagramHandler } from "ttunlov:net/udp";
 * import { serve } from "ttunlov:net/udp";
 *
 * function logDatagram(datagram: UDPDatagram): void {
 *   console.log(`Got ${datagram.data.byteLength} bytes from ${datagram.remoteAddress.hostname}`);
 * }
 *
 * const handler: UDPDatagramHandler = logDatagram;
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onDatagram: handler,
 * });
 * console.log(`Listening on ${server.port}`);
 * ```
 */
export type UDPDatagramHandler = (datagram: UDPDatagram) => void | Promise<void>;

interface UDPEventRecord {
  readonly hex?: string;
  readonly hostname?: string;
  readonly localHostname?: string;
  readonly localPort?: number;
  readonly port?: number;
  readonly remoteHostname?: string;
  readonly remotePort?: number;
  readonly requestId?: number;
  readonly socketId?: number;
  readonly type: string;
}

const udpChannel = __ttunlov_create_host_channel(__ttunlov_net_udp_bridge, {
  defaultErrorName: "Error",
  errorConstructors: { UDPBindError, UDPSendError },
  autoSettleRequests: true,
});
const datagramHandlers = new Map<number, UDPDatagramHandler>();

async function sendUDPBinary(
  payload: Readonly<Record<string, unknown>>,
  data: Uint8Array,
): Promise<void> {
  const bytes = __ttunlov_bytes_from_source(data);
  await udpChannel.requestBinary<UDPEventRecord>("send", payload, bytes);
}

udpChannel.onEvents<UDPEventRecord>((eventRecord) => {
  if (eventRecord.type === "datagram" && eventRecord.socketId !== undefined) {
    const handler = datagramHandlers.get(eventRecord.socketId);
    if (handler !== undefined) {
      const datagram: UDPDatagram = {
        data: decodeBytes(eventRecord.hex ?? ""),
        remoteAddress: {
          hostname: eventRecord.remoteHostname ?? "127.0.0.1",
          port: eventRecord.remotePort ?? 0,
        },
      };
      void handler(datagram);
    }
  }
});

function createUDPCloseDisposable(socketId: number): {
  readonly disposed: boolean;
  [Symbol.dispose](): void;
} {
  return __ttunlov_create_disposable((): void => {
    datagramHandlers.delete(socketId);
    udpChannel.call<unknown>("close_socket", { socketId });
  });
}

function createUDPConnectionHandle(
  socketId: number,
  localHostname: string,
  localPort: number,
  remoteHostname: string,
  remotePort: number,
): UDPConnection {
  const socketDisposable = createUDPCloseDisposable(socketId);

  return {
    get disposed(): boolean {
      return socketDisposable.disposed;
    },
    get localHostname(): string {
      return localHostname;
    },
    get localPort(): number {
      return localPort;
    },
    get remoteHostname(): string {
      return remoteHostname;
    },
    get remotePort(): number {
      return remotePort;
    },
    async send(data: Uint8Array): Promise<void> {
      await sendUDPBinary({ socketId }, data);
    },
    [Symbol.asyncDispose](): Promise<void> {
      socketDisposable[Symbol.dispose]();
      return Promise.resolve();
    },
  };
}

/**
 * Creates a peer-filtered connected UDP socket bound to a local ephemeral port
 * and associated with `(options.hostname, options.port)`.
 *
 * @param options Target remote address and optional incoming datagram handler.
 * @returns Resolves to an active `UDPConnection`.
 * @supports native
 * @throws `UDPBindError` When the local UDP socket cannot be bound or the target address is invalid.
 *
 * @example
 * ```ts
 * import type { UDPDatagram } from "ttunlov:net/udp";
 * import { connect, serve } from "ttunlov:net/udp";
 *
 * const encoder = new TextEncoder();
 * const decoder = new TextDecoder();
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   async onDatagram(datagram: UDPDatagram): Promise<void> {
 *     const incoming = decoder.decode(datagram.data);
 *     await server.send(encoder.encode(`pong:${incoming}`), datagram.remoteAddress);
 *   },
 * });
 *
 * const { promise: replyPromise, resolve } = Promise.withResolvers<string>();
 *
 * await using client = await connect({
 *   hostname: server.hostname,
 *   port: server.port,
 *   onDatagram(datagram: UDPDatagram) {
 *     resolve(decoder.decode(datagram.data));
 *   },
 * });
 *
 * await client.send(encoder.encode("ping"));
 * console.log(`UDP reply: ${await replyPromise}`);
 * ```
 */
export async function connect(options: UDPConnectOptions): Promise<UDPConnection> {
  const resultEvent = await udpChannel.request<UDPEventRecord>("connect", {
    hostname: options.hostname,
    port: options.port,
    hasDatagramHandler: options.onDatagram !== undefined,
  });
  const socketId = resultEvent.socketId;
  if (socketId === undefined) {
    throw new UDPBindError("Missing socketId in UDP connect response");
  }
  if (options.onDatagram !== undefined) {
    datagramHandlers.set(socketId, options.onDatagram);
  }
  return createUDPConnectionHandle(
    socketId,
    resultEvent.localHostname ?? "127.0.0.1",
    resultEvent.localPort ?? 0,
    resultEvent.remoteHostname ?? options.hostname,
    resultEvent.remotePort ?? options.port,
  );
}

function createUDPServerHandle(
  socketId: number,
  boundHostname: string,
  boundPort: number,
  onDatagram: UDPDatagramHandler,
): UDPServer {
  const socketDisposable = createUDPCloseDisposable(socketId);

  return {
    get disposed(): boolean {
      return socketDisposable.disposed;
    },
    get hostname(): string {
      return boundHostname;
    },
    get port(): number {
      return boundPort;
    },
    onDatagram,
    async send(data: Uint8Array, target: UDPAddress): Promise<void> {
      await sendUDPBinary(
        {
          socketId,
          targetHostname: target.hostname,
          targetPort: target.port,
        },
        data,
      );
    },
    [Symbol.asyncDispose](): Promise<void> {
      socketDisposable[Symbol.dispose]();
      return Promise.resolve();
    },
  };
}

/**
 * Binds an unconnected UDP socket on
 * `(options.hostname ?? "127.0.0.1", options.port ?? 0)` and resolves to a
 * `UDPServer`.
 *
 * @param options Bind address and datagram handler.
 * @returns Resolves to an active `UDPServer`.
 * @supports native
 * @throws `UDPBindError` When the local UDP socket cannot be bound.
 *
 * @example
 * ```ts
 * import type { UDPDatagram } from "ttunlov:net/udp";
 * import { serve, UDPBindError } from "ttunlov:net/udp";
 *
 * try {
 *   await using server = await serve({
 *     hostname: "127.0.0.1",
 *     async onDatagram(datagram: UDPDatagram): Promise<void> {
 *       await server.send(datagram.data, datagram.remoteAddress);
 *     },
 *   });
 *   console.log(`UDP echo server listening on ${server.hostname}:${server.port}`);
 * } catch (error: unknown) {
 *   if (error instanceof UDPBindError) {
 *     console.error(`UDP bind failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export async function serve(options: UDPServeOptions): Promise<UDPServer> {
  const resultEvent = await udpChannel.request<UDPEventRecord>("serve", {
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
  });
  const socketId = resultEvent.socketId;
  if (socketId === undefined) {
    throw new UDPBindError("Missing socketId in UDP serve response");
  }
  datagramHandlers.set(socketId, options.onDatagram);
  return createUDPServerHandle(
    socketId,
    resultEvent.hostname ?? resultEvent.localHostname ?? "127.0.0.1",
    resultEvent.port ?? resultEvent.localPort ?? 0,
    options.onDatagram,
  );
}
