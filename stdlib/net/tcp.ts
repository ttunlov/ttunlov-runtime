/* oxlint-disable max-lines, max-classes-per-file */
/**
 * `ttunlov:net/tcp`: Creates raw TCP and TLS-over-TCP servers and clients.
 */
import type { TLSClientOptions, TLSServerOptions } from "ttunlov:net/tls";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { TLSError } from "ttunlov:net/tls";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_net_tcp_bridge: __TtunlovHostChannelBridge;

/**
 * Rejected by `serve()` when binding the TCP socket fails.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"TCPBindError"`.
 *
 * @example
 * ```ts
 * import { serve, TCPBindError } from "ttunlov:net/tcp";
 *
 * await using first = await serve({
 *   hostname: "127.0.0.1",
 *   async onConnection(conn) {
 *     await using active = conn;
 *     console.log(`Connected: ${active.remotePort}`);
 *   },
 * });
 *
 * try {
 *   await using second = await serve({
 *     hostname: "127.0.0.1",
 *     port: first.port,
 *     onConnection() {},
 *   });
 *   console.log(`Unexpectedly bound second server on ${second.port}`);
 * } catch (error: unknown) {
 *   if (error instanceof TCPBindError) {
 *     console.log(`Caught ${error.name} on port ${first.port}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class TCPBindError extends Error {
  /**
   * Creates a new `TCPBindError`.
   *
   * @param message Bind failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TCPBindError";
  }
}

/**
 * Rejected by `connect()` when establishing the TCP connection fails.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"TCPConnectError"`.
 *
 * @example
 * ```ts
 * import { connect, TCPConnectError } from "ttunlov:net/tcp";
 *
 * try {
 *   await using conn = await connect({
 *     hostname: "127.0.0.1",
 *     port: 1,
 *   });
 *   console.log(`Connected to ${conn.remotePort}`);
 * } catch (error: unknown) {
 *   if (error instanceof TCPConnectError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class TCPConnectError extends Error {
  /**
   * Creates a new `TCPConnectError`.
   *
   * @param message Connection failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TCPConnectError";
  }
}

/**
 * Active TCP or TLS-over-TCP socket from `connect()` or `TCPConnectionHandler`.
 * Closing `writable` sends `FIN` while `readable` keeps draining.
 * `[Symbol.asyncDispose]()` closes both sides immediately and releases
 * resources. Keeps the event loop alive until disposed.
 *
 * @example
 * ```ts
 * import type { TCPConnection } from "ttunlov:net/tcp";
 * import { connect, serve } from "ttunlov:net/tcp";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   async onConnection(conn: TCPConnection): Promise<void> {
 *     await using active = conn;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * });
 *
 * await using client: TCPConnection = await connect({
 *   hostname: server.hostname,
 *   port: server.port,
 * });
 * console.log(
 *   `Local ${client.localHostname}:${client.localPort} -> Remote ${client.remoteHostname}:${client.remotePort}`,
 * );
 * ```
 */
export interface TCPConnection extends AsyncDisposable {
  /** Negotiated ALPN protocol, or `undefined` if plaintext or unnegotiated. */
  readonly alpnProtocol: string | undefined;
  /** Local bound IP or hostname. */
  readonly localHostname: string;
  /** Local TCP port. */
  readonly localPort: number;
  /** Incoming bytes from peer. */
  readonly readable: ReadableStream<Uint8Array>;
  /** Peer IP or hostname. */
  readonly remoteHostname: string;
  /** Peer TCP port. */
  readonly remotePort: number;
  /** Outgoing bytes to peer. */
  readonly writable: WritableStream<Uint8Array>;
}

/**
 * Options for `connect()`.
 *
 * @example
 * ```ts
 * import type { TCPConnectOptions } from "ttunlov:net/tcp";
 * import { connect, serve } from "ttunlov:net/tcp";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   async onConnection(conn) {
 *     await using active = conn;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * });
 *
 * const options: TCPConnectOptions = {
 *   hostname: server.hostname,
 *   port: server.port,
 *   tls: false,
 * };
 *
 * await using client = await connect(options);
 * console.log(`Connected with ALPN: ${client.alpnProtocol ?? "none"}`);
 * ```
 */
export interface TCPConnectOptions {
  /** Target hostname or IP. */
  readonly hostname: string;
  /** Target TCP port. */
  readonly port: number;
  /**
   * Enables TLS when `true` or a `TLSClientOptions` object (from `ttunlov:net/tls`).
   *
   * @default false
   */
  readonly tls?: boolean | TLSClientOptions;
}

/**
 * Options for `serve()`.
 *
 * @example
 * ```ts
 * import type { TCPServeOptions } from "ttunlov:net/tcp";
 * import { serve } from "ttunlov:net/tcp";
 *
 * const options: TCPServeOptions = {
 *   hostname: "127.0.0.1",
 *   port: 0,
 *   async onConnection(conn) {
 *     await using active = conn;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * };
 *
 * await using server = await serve(options);
 * console.log(`TCP server listening on ${server.hostname}:${server.port}`);
 * ```
 */
