/* oxlint-disable max-lines */
/**
 * Creates QUIC v1 servers and clients supporting streams and datagrams.
 *
 * @module ttunlov:net/quic
 */
import type { TLSClientOptions, TLSServerOptions } from "ttunlov:net/tls";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { TLSError } from "ttunlov:net/tls";

declare const $ttunlov_net_quic_bridge: __TtunlovHostChannelBridge;

/**
 * Rejected by `serve()` when binding the UDP endpoint fails.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"QUICBindError"`.
 *
 * @example
 * ```ts
 * import type { TLSServerOptions } from "ttunlov:net/tls";
 * import { readText } from "ttunlov:io/filesystem";
 * import { QUICBindError, serve } from "ttunlov:net/quic";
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
 * await using first = await serve({
 *   hostname: "127.0.0.1",
 *   tls,
 *   onConnection() {},
 * });
 *
 * try {
 *   await using second = await serve({
 *     hostname: "127.0.0.1",
 *     port: first.port,
 *     tls,
 *     onConnection() {},
 *   });
 *   console.log(`Bound unexpectedly on ${second.port}`);
 * } catch (error: unknown) {
 *   if (error instanceof QUICBindError) {
 *     console.log(`Caught ${error.name} on port ${first.port}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class QUICBindError extends Error {
  /**
   * Creates a new `QUICBindError`.
   *
   * @param message Bind failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "QUICBindError";
  }
}

/**
 * Rejected by `connect()` when the handshake fails or times out.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"QUICConnectError"`.
 *
 * @example
 * ```ts
 * import { connect, QUICConnectError } from "ttunlov:net/quic";
 *
 * try {
 *   await using conn = await connect({
 *     hostname: "127.0.0.1",
 *     port: 1,
 *   });
 *   console.log(`Connected to ${conn.remotePort}`);
 * } catch (error: unknown) {
 *   if (error instanceof QUICConnectError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class QUICConnectError extends Error {
  /**
   * Creates a new `QUICConnectError`.
   *
   * @param message Connection failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "QUICConnectError";
  }
}

/**
 * Rejected by `createBidirectionalStream()`, `createUnidirectionalStream()`,
 * or `sendDatagram()` when the connection is closed or stream/datagram limits
 * are exceeded.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"QUICStreamError"`.
 *
 * @example
 * ```ts
 * import type { TLSServerOptions } from "ttunlov:net/tls";
 * import { readText } from "ttunlov:io/filesystem";
 * import { connect, QUICStreamError, serve } from "ttunlov:net/quic";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const [certPEM, keyPEM] = await Promise.all([
 *   readText(join(APPLICATION_DIRECTORIES.config, "cert.pem")),
 *   readText(join(APPLICATION_DIRECTORIES.config, "key.pem")),
 * ]);
 * const tls: TLSServerOptions = {
 *   certPEM: certPEM,
 *   keyPEM,
 *   alpnProtocols: ["app/1"],
 * };
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   tls,
 *   async onConnection(conn) {
 *     await conn[Symbol.asyncDispose]();
 *   },
 * });
 *
 * let closedClient: Awaited<ReturnType<typeof connect>> | undefined;
 * {
 *   await using client = await connect({
 *     hostname: server.hostname,
 *     port: server.port,
 *     tls: { serverName: "localhost", caCertsPEM: [certPEM], alpnProtocols: ["app/1"] },
 *   });
 *   closedClient = client;
 * }
 *
 * try {
 *   await closedClient.createBidirectionalStream();
 * } catch (error: unknown) {
 *   if (error instanceof QUICStreamError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class QUICStreamError extends Error {
  /**
   * Creates a new `QUICStreamError`.
   *
   * @param message Stream or datagram failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "QUICStreamError";
  }
}

/**
 * Bidirectional QUIC stream exposing paired Web `ReadableStream<Uint8Array>`
 * and `WritableStream<Uint8Array>` endpoints.
 *
 * @example
 * ```ts
 * import type { QUICBiStream } from "ttunlov:net/quic";
 *
 * async function echoStream(stream: QUICBiStream): Promise<void> {
 *   await stream.readable.pipeTo(stream.writable);
 * }
 *
 * console.log(typeof echoStream);
 * ```
 */
export interface QUICBiStream {
  /** Stream of incoming bytes sent by the remote peer. */
  readonly readable: ReadableStream<Uint8Array>;
  /** Stream for sending bytes to the remote peer. */
  readonly writable: WritableStream<Uint8Array>;
}

