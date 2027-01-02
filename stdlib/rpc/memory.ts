/**
 * `ttunlov:rpc/memory`: In-memory bidirectional `RPCTransport` and
 * `RPCSession` pairs for testing and in-process capability isolation.
 *
 * @module
 */
import type { RPCCodec, RPCEncoding } from "ttunlov:rpc/codec";
import type { RPCSession, RPCSessionOptions, RPCTransport } from "ttunlov:rpc/types";
import { createAsyncQueue } from "ttunlov:async/queue";
import { RPC_ENCODING } from "ttunlov:rpc/codec";
import { RPCSerializationError, RPCTransportError } from "ttunlov:rpc/errors";
import { createRPCSession } from "ttunlov:rpc/session";
import { clone } from "ttunlov:serialize/structured-clone";

/**
 * Configuration options for `createMemoryTransportPair()`.
 *
 * @example
 * ```ts
 * import type { MemoryTransportOptions } from "ttunlov:rpc/memory";
 * import { JSON_RPC_CODEC } from "ttunlov:rpc/codec";
 *
 * const options: MemoryTransportOptions = {
 *   codec: JSON_RPC_CODEC,
 * };
 * console.log(options.codec?.contentType);
 * ```
 */
export interface MemoryTransportOptions {
  /**
   * Optional wire codec. When provided, every message round-trips through
   * `codec.encode()` and `codec.decode()` and `transport.encoding` uses
   * `codec.encoding`. When omitted, uses `RPC_ENCODING.structured` with
   * structured-clone isolation between peers.
   */
  readonly codec?: RPCCodec;
}

/**
 * Per-endpoint session configuration accepted by `createMemorySessionPair()`.
 *
 * @example
 * ```ts
 * import type { MemorySessionEndpointOptions } from "ttunlov:rpc/memory";
 *
 * const options: MemorySessionEndpointOptions<{ ping(): string }> = {
 *   local: {
 *     ping() {
 *       return "pong";
 *     },
 *   },
 * };
 * console.log(options.local?.ping());
 * ```
 */
export interface MemorySessionEndpointOptions<Local = unknown> extends Pick<
  RPCSessionOptions,
  "limits" | "onSendError"
> {
  /** Local object or function exposed to the opposite peer as its `remote`. */
  readonly local?: Local;
}

/**
 * Configuration options for `createMemorySessionPair()`.
 *
 * @example
 * ```ts
 * import type { MemorySessionPairOptions } from "ttunlov:rpc/memory";
 *
 * const options: MemorySessionPairOptions<unknown, { ping(): string }> = {
 *   right: {
 *     local: {
 *       ping() {
 *         return "pong";
 *       },
 *     },
 *   },
 * };
 * console.log(typeof options.right?.local?.ping);
 * ```
 */
export interface MemorySessionPairOptions<
  LeftLocal = unknown,
  RightLocal = unknown,
> extends MemoryTransportOptions {
  /** Configuration for the first (`[0]`) session in the returned pair. */
  readonly left?: MemorySessionEndpointOptions<LeftLocal>;
  /** Configuration for the second (`[1]`) session in the returned pair. */
  readonly right?: MemorySessionEndpointOptions<RightLocal>;
}

function transferMessage(message: unknown, codec: RPCCodec | undefined): unknown {
  if (codec !== undefined) {
    return codec.decode(codec.encode(message));
  }
  try {
    return clone(message);
  } catch (error: unknown) {
    throw new RPCSerializationError("Failed to clone in-memory RPC message", { cause: error });
  }
}

function toSessionOptions(
  endpoint: MemorySessionEndpointOptions | undefined,
): RPCSessionOptions | undefined {
  if (endpoint === undefined) {
    return undefined;
  }
  return {
    ...(endpoint.limits === undefined ? {} : { limits: endpoint.limits }),
    ...(endpoint.local === undefined ? {} : { local: endpoint.local }),
    ...(endpoint.onSendError === undefined ? {} : { onSendError: endpoint.onSendError }),
  };
}