export interface TCPServeOptions {
  /**
   * Bind IP or hostname.
   *
   * @default "127.0.0.1"
   */
  readonly hostname?: string;
  /** Accepted connection callback. */
  readonly onConnection: TCPConnectionHandler;
  /**
   * Bind TCP port (`0` for ephemeral).
   *
   * @default 0
   */
  readonly port?: number;
  /**
   * Server PEM cert chain, key, and optional ALPN list (`TLSServerOptions`
   * from `ttunlov:net/tls`). Plaintext TCP when omitted.
   */
  readonly tls?: TLSServerOptions;
}

/**
 * Active server handle from `serve()`. Keeps the event loop alive until
 * `[Symbol.asyncDispose]()` is awaited, which closes the listener and stops
 * accepting connections.
 *
 * Inherited properties from `TCPServeOptions`:
 * - `onConnection`: Handler from `options`.
 * - `tls`: Optional `TLSServerOptions` (from `ttunlov:net/tls`) config from
 *   `options`.
 *
 * @example
 * ```ts
 * import type { TCPServer } from "ttunlov:net/tcp";
 * import { serve } from "ttunlov:net/tcp";
 *
 * const server: TCPServer = await serve({
 *   hostname: "127.0.0.1",
 *   async onConnection(conn) {
 *     await using active = conn;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * });
 *
 * try {
 *   console.log(`Listening on ${server.hostname}:${server.port}`);
 * } finally {
 *   await server[Symbol.asyncDispose]();
 * }
 * ```
 */
export interface TCPServer extends Omit<TCPServeOptions, "hostname" | "port">, AsyncDisposable {
  /** Bound hostname or IP. */
  readonly hostname: string;
  /** Bound TCP port (never `0`). */
  readonly port: number;
}

/**
 * Callback invoked for each accepted TCP or TLS-over-TCP connection.
 *
 * @param connection Accepted `TCPConnection` socket connection handle.
 * @returns `void` or a `Promise<void>` that resolves when handling completes.
 *
 * @example
 * ```ts
 * import type { TCPConnection, TCPConnectionHandler } from "ttunlov:net/tcp";
 * import { serve } from "ttunlov:net/tcp";
 *
 * async function handleEcho(connection: TCPConnection): Promise<void> {
 *   await using conn = connection;
 *   await conn.readable.pipeTo(conn.writable).catch(() => {});
 * }
 *
 * const echoHandler: TCPConnectionHandler = handleEcho;
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   onConnection: echoHandler,
 * });
 * console.log(`Echo server bound on port ${server.port}`);
 * ```
 */
export type TCPConnectionHandler = (connection: TCPConnection) => void | Promise<void>;

interface TCPConnectionMetadata {
  readonly alpnProtocol?: string | null;
  readonly connectionId: number;
  readonly localHostname: string;
  readonly localPort: number;
  readonly remoteHostname: string;
  readonly remotePort: number;
}

interface TCPEventRecord {
  readonly alpnProtocol?: string | null;
  readonly connectionId?: number;
  readonly done?: boolean;
  readonly hex?: string;
  readonly hostname?: string;
  readonly localHostname?: string;
  readonly localPort?: number;
  readonly port?: number;
  readonly remoteHostname?: string;
  readonly remotePort?: number;
  readonly requestId?: number;
  readonly serverId?: number;
  readonly type: string;
}

const tcpChannel = __ttunlov_create_host_channel(__ttunlov_net_tcp_bridge, {
  defaultErrorName: "Error",
  errorConstructors: { TCPBindError, TCPConnectError, TLSError },
  autoSettleRequests: true,
});
const serverHandlers = new Map<number, TCPConnectionHandler>();

function extractConnectionMetadata(eventRecord: TCPEventRecord): TCPConnectionMetadata | undefined {
  if (eventRecord.connectionId === undefined) {
    return undefined;
  }
  return {
    connectionId: eventRecord.connectionId,
    localHostname: eventRecord.localHostname ?? "127.0.0.1",
    localPort: eventRecord.localPort ?? 0,
    remoteHostname: eventRecord.remoteHostname ?? "127.0.0.1",
    remotePort: eventRecord.remotePort ?? 0,
    alpnProtocol: eventRecord.alpnProtocol,
  };
}

tcpChannel.onEvents<TCPEventRecord>((eventRecord) => {
  if (eventRecord.type === "connection_accepted" && eventRecord.serverId !== undefined) {
    const handler = serverHandlers.get(eventRecord.serverId);
    const metadata = extractConnectionMetadata(eventRecord);
    if (handler !== undefined && metadata !== undefined) {
      void handler(createTCPConnectionHandle(metadata));
    }
  }
});

interface TCPConnectionState {
  isClosed: boolean;
}

function closeTCPConnection(connectionId: number, state: TCPConnectionState): void {
  if (!state.isClosed) {
    state.isClosed = true;
    tcpChannel.call<unknown>("close_connection", { connectionId });
  }
}