/**
 * Active connection from `connect()` or `QUICConnectionHandler`. Keeps the
 * event loop alive until `[Symbol.asyncDispose]()` is awaited, which closes
 * the connection and releases resources.
 *
 * @example
 * ```ts
 * import type { QUICConnection } from "ttunlov:net/quic";
 * import { readText } from "ttunlov:io/filesystem";
 * import { connect, serve } from "ttunlov:net/quic";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const [certPEM, keyPEM] = await Promise.all([
 *   readText(join(APPLICATION_DIRECTORIES.config, "cert.pem")),
 *   readText(join(APPLICATION_DIRECTORIES.config, "key.pem")),
 * ]);
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   tls: { certPEM: certPEM, keyPEM, alpnProtocols: ["echo/1"] },
 *   async onConnection(conn: QUICConnection): Promise<void> {
 *     await using active = conn;
 *     const reader = active.incomingDatagrams.getReader();
 *     const first = await reader.read();
 *     reader.releaseLock();
 *     if (!first.done) {
 *       await active.sendDatagram(first.value);
 *     }
 *   },
 * });
 *
 * await using client = await connect({
 *   hostname: server.hostname,
 *   port: server.port,
 *   tls: { serverName: "localhost", caCertsPEM: [certPEM], alpnProtocols: ["echo/1"] },
 * });
 * console.log(`Negotiated ALPN: ${client.alpnProtocol ?? "none"}`);
 * ```
 */
export interface QUICConnection extends AsyncDisposable {
  /** Negotiated ALPN protocol, if any. */
  readonly alpnProtocol: string | undefined;
  /** Peer-initiated bidirectional streams. */
  readonly incomingBidirectionalStreams: ReadableStream<QUICBiStream>;
  /** Unreliable datagrams from the peer. */
  readonly incomingDatagrams: ReadableStream<Uint8Array>;
  /** Peer-initiated unidirectional receive streams. */
  readonly incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
  /** Local bound IP or hostname. */
  readonly localHostname: string;
  /** Local UDP port. */
  readonly localPort: number;
  /** Peer IP or hostname. */
  readonly remoteHostname: string;
  /** Peer UDP port. */
  readonly remotePort: number;
  /**
   * Opens a bidirectional stream.
   *
   * @returns Resolves to a newly opened `QUICBiStream`.
   * @throws `QUICStreamError` When the connection is closed or at the stream limit.
   */
  readonly createBidirectionalStream: () => Promise<QUICBiStream>;
  /**
   * Opens a unidirectional send stream.
   *
   * @returns Resolves to a `WritableStream<Uint8Array>` for sending bytes.
   * @throws `QUICStreamError` When the connection is closed or at the stream limit.
   */
  readonly createUnidirectionalStream: () => Promise<WritableStream<Uint8Array>>;
  /**
   * Sends an unreliable datagram.
   *
   * @param data Datagram payload bytes to send.
   * @returns Resolves when the datagram has been queued for transmission.
   * @throws `QUICStreamError` When the connection is closed or the datagram is oversized.
   */
  readonly sendDatagram: (data: Readonly<Uint8Array>) => Promise<void>;
}

/**
 * Options for `connect()`.
 *
 * @example
 * ```ts
 * import type { QUICConnectOptions } from "ttunlov:net/quic";
 * import { readText } from "ttunlov:io/filesystem";
 * import { connect } from "ttunlov:net/quic";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const certPEM = await readText(join(APPLICATION_DIRECTORIES.config, "cert.pem"));
 *
 * const options: QUICConnectOptions = {
 *   hostname: "127.0.0.1",
 *   port: 4433,
 *   tls: {
 *     serverName: "localhost",
 *     caCertsPEM: [certPEM],
 *     alpnProtocols: ["my-rpc/1"],
 *   },
 * };
 *
 * await using conn = await connect(options);
 * console.log(`Connected to ${conn.remoteHostname}:${conn.remotePort}`);
 * ```
 */
export interface QUICConnectOptions {
  /** Target hostname or IP. */
  readonly hostname: string;
  /** Target UDP port. */
  readonly port: number;
  /**
   * TLS 1.3 client config (`TLSClientOptions` from `ttunlov:net/tls`: SNI,
   * root CAs, ALPN).
   */
  readonly tls?: TLSClientOptions;
}