/**
 * Creates a pair of connected in-memory `RPCTransport` endpoints backed by
 * `ttunlov:async/queue`. Aborting either endpoint closes both sides cleanly.
 *
 * @param options Optional wire `codec` to exercise real serialization in memory.
 * @returns Tuple of two connected `RPCTransport` endpoints.
 *
 * @example
 * ```ts
 * import { createMemoryTransportPair } from "ttunlov:rpc/memory";
 * import { createRPCSession } from "ttunlov:rpc/session";
 *
 * const [clientTransport, serverTransport] = createMemoryTransportPair();
 * await using server = createRPCSession(serverTransport, { local: { ping: () => "pong" } });
 * await using client = createRPCSession<{ ping(): string }>(clientTransport);
 * void server;
 * console.log(await client.remote.ping());
 * ```
 */
export function createMemoryTransportPair(
  options?: MemoryTransportOptions,
): readonly [RPCTransport, RPCTransport] {
  const codec = options?.codec;
  const encoding: RPCEncoding = codec === undefined ? RPC_ENCODING.structured : codec.encoding;
  const [leftToRightSend, leftToRightReceive] = createAsyncQueue<unknown>();
  const [rightToLeftSend, rightToLeftReceive] = createAsyncQueue<unknown>();

  let isClosed = false;
  let closeError: Error | undefined;

  const closePair = (reason?: unknown): void => {
    if (isClosed) {
      return;
    }
    isClosed = true;
    closeError =
      reason instanceof Error
        ? reason
        : new RPCTransportError(
            typeof reason === "string" ? reason : "In-memory RPC transport closed",
          );
    leftToRightSend[Symbol.dispose]();
    leftToRightReceive[Symbol.dispose]();
    rightToLeftSend[Symbol.dispose]();
    rightToLeftReceive[Symbol.dispose]();
  };

  const createEndpoint = (
    sender: Readonly<typeof leftToRightSend>,
    receiver: Readonly<typeof rightToLeftReceive>,
  ): RPCTransport => ({
    encoding,
    send(message: unknown): void {
      if (isClosed) {
        throw (
          closeError ?? new RPCTransportError("Cannot send on a closed in-memory RPC transport")
        );
      }
      const transferred = transferMessage(message, codec);
      sender.tryPush(transferred);
    },
    async receive(): Promise<unknown> {
      const next = await receiver.pull();
      if (next.done === true) {
        throw closeError ?? new RPCTransportError("In-memory RPC transport closed");
      }
      return next.value;
    },
    abort(reason?: unknown): void {
      closePair(reason);
    },
  });

  return [
    createEndpoint(leftToRightSend, rightToLeftReceive),
    createEndpoint(rightToLeftSend, leftToRightReceive),
  ] as const;
}

/**
 * Creates a connected pair of bidirectional `RPCSession` handles over an
 * in-memory transport pair. Remote types cross-infer automatically so
 * `[0].remote` exposes `RightLocal` and `[1].remote` exposes `LeftLocal`.
 *
 * @param options Optional shared `codec` and per-endpoint `left` / `right` session options.
 * @returns Tuple `[leftSession, rightSession]` of connected `RPCSession` handles.
 *
 * @example
 * ```ts
 * import { createMemorySessionPair } from "ttunlov:rpc/memory";
 *
 * const [client, server] = createMemorySessionPair({
 *   right: {
 *     local: {
 *       add(left: number, right: number) {
 *         return left + right;
 *       },
 *     },
 *   },
 * });
 * await using leftSession = client;
 * await using rightSession = server;
 * void rightSession;
 * console.log(await leftSession.remote.add(20, 22));
 * ```
 */
export function createMemorySessionPair<LeftLocal = unknown, RightLocal = unknown>(
  options?: MemorySessionPairOptions<LeftLocal, RightLocal>,
): readonly [RPCSession<RightLocal>, RPCSession<LeftLocal>] {
  const [leftTransport, rightTransport] = createMemoryTransportPair(
    options?.codec === undefined ? undefined : { codec: options.codec },
  );
  const leftSession = createRPCSession<RightLocal>(leftTransport, toSessionOptions(options?.left));
  const rightSession = createRPCSession<LeftLocal>(
    rightTransport,
    toSessionOptions(options?.right),
  );
  return [leftSession, rightSession] as const;
}
