/* oxlint-disable max-lines */
/**
 * `ttunlov:net/unix`: Creates Unix domain socket servers and clients for local IPC.
 */
import type { AsyncDisposable } from "ttunlov:shared/types";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

declare const $ttunlov_net_unix_bridge: __TtunlovHostChannelBridge;

/**
 * Rejected by `serve()` when binding or setting permissions on the Unix domain socket fails.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"UnixBindError"`.
 *
 * @example
 * ```ts
 * import { serve, UnixBindError } from "ttunlov:net/unix";
 *
 * try {
 *   await using server = await serve({
 *     path: "/nonexistent/directory/app.sock",
 *     onConnection() {},
 *   });
 *   console.log(`Unexpectedly bound ${server.path}`);
 * } catch (error: unknown) {
 *   if (error instanceof UnixBindError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class UnixBindError extends Error {
  /**
   * Creates a new `UnixBindError`.
   *
   * @param message Bind failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UnixBindError";
  }
}

/**
 * Rejected by `connect()` when establishing the Unix domain socket connection fails.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"UnixConnectError"`.
 *
 * @example
 * ```ts
 * import { connect, UnixConnectError } from "ttunlov:net/unix";
 *
 * try {
 *   await using connection = await connect({
 *     path: "/tmp/nonexistent-ttunlov.sock",
 *   });
 *   console.log(`Connected to ${connection.path}`);
 * } catch (error: unknown) {
 *   if (error instanceof UnixConnectError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class UnixConnectError extends Error {
  /**
   * Creates a new `UnixConnectError`.
   *
   * @param message Connection failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "UnixConnectError";
  }
}

/**
 * Active Unix domain socket connection from `connect()` or `UnixConnectionHandler`.
 * Closing `writable` shuts down the write half while `readable` keeps draining.
 * `[Symbol.asyncDispose]()` closes both sides immediately and releases resources.
 * Keeps the event loop alive until disposed.
 *
 * @example
 * ```ts
 * import type { UnixConnection } from "ttunlov:net/unix";
 * import { connect, serve } from "ttunlov:net/unix";
 *
 * const socketPath = "/tmp/ttunlov-unix-connection-example.sock";
 *
 * await using server = await serve({
 *   path: socketPath,
 *   async onConnection(connection: UnixConnection): Promise<void> {
 *     await using active = connection;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * });
 *
 * await using client: UnixConnection = await connect({ path: server.path });
 * console.log(`Connected to ${client.path} (disposed=${client.disposed})`);
 * ```
 */
export interface UnixConnection extends AsyncDisposable {
  /** Whether the connection has been disposed. */
  readonly disposed: boolean;
  /** Filesystem path of the Unix domain socket. */
  readonly path: string;
  /** Incoming bytes from the peer. */
  readonly readable: ReadableStream<Uint8Array>;
  /** Outgoing bytes to the peer. */
  readonly writable: WritableStream<Uint8Array>;
}

/**
 * Active Unix domain socket server handle from `serve()`.
 * Keeps the event loop alive until `[Symbol.asyncDispose]()` is awaited,
 * which stops accepting connections and removes the socket file.
 *
 * @example
 * ```ts
 * import type { UnixServer } from "ttunlov:net/unix";
 * import { serve } from "ttunlov:net/unix";
 *
 * const server: UnixServer = await serve({
 *   path: "/tmp/ttunlov-unix-server-example.sock",
 *   async onConnection(connection) {
 *     await using active = connection;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * });
 *
 * try {
 *   console.log(`Listening on ${server.path} (disposed=${server.disposed})`);
 * } finally {
 *   await server[Symbol.asyncDispose]();
 * }
 * ```
 */
export interface UnixServer extends AsyncDisposable {
  /** Whether the server has been disposed. */
  readonly disposed: boolean;
  /** Bound filesystem path of the Unix domain socket. */
  readonly path: string;
}

/**
 * Callback invoked for each accepted Unix domain socket connection.
 *
 * @param connection Accepted `UnixConnection` handle.
 * @returns `void` or a `Promise<void>` that resolves when handling completes.
 *
 * @example
 * ```ts
 * import type { UnixConnection, UnixConnectionHandler } from "ttunlov:net/unix";
 * import { serve } from "ttunlov:net/unix";
 *
 * async function handleEcho(connection: UnixConnection): Promise<void> {
 *   await using active = connection;
 *   await active.readable.pipeTo(active.writable).catch(() => {});
 * }
 *
 * const echoHandler: UnixConnectionHandler = handleEcho;
 *
 * await using server = await serve({
 *   path: "/tmp/ttunlov-unix-handler-example.sock",
 *   onConnection: echoHandler,
 * });
 * console.log(`Echo server bound at ${server.path}`);
 * ```
 */
export type UnixConnectionHandler = (connection: UnixConnection) => void | Promise<void>;