/**
 * Options for `serve()`.
 *
 * @example
 * ```ts
 * import type { QUICServeOptions } from "ttunlov:net/quic";
 * import { readText } from "ttunlov:io/filesystem";
 * import { serve } from "ttunlov:net/quic";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const [certPEM, keyPEM] = await Promise.all([
 *   readText(join(APPLICATION_DIRECTORIES.config, "cert.pem")),
 *   readText(join(APPLICATION_DIRECTORIES.config, "key.pem")),
 * ]);
 *
 * const options: QUICServeOptions = {
 *   hostname: "127.0.0.1",
 *   port: 0,
 *   tls: {
 *     certPEM,
 *     keyPEM,
 *     alpnProtocols: ["my-rpc/1"],
 *   },
 *   async onConnection(conn) {
 *     await using active = conn;
 *     console.log(`Accepted QUIC peer ${active.remoteHostname}:${active.remotePort}`);
 *   },
 * };
 *
 * await using server = await serve(options);
 * console.log(`QUIC server listening on ${server.hostname}:${server.port}`);
 * ```
 */
export interface QUICServeOptions {
  /**
   * Bind IP or hostname.
   *
   * @default "127.0.0.1"
   */
  readonly hostname?: string;
  /** Accepted connection callback. */
  readonly onConnection: QUICConnectionHandler;
  /**
   * Bind UDP port (`0` for ephemeral).
   *
   * @default 0
   */
  readonly port?: number;
  /**
   * PEM certificate chain, private key, and optional ALPN list
   * (`TLSServerOptions` from `ttunlov:net/tls`).
   */
  readonly tls: TLSServerOptions;
}

/**
 * Active server handle from `serve()`. Keeps the event loop alive until
 * `[Symbol.asyncDispose]()` is awaited, which closes the listener and stops
 * accepting connections.
 *
 * Inherited properties from `QUICServeOptions`:
 * - `onConnection`: Handler from `options`.
 * - `tls`: `TLSServerOptions` (from `ttunlov:net/tls`) config from `options`.
 *
 * @example
 * ```ts
 * import type { QUICServer } from "ttunlov:net/quic";
 * import { readText } from "ttunlov:io/filesystem";
 * import { serve } from "ttunlov:net/quic";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const [certPEM, keyPEM] = await Promise.all([
 *   readText(join(APPLICATION_DIRECTORIES.config, "cert.pem")),
 *   readText(join(APPLICATION_DIRECTORIES.config, "key.pem")),
 * ]);
 *
 * await using server: QUICServer = await serve({
 *   tls: { certPEM, keyPEM },
 *   onConnection() {},
 * });
 * console.log(`QUIC endpoint at ${server.hostname}:${server.port}`);
 * ```
 */
export interface QUICServer extends Omit<QUICServeOptions, "hostname" | "port">, AsyncDisposable {
  /** Bound hostname or IP. */
  readonly hostname: string;
  /** Bound UDP port (never `0`). */
  readonly port: number;
}

/**
 * Callback invoked for each accepted QUIC connection.
 *
 * @param connection Accepted `QUICConnection` handle.
 * @returns `void` or a `Promise<void>` that resolves when handling completes.
 *
 * @example
 * ```ts
 * import type { QUICConnection, QUICConnectionHandler } from "ttunlov:net/quic";
 *
 * async function onConnection(connection: QUICConnection): Promise<void> {
 *   await using conn = connection;
 *   const reader = conn.incomingBidirectionalStreams.getReader();
 *   try {
 *     while (true) {
 *       const { value: stream, done } = await reader.read();
 *       if (done) {
 *         break;
 *       }
 *       stream.readable.pipeTo(stream.writable).catch(() => {});
 *     }
 *   } finally {
 *     reader.releaseLock();
 *   }
 * }
 *
 * const handleConnection: QUICConnectionHandler = onConnection;
 *
 * console.log(typeof handleConnection);
 * ```
 */
export type QUICConnectionHandler = (connection: QUICConnection) => void | Promise<void>;

interface QUICConnectionMetadata {
  readonly alpnProtocol?: string | null;
  readonly connectionId: number;
  readonly localHostname: string;
  readonly localPort: number;
  readonly remoteHostname: string;
  readonly remotePort: number;
}

interface QUICEventRecord {
  readonly alpnProtocol?: string | null;
  readonly connectionId?: number;
  readonly done?: boolean;
  readonly hex?: string;
  readonly hostname?: string;
  readonly localHostname?: string;
  readonly localPort?: number;
  readonly port?: number;
  readonly recvStreamId?: number;
  readonly remoteHostname?: string;
  readonly remotePort?: number;
  readonly requestId?: number;
  readonly sendStreamId?: number;
  readonly serverId?: number;
  readonly type: string;
}