function createTCPConnectionHandle(metadata: TCPConnectionMetadata): TCPConnection {
  const connectionId = metadata.connectionId;
  const state: TCPConnectionState = { isClosed: false };
  const closeConnection = (): void => {
    closeTCPConnection(connectionId, state);
  };
  const readable = __ttunlov_create_binary_readable_stream(
    tcpChannel,
    "read_chunk",
    { connectionId },
    state,
    closeConnection,
  );
  const writable = __ttunlov_create_binary_writable_stream(
    tcpChannel,
    "write_chunk",
    "shutdown_write",
    { connectionId },
    state,
    closeConnection,
  );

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
    readable,
    writable,
    [Symbol.asyncDispose](): Promise<void> {
      closeConnection();
      return Promise.resolve();
    },
  };
}

/**
 * Establishes an outbound TCP or TLS-over-TCP client connection to
 * `(options.hostname, options.port)`.
 *
 * @param options Target address and optional TLS client settings.
 * @returns Resolves to an active `TCPConnection`.
 * @supports native
 * @throws `TCPConnectError` When DNS resolution fails, the connection is refused, the network is
 * unreachable, or the dial times out.
 * @throws `TLSError` When the TLS handshake, certificate verification, or ALPN negotiation fails
 * (from `ttunlov:net/tls`).
 *
 * @example
 * ```ts
 * import type { TCPConnection } from "ttunlov:net/tcp";
 * import { connect, serve, TCPConnectError } from "ttunlov:net/tcp";
 *
 * const encoder = new TextEncoder();
 * const decoder = new TextDecoder();
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   async onConnection(connection: TCPConnection): Promise<void> {
 *     await using conn = connection;
 *     await conn.readable.pipeTo(conn.writable).catch(() => {});
 *   },
 * });
 *
 * try {
 *   await using client = await connect({
 *     hostname: server.hostname,
 *     port: server.port,
 *   });
 *
 *   const writer = client.writable.getWriter();
 *   await writer.write(encoder.encode("hello tcp"));
 *   await writer.close();
 *
 *   const reader = client.readable.getReader();
 *   const chunks: Uint8Array[] = [];
 *   while (true) {
 *     const { value, done } = await reader.read();
 *     if (done) {
 *       break;
 *     }
 *     chunks.push(value);
 *   }
 *   reader.releaseLock();
 *
 *   const reply = decoder.decode(await new Blob(chunks).arrayBuffer());
 *   console.log(`TCP reply (alpn=${client.alpnProtocol ?? "none"}): ${reply}`);
 * } catch (error: unknown) {
 *   if (error instanceof TCPConnectError) {
 *     console.error(`TCP connection failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export async function connect(options: TCPConnectOptions): Promise<TCPConnection> {
  const resultEvent = await tcpChannel.request<TCPEventRecord>("connect", {
    hostname: options.hostname,
    port: options.port,
    tls: options.tls === true ? {} : options.tls || undefined,
  });
  const metadata = extractConnectionMetadata(resultEvent);
  if (metadata === undefined) {
    throw new TCPConnectError("Missing connection metadata in TCP connect response");
  }
  return createTCPConnectionHandle(metadata);
}

/**
 * Binds a TCP or TLS-over-TCP listener socket on
 * `(options.hostname ?? "127.0.0.1", options.port ?? 0)` and resolves to a
 * `TCPServer`.
 *
 * @param options Bind address, optional TLS credentials, and connection
 * handler.
 * @returns Resolves to an active `TCPServer`.
 * @supports native
 * @throws `TCPBindError` When the local TCP socket cannot be bound.
 * @throws `TLSError` When `options.tls` contains invalid PEM certificate or private key material
 * (from `ttunlov:net/tls`).
 *
 * @example
 * ```ts
 * import type { TCPConnection } from "ttunlov:net/tcp";
 * import { connect, serve, TCPBindError } from "ttunlov:net/tcp";
 *
 * try {
 *   await using server = await serve({
 *     hostname: "127.0.0.1",
 *     async onConnection(connection: TCPConnection): Promise<void> {
 *       await using conn = connection;
 *       const writer = conn.writable.getWriter();
 *       await writer.write(new TextEncoder().encode("welcome\n"));
 *       await writer.close();
 *     },
 *   });
 *
 *   await using client = await connect({ hostname: server.hostname, port: server.port });
 *   const reader = client.readable.getReader();
 *   const first = await reader.read();
 *   reader.releaseLock();
 *   if (!first.done) {
 *     console.log(new TextDecoder().decode(first.value));
 *   }
 * } catch (error: unknown) {
 *   if (error instanceof TCPBindError) {
 *     console.error(`TCP bind failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export async function serve(options: TCPServeOptions): Promise<TCPServer> {
  const resultEvent = await tcpChannel.request<TCPEventRecord>("serve", {
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port ?? 0,
    tls: options.tls,
  });
  const serverId = resultEvent.serverId;
  const boundHostname = resultEvent.hostname ?? "127.0.0.1";
  const boundPort = resultEvent.port ?? 0;
  if (serverId === undefined) {
    throw new TCPBindError("Missing serverId in TCP serve response");
  }
  serverHandlers.set(serverId, options.onConnection);
  const serverDisposable = __ttunlov_create_disposable((): void => {
    serverHandlers.delete(serverId);
    tcpChannel.call<unknown>("close_server", { serverId });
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