/**
 * Options for `serve()`.
 *
 * @example
 * ```ts
 * import type { UnixServeOptions } from "ttunlov:net/unix";
 * import { serve } from "ttunlov:net/unix";
 *
 * const controller = new AbortController();
 * const options: UnixServeOptions = {
 *   path: "/tmp/ttunlov-unix-serve-options-example.sock",
 *   permissions: 0o600,
 *   signal: controller.signal,
 *   async onConnection(connection) {
 *     await using active = connection;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * };
 *
 * await using server = await serve(options);
 * console.log(`Unix socket server listening at ${server.path}`);
 * ```
 */
export interface UnixServeOptions {
  /** Accepted connection callback. */
  readonly onConnection: UnixConnectionHandler;
  /** Filesystem path to bind the Unix domain socket listener. */
  readonly path: string;
  /** Optional file permission mode (for example `0o600`) applied to the bound socket file. */
  readonly permissions?: number;
  /** Optional `AbortSignal` that aborts server setup or disposes an active server. */
  readonly signal?: AbortSignal;
}

/**
 * Options for `connect()`.
 *
 * @example
 * ```ts
 * import type { UnixConnectOptions } from "ttunlov:net/unix";
 * import { connect, serve } from "ttunlov:net/unix";
 *
 * const socketPath = "/tmp/ttunlov-unix-connect-options-example.sock";
 *
 * await using server = await serve({
 *   path: socketPath,
 *   async onConnection(connection) {
 *     await using active = connection;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * });
 *
 * const controller = new AbortController();
 * const options: UnixConnectOptions = {
 *   path: server.path,
 *   signal: controller.signal,
 * };
 *
 * await using client = await connect(options);
 * console.log(`Connected to ${client.path}`);
 * ```
 */
export interface UnixConnectOptions {
  /** Filesystem path of the target Unix domain socket. */
  readonly path: string;
  /** Optional `AbortSignal` that cancels the pending connection attempt. */
  readonly signal?: AbortSignal;
}

interface UnixServeResponse {
  readonly path?: string;
  readonly serverId?: number;
}

interface UnixEventRecord {
  readonly connectionId?: number;
  readonly done?: boolean;
  readonly hex?: string;
  readonly path?: string;
  readonly requestId?: number;
  readonly serverId?: number;
  readonly type: string;
}

interface UnixConnectionState {
  isDisposed: boolean;
}

const unixChannel = $ttunlov_create_host_channel($ttunlov_net_unix_bridge, {
  defaultErrorName: "Error",
  errorConstructors: { UnixBindError, UnixConnectError, UnsupportedPlatformError },
  autoSettleRequests: true,
});
const serverHandlers = new Map<number, UnixConnectionHandler>();

function createAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  return new DOMException("Unix domain socket operation aborted", "AbortError");
}

function closeConnectionById(connectionId: number, state: UnixConnectionState): void {
  if (state.isDisposed) {
    return;
  }
  state.isDisposed = true;
  unixChannel.call<unknown>("close_connection", { connectionId });
}

function createUnixConnectionHandle(connectionId: number, socketPath: string): UnixConnection {
  const state: UnixConnectionState = { isDisposed: false };
  const closeConnection = (): void => {
    closeConnectionById(connectionId, state);
  };
  const readable = $ttunlov_create_binary_readable_stream(
    unixChannel,
    "read",
    { connectionId },
    state,
    closeConnection,
  );
  const writable = $ttunlov_create_binary_writable_stream(
    unixChannel,
    "write",
    "shutdown_write",
    { connectionId },
    state,
    closeConnection,
  );

  return {
    get disposed(): boolean {
      return state.isDisposed;
    },
    get path(): string {
      return socketPath;
    },
    readable,
    writable,
    [Symbol.asyncDispose](): Promise<void> {
      closeConnection();
      return Promise.resolve();
    },
  };
}

unixChannel.onEvents<UnixEventRecord>((eventRecord) => {
  if (eventRecord.type === "accept" && eventRecord.serverId !== undefined) {
    const handler = serverHandlers.get(eventRecord.serverId);
    if (handler !== undefined && eventRecord.connectionId !== undefined) {
      void handler(createUnixConnectionHandle(eventRecord.connectionId, eventRecord.path ?? ""));
    }
  }
});