const quicChannel = $ttunlov_create_host_channel($ttunlov_net_quic_bridge, {
  defaultErrorName: "Error",
  errorConstructors: { QUICBindError, QUICConnectError, QUICStreamError, TLSError },
  autoSettleRequests: true,
});
const serverHandlers = new Map<number, QUICConnectionHandler>();

async function sendQUICBinary(
  operation: "write_stream" | "send_datagram",
  payload: Readonly<Record<string, unknown>>,
  data: Readonly<Uint8Array>,
): Promise<void> {
  const bytes = $ttunlov_bytes_from_source(data);
  await quicChannel.requestBinary<QUICEventRecord>(operation, payload, bytes);
}

function extractQUICConnectionMetadata(
  eventRecord: QUICEventRecord,
): QUICConnectionMetadata | undefined {
  if (eventRecord.connectionId === undefined) {
    return undefined;
  }
  return {
    connectionId: eventRecord.connectionId,
    localHostname: eventRecord.localHostname ?? "127.0.0.1",
    localPort: eventRecord.localPort ?? 0,
    remoteHostname: eventRecord.remoteHostname ?? "127.0.0.1",
    remotePort: eventRecord.remotePort ?? 0,
    alpnProtocol: eventRecord.alpnProtocol ?? null,
  };
}

quicChannel.onEvents<QUICEventRecord>((eventRecord) => {
  if (eventRecord.type === "connection_accepted" && eventRecord.serverId !== undefined) {
    const handler = serverHandlers.get(eventRecord.serverId);
    const metadata = extractQUICConnectionMetadata(eventRecord);
    if (handler !== undefined && metadata !== undefined) {
      void handler(createQUICConnectionHandle(metadata));
    }
  }
});

function createRecvStream(recvStreamId: number): ReadableStream<Uint8Array> {
  return $ttunlov_create_binary_readable_stream(quicChannel, "read_stream", { recvStreamId });
}

function createSendStream(sendStreamId: number): WritableStream<Uint8Array> {
  return $ttunlov_create_binary_writable_stream(quicChannel, "write_stream", "finish_stream", {
    sendStreamId,
  });
}

interface QUICConnectionState {
  isClosed: boolean;
}

function createIncomingBiStreams(
  connectionId: number,
  state: Readonly<QUICConnectionState>,
): ReadableStream<QUICBiStream> {
  return new ReadableStream<QUICBiStream>({
    async pull(controller): Promise<void> {
      if (state.isClosed) {
        controller.close();
        return;
      }
      const resultEvent = await quicChannel.request<QUICEventRecord>("accept_bi", {
        connectionId,
      });
      if (
        resultEvent.done === true ||
        resultEvent.recvStreamId === undefined ||
        resultEvent.sendStreamId === undefined
      ) {
        controller.close();
        return;
      }
      controller.enqueue({
        readable: createRecvStream(resultEvent.recvStreamId),
        writable: createSendStream(resultEvent.sendStreamId),
      });
    },
  });
}

function createIncomingUniStreams(
  connectionId: number,
  state: Readonly<QUICConnectionState>,
): ReadableStream<ReadableStream<Uint8Array>> {
  return new ReadableStream<ReadableStream<Uint8Array>>({
    async pull(controller): Promise<void> {
      if (state.isClosed) {
        controller.close();
        return;
      }
      const resultEvent = await quicChannel.request<QUICEventRecord>("accept_uni", {
        connectionId,
      });
      if (resultEvent.done === true || resultEvent.recvStreamId === undefined) {
        controller.close();
        return;
      }
      controller.enqueue(createRecvStream(resultEvent.recvStreamId));
    },
  });
}

function createIncomingDatagrams(
  connectionId: number,
  state: Readonly<QUICConnectionState>,
): ReadableStream<Uint8Array> {
  return $ttunlov_create_binary_readable_stream(
    quicChannel,
    "read_datagram",
    { connectionId },
    state,
  );
}

async function openBidirectionalStream(
  connectionId: number,
  state: Readonly<QUICConnectionState>,
): Promise<QUICBiStream> {
  if (state.isClosed) {
    throw new QUICStreamError("QUIC connection is closed");
  }
  const resultEvent = await quicChannel.request<QUICEventRecord>("open_bi", { connectionId });
  if (resultEvent.recvStreamId === undefined || resultEvent.sendStreamId === undefined) {
    throw new QUICStreamError("Missing stream IDs in open_bi response");
  }
  return {
    readable: createRecvStream(resultEvent.recvStreamId),
    writable: createSendStream(resultEvent.sendStreamId),
  };
}

async function openUnidirectionalStream(
  connectionId: number,
  state: Readonly<QUICConnectionState>,
): Promise<WritableStream<Uint8Array>> {
  if (state.isClosed) {
    throw new QUICStreamError("QUIC connection is closed");
  }
  const resultEvent = await quicChannel.request<QUICEventRecord>("open_uni", { connectionId });
  if (resultEvent.sendStreamId === undefined) {
    throw new QUICStreamError("Missing sendStreamId in open_uni response");
  }
  return createSendStream(resultEvent.sendStreamId);
}

async function sendConnectionDatagram(
  connectionId: number,
  state: Readonly<QUICConnectionState>,
  data: Readonly<Uint8Array>,
): Promise<void> {
  if (state.isClosed) {
    throw new QUICStreamError("QUIC connection is closed");
  }
  await sendQUICBinary("send_datagram", { connectionId }, data);
}

function createQUICConnectionHandle(metadata: QUICConnectionMetadata): QUICConnection {
  const state: QUICConnectionState = { isClosed: false };
  const connectionId = metadata.connectionId;

  return {
    get disposed(): boolean {
      return state.isClosed;
    },
    get alpnProtocol(): string | undefined {
      return metadata.alpnProtocol ?? undefined;
    },
    get localHostname(): string {
      return metadata.localHostname;
    },
    get localPort(): number {
      return metadata.localPort;
    },
    get remoteHostname(): string {
      return metadata.remoteHostname;
    },
    get remotePort(): number {
      return metadata.remotePort;
    },
    incomingBidirectionalStreams: createIncomingBiStreams(connectionId, state),
    incomingUnidirectionalStreams: createIncomingUniStreams(connectionId, state),
    incomingDatagrams: createIncomingDatagrams(connectionId, state),
    createBidirectionalStream(): Promise<QUICBiStream> {
      return openBidirectionalStream(connectionId, state);
    },
    createUnidirectionalStream(): Promise<WritableStream<Uint8Array>> {
      return openUnidirectionalStream(connectionId, state);
    },
    sendDatagram(data: Readonly<Uint8Array>): Promise<void> {
      return sendConnectionDatagram(connectionId, state, data);
    },
    [Symbol.asyncDispose](): Promise<void> {
      if (!state.isClosed) {
        state.isClosed = true;
        quicChannel.call("close_connection", { connectionId });
      }
      return Promise.resolve();
    },
  };
}