/**
 * Establishes an outbound Unix domain socket client connection to `options.path`.
 *
 * @param options Target socket path and optional cancellation signal.
 * @returns Resolves to an active `UnixConnection`.
 * @supports native linux macos
 * @throws `DOMException` When `options.signal` is aborted before the connection opens.
 * @throws `TypeError` When `options.path` is empty.
 * @throws `UnixConnectError` When connecting to the socket path fails.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 *
 * @example
 * ```ts
 * import type { UnixConnection } from "ttunlov:net/unix";
 * import { connect, serve, UnixConnectError } from "ttunlov:net/unix";
 *
 * const socketPath = "/tmp/ttunlov-unix-client-example.sock";
 * const encoder = new TextEncoder();
 * const decoder = new TextDecoder();
 *
 * await using server = await serve({
 *   path: socketPath,
 *   async onConnection(connection: UnixConnection): Promise<void> {
 *     await using active = connection;
 *     await active.readable.pipeTo(active.writable).catch(() => {});
 *   },
 * });
 *
 * try {
 *   await using client = await connect({ path: server.path });
 *   const writer = client.writable.getWriter();
 *   await writer.write(encoder.encode("hello unix"));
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
 *   console.log(`Unix socket reply: ${reply}`);
 * } catch (error: unknown) {
 *   if (error instanceof UnixConnectError) {
 *     console.error(`Unix socket connect failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function connect(options: UnixConnectOptions): Promise<UnixConnection> {
  const signal = options.signal;
  if (signal !== undefined && signal.aborted) {
    return Promise.reject(createAbortError(signal));
  }

  return new Promise<UnixConnection>((resolve, reject) => {
    let isSettled = false;

    let cleanupAbortListener: (() => void) | undefined;

    if (signal !== undefined) {
      const handleAbort = (): void => {
        if (isSettled) {
          return;
        }
        isSettled = true;
        cleanupAbortListener?.();
        reject(createAbortError(signal));
      };
      cleanupAbortListener = (): void => {
        signal.removeEventListener("abort", handleAbort);
      };
      signal.addEventListener("abort", handleAbort, { once: true });
    }

    const completeConnect = async (): Promise<void> => {
      try {
        const resultEvent = await unixChannel.request<UnixEventRecord>("connect", {
          path: options.path,
        });
        if (isSettled) {
          if (resultEvent.connectionId !== undefined) {
            unixChannel.call<unknown>("close_connection", {
              connectionId: resultEvent.connectionId,
            });
          }
          return;
        }
        isSettled = true;
        cleanupAbortListener?.();
        if (resultEvent.connectionId === undefined) {
          reject(new UnixConnectError("Missing connectionId in Unix socket connect response"));
          return;
        }
        resolve(
          createUnixConnectionHandle(resultEvent.connectionId, resultEvent.path ?? options.path),
        );
      } catch (error: unknown) {
        if (isSettled) {
          return;
        }
        isSettled = true;
        cleanupAbortListener?.();
        reject(error);
      }
    };
    void completeConnect();
  });
}

/**
 * Binds a Unix domain socket listener at `options.path` and resolves to a `UnixServer`.
 *
 * @param options Socket path, connection handler, optional file permissions, and cancellation signal.
 * @returns Resolves to an active `UnixServer`.
 * @supports native linux macos
 * @throws `DOMException` When `options.signal` is already aborted.
 * @throws `TypeError` When `options.path` is empty.
 * @throws `UnixBindError` When binding the socket path or applying permissions fails.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 *
 * @example
 * ```ts
 * import type { UnixConnection } from "ttunlov:net/unix";
 * import { connect, serve, UnixBindError } from "ttunlov:net/unix";
 *
 * try {
 *   await using server = await serve({
 *     path: "/tmp/ttunlov-unix-serve-example.sock",
 *     permissions: 0o600,
 *     async onConnection(connection: UnixConnection): Promise<void> {
 *       await using active = connection;
 *       const writer = active.writable.getWriter();
 *       await writer.write(new TextEncoder().encode("welcome\n"));
 *       await writer.close();
 *     },
 *   });
 *
 *   await using client = await connect({ path: server.path });
 *   const reader = client.readable.getReader();
 *   const first = await reader.read();
 *   reader.releaseLock();
 *   if (!first.done) {
 *     console.log(new TextDecoder().decode(first.value));
 *   }
 * } catch (error: unknown) {
 *   if (error instanceof UnixBindError) {
 *     console.error(`Unix socket bind failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function serve(options: UnixServeOptions): Promise<UnixServer> {
  try {
    const signal = options.signal;
    if (signal !== undefined && signal.aborted) {
      throw createAbortError(signal);
    }

    const response = unixChannel.call<UnixServeResponse>("serve", {
      path: options.path,
      permissions: options.permissions,
    });
    const serverId = response.serverId;
    const boundPath = response.path ?? options.path;
    if (serverId === undefined) {
      throw new UnixBindError("Missing serverId in Unix socket serve response");
    }

    serverHandlers.set(serverId, options.onConnection);
    const serverDisposable = $ttunlov_create_disposable((): void => {
      serverHandlers.delete(serverId);
      if (signal !== undefined) {
        signal.removeEventListener("abort", handleAbort);
      }
      unixChannel.call<unknown>("close_server", { serverId });
    });

    const handleAbort = (): void => {
      serverDisposable[Symbol.dispose]();
    };

    if (signal !== undefined) {
      signal.addEventListener("abort", handleAbort, { once: true });
    }

    return Promise.resolve({
      get disposed(): boolean {
        return serverDisposable.disposed;
      },
      get path(): string {
        return boundPath;
      },
      [Symbol.asyncDispose](): Promise<void> {
        serverDisposable[Symbol.dispose]();
        return Promise.resolve();
      },
    });
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}