/**
 * Establishes an outbound QUIC connection to `(options.hostname, options.port)`
 * and completes the TLS 1.3 handshake.
 *
 * @param options Target address and optional TLS client settings.
 * @returns Resolves to an active `QUICConnection`.
 * @supports native
 * @throws `QUICConnectError` When the QUIC transport handshake fails or times out.
 * @throws `TLSError` When TLS 1.3 certificate verification or ALPN negotiation fails (from
 * `ttunlov:net/tls`).
 *
 * @example
 * ```ts
 * import { readText } from "ttunlov:io/filesystem";
 * import { connect, QUICConnectError } from "ttunlov:net/quic";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const certPEM = await readText(join(APPLICATION_DIRECTORIES.config, "cert.pem"));
 *
 * try {
 *   await using client = await connect({
 *     hostname: "127.0.0.1",
 *     port: 4433,
 *     tls: {
 *       serverName: "localhost",
 *       caCertsPEM: [certPEM],
 *       alpnProtocols: ["my-rpc/1"],
 *     },
 *   });
 *
 *   const stream = await client.createBidirectionalStream();
 *   const writer = stream.writable.getWriter();
 *   await writer.write(new TextEncoder().encode("hello quic"));
 *   await writer.close();
 * } catch (error: unknown) {
 *   if (error instanceof QUICConnectError) {
 *     console.error(`QUIC connect failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export async function connect(options: QUICConnectOptions): Promise<QUICConnection> {
  const resultEvent = await quicChannel.request<QUICEventRecord>("connect", {
    hostname: options.hostname,
    port: options.port,
    tls: options.tls,
  });
  const metadata = extractQUICConnectionMetadata(resultEvent);
  if (metadata === undefined) {
    throw new QUICConnectError("Missing connection metadata in QUIC connect response");
  }
  return createQUICConnectionHandle(metadata);
}

/**
 * Binds a QUIC server endpoint on
 * `(options.hostname ?? "127.0.0.1", options.port ?? 0)` with the required
 * `options.tls` credentials.
 *
 * @param options Bind address, TLS server credentials, and connection handler.
 * @returns Resolves to an active `QUICServer`.
 * @supports native
 * @throws `QUICBindError` When the UDP endpoint cannot be bound.
 * @throws `TLSError` When `options.tls` PEM credentials are invalid (from `ttunlov:net/tls`).
 *
 * @example
 * ```ts
 * import type { QUICConnection } from "ttunlov:net/quic";
 * import type { TLSServerOptions } from "ttunlov:net/tls";
 * import { readText } from "ttunlov:io/filesystem";
 * import { connect, serve } from "ttunlov:net/quic";
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const encoder = new TextEncoder();
 * const decoder = new TextDecoder();
 *
 * const [certPEM, keyPEM] = await Promise.all([
 *   readText(join(APPLICATION_DIRECTORIES.config, "cert.pem")),
 *   readText(join(APPLICATION_DIRECTORIES.config, "key.pem")),
 * ]);
 *
 * const serverTLS: TLSServerOptions = {
 *   certPEM: certPEM,
 *   keyPEM,
 *   alpnProtocols: ["my-rpc/1"],
 * };
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   tls: serverTLS,
 *   async onConnection(connection: QUICConnection): Promise<void> {
 *     await using conn = connection;
 *
 *     async function handleBiStreams(): Promise<void> {
 *       const reader = conn.incomingBidirectionalStreams.getReader();
 *       try {
 *         while (true) {
 *           const { value: stream, done } = await reader.read();
 *           if (done) {
 *             break;
 *           }
 *           stream.readable.pipeTo(stream.writable).catch(() => {});
 *         }
 *       } finally {
 *         reader.releaseLock();
 *       }
 *     }
 *
 *     async function handleDatagrams(): Promise<void> {
 *       const reader = conn.incomingDatagrams.getReader();
 *       try {
 *         while (true) {
 *           const { value, done } = await reader.read();
 *           if (done) {
 *             break;
 *           }
 *           await conn.sendDatagram(encoder.encode(`ack:${decoder.decode(value)}`));
 *         }
 *       } finally {
 *         reader.releaseLock();
 *       }
 *     }
 *
 *     await Promise.all([handleBiStreams(), handleDatagrams()]);
 *   },
 * });
 *
 * await using client = await connect({
 *   hostname: server.hostname,
 *   port: server.port,
 *   tls: {
 *     serverName: "localhost",
 *     caCertsPEM: [certPEM],
 *     alpnProtocols: ["my-rpc/1"],
 *   },
 * });
 *
 * const biStream = await client.createBidirectionalStream();
 * const writer = biStream.writable.getWriter();
 * await writer.write(encoder.encode("hello quic"));
 * await writer.close();
 *
 * const reader = biStream.readable.getReader();
 * const chunks: Uint8Array[] = [];
 * while (true) {
 *   const { value, done } = await reader.read();
 *   if (done) {
 *     break;
 *   }
 *   chunks.push(value);
 * }
 * reader.releaseLock();
 *
 * console.log(`QUIC stream reply: ${decoder.decode(await new Blob(chunks).arrayBuffer())}`);
 *
 * await client.sendDatagram(encoder.encode("ping"));
 * const dgReader = client.incomingDatagrams.getReader();
 * const firstDatagram = await dgReader.read();
 * dgReader.releaseLock();
 * if (!firstDatagram.done) {
 *   console.log(`QUIC datagram reply: ${decoder.decode(firstDatagram.value)}`);
 * }
 * ```
 */
export async function serve(options: QUICServeOptions): Promise<QUICServer> {
  const resultEvent = await quicChannel.request<QUICEventRecord>("serve", {
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
    tls: options.tls,
  });
  const serverId = resultEvent.serverId;
  const boundHostname = resultEvent.hostname ?? "127.0.0.1";
  const boundPort = resultEvent.port ?? 0;
  if (serverId === undefined) {
    throw new QUICBindError("Missing serverId in QUIC serve response");
  }
  serverHandlers.set(serverId, options.onConnection);
  const serverDisposable = $ttunlov_create_disposable((): void => {
    serverHandlers.delete(serverId);
    quicChannel.call("close_server", { serverId });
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
    onConnection: options.onConnection,
    tls: options.tls,
    [Symbol.asyncDispose](): Promise<void> {
      serverDisposable[Symbol.dispose]();
      return Promise.resolve();
    },
  };
}
