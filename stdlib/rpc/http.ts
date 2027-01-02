/**
 * `ttunlov:rpc/http`: Stateless and one-shot pipelined HTTP batch RPC client
 * and server transport built on standard Web `URL`, `Request`, `Response`,
 * and `fetch`.
 *
 * @module
 */
import type { RPCCodec } from "ttunlov:rpc/codec";
import type { RPCSession, RPCSessionOptions, RPCStub, RPCTransport } from "ttunlov:rpc/types";
import { encodeText as encodeUTF8 } from "ttunlov:encoding/utf8";
import { createRPCSession as createUnscopedRPCSession } from "ttunlov:rpc/_session/session";
import { JSON_RPC_CODEC, RPC_ENCODING } from "ttunlov:rpc/codec";
import { RPCDisposedError, RPCSerializationError, RPCTransportError } from "ttunlov:rpc/errors";
import { createRPCSession } from "ttunlov:rpc/session";

const DEFAULT_MAXIMUM_BODY_BYTES = 4_194_304;

/**
 * Configuration options shared by `createHTTPClient()` and
 * `createHTTPBatchSession()`.
 *
 * @example
 * ```ts
 * import type { HTTPClientOptions } from "ttunlov:rpc/http";
 *
 * const options: HTTPClientOptions = {
 *   onRequest(request) {
 *     request.headers.set("Authorization", "Bearer token");
 *   },
 * };
 * console.log(typeof options.onRequest);
 * ```
 */
export interface HTTPClientOptions extends Pick<RPCSessionOptions, "limits" | "onSendError"> {
  /**
   * Wire codec used to encode outgoing and decode incoming batch arrays.
   *
   * @default `JSON_RPC_CODEC`
   */
  readonly codec?: RPCCodec;
  /**
   * Custom `fetch` implementation.
   *
   * @default `globalThis.fetch`
   */
  readonly fetch?: typeof globalThis.fetch;
  /** Optional hook invoked with each outgoing `Request` before `fetch()`. */
  readonly onRequest?: (request: Request) => Promise<Request | void> | Request | void;
  /** Optional hook invoked with each `Response` returned by `fetch()`. */
  readonly onResponse?: (
    response: Response,
    request: Request,
  ) => Promise<Response | void> | Response | void;
  /** Optional `AbortSignal` cancelling in-flight HTTP requests. */
  readonly signal?: AbortSignal;
}

/**
 * Configuration options shared by `createHTTPHandler()` and
 * `handleHTTPRequest()`.
 *
 * @example
 * ```ts
 * import type { HTTPHandlerOptions } from "ttunlov:rpc/http";
 *
 * const options: HTTPHandlerOptions = {
 *   maximumBodyBytes: 1_048_576,
 * };
 * console.log(options.maximumBodyBytes);
 * ```
 */
export interface HTTPHandlerOptions extends Pick<RPCSessionOptions, "limits" | "onSendError"> {
  /**
   * Wire codec used to decode incoming and encode outgoing batch arrays.
   *
   * @default `JSON_RPC_CODEC`
   */
  readonly codec?: RPCCodec;
  /**
   * Maximum accepted HTTP request body size in bytes before returning `413`.
   *
   * @default `4_194_304`
   */
  readonly maximumBodyBytes?: number;
}

/**
 * Standard Web `Request -> Promise<Response>` handler returned by
 * `createHTTPHandler()`.
 *
 * @example
 * ```ts
 * import type { HTTPHandler } from "ttunlov:rpc/http";
 * import { createHTTPHandler } from "ttunlov:rpc/http";
 *
 * const handler: HTTPHandler = createHTTPHandler({ ping: () => "pong" });
 * console.log(typeof handler);
 * ```
 */
export type HTTPHandler = (request: Request) => Promise<Response>;

function yieldToMacrotask(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

function toBodyInit(encoded: string | Readonly<Uint8Array>): string | Uint8Array {
  if (typeof encoded === "string") {
    return encoded;
  }
  return new Uint8Array(encoded);
}

function decodeBatchArray(payload: string | Readonly<Uint8Array>, codec: RPCCodec): unknown[] {
  const decoded = codec.decode(payload);
  if (!Array.isArray(decoded)) {
    throw new RPCSerializationError("HTTP RPC batch payload must decode to an array of messages");
  }
  return decoded;
}

async function readResponsePayload(
  response: Response,
  codec: RPCCodec,
): Promise<string | Uint8Array> {
  if (codec.encoding === RPC_ENCODING.binary) {
    return new Uint8Array(await response.arrayBuffer());
  }
  return response.text();
}

async function sendHTTPBatch(
  url: URL,
  batch: readonly unknown[],
  codec: RPCCodec,
  options?: HTTPClientOptions,
): Promise<unknown[]> {
  const fetchImplementation = options?.fetch ?? globalThis.fetch;
  const encodedBody = codec.encode(batch);
  let activeRequest = new Request(url, {
    body: toBodyInit(encodedBody),
    headers: { "Content-Type": codec.contentType },
    method: "POST",
    signal: options?.signal ?? null,
  });

  if (options?.onRequest !== undefined) {
    const replacement = await options.onRequest(activeRequest);
    if (replacement instanceof Request) {
      activeRequest = replacement;
    }
  }

  let activeResponse = await fetchImplementation(activeRequest);
  if (options?.onResponse !== undefined) {
    const replacement = await options.onResponse(activeResponse, activeRequest);
    if (replacement instanceof Response) {
      activeResponse = replacement;
    }
  }

  if (!activeResponse.ok) {
    throw new RPCTransportError(
      `HTTP RPC request failed with status ${String(activeResponse.status)}`,
    );
  }

  const payload = await readResponsePayload(activeResponse, codec);
  return decodeBatchArray(payload, codec);
}

function createHTTPBatchClientTransport(url: URL, options?: HTTPClientOptions): RPCTransport {
  const codec = options?.codec ?? JSON_RPC_CODEC;
  let outgoingBatch: unknown[] | null = [];
  let incomingBatch: unknown[] | null = null;
  let abortedReason: unknown;
  let isAborted = false;

  const batchPromise = (async (): Promise<void> => {
    await yieldToMacrotask();
    if (isAborted) {
      throw abortedReason;
    }
    const batch = outgoingBatch ?? [];
    outgoingBatch = null;
    if (batch.length === 0) {
      incomingBatch = [];
      return;
    }
    incomingBatch = await sendHTTPBatch(url, batch, codec, options);
  })();
  // Prevent unhandled rejection if the session is disposed before receive() awaits batchPromise.
  void batchPromise.catch(() => {});

  return {
    encoding: codec.encoding,
    send(message: unknown): void {
      if (outgoingBatch !== null) {
        outgoingBatch.push(message);
      }
    },
    async receive(): Promise<unknown> {
      if (incomingBatch === null) {
        await batchPromise;
      }
      const next = incomingBatch?.shift();
      if (next !== undefined) {
        return next;
      }
      throw new RPCTransportError("HTTP RPC batch session ended");
    },
    abort(reason?: unknown): void {
      isAborted = true;
      abortedReason = reason;
    },
  };
}

/**
 * Opens a one-shot pipelined HTTP batch RPC session against `url`. All calls
 * queued before the next macrotask travel in a single HTTP `POST` and the
 * session closes automatically once the response settles.
 *
 * @param url Target HTTP RPC endpoint `URL`.
 * @param options Optional codec, custom `fetch`, request/response hooks, signal, and limits.
 * @returns One-shot `AsyncDisposable` `RPCSession<Remote>`.
 *
 * @example
 * ```ts
 * import { createHTTPBatchSession } from "ttunlov:rpc/http";
 *
 * await using session = createHTTPBatchSession<{ ping(): string }>(
 *   new URL("https://api.example.test/rpc"),
 * );
 * console.log(session.disposed);
 * ```
 */
export function createHTTPBatchSession<Remote = unknown>(
  url: URL,
  options?: HTTPClientOptions,
): RPCSession<Remote> {
  const transport = createHTTPBatchClientTransport(url, options);
  return createUnscopedRPCSession<Remote>(transport, {
    ...(options?.limits === undefined ? {} : { limits: options.limits }),
    ...(options?.onSendError === undefined ? {} : { onSendError: options.onSendError }),
  });
}

/**
 * Creates a reusable stateless HTTP RPC client against `url`. Calls made within
 * the same macrotask automatically coalesce into a single HTTP `POST`, and
 * later calls open a fresh batch session transparently.
 *
 * @param url Target HTTP RPC endpoint `URL`.
 * @param options Optional codec, custom `fetch`, request/response hooks, signal, and limits.
 * @returns Reusable `Disposable` `RPCStub<Remote>`.
 *
 * @example
 * ```ts
 * import { createHTTPClient } from "ttunlov:rpc/http";
 *
 * using client = createHTTPClient<{ ping(): string }>(
 *   new URL("https://api.example.test/rpc"),
 * );
 * console.log(client.disposed);
 * ```
 */
export function createHTTPClient<Remote = unknown>(
  url: URL,
  options?: HTTPClientOptions,
): RPCStub<Remote> {
  let isDisposed = false;
  let activeSession: RPCSession<Remote> | undefined;

  const getActiveRemote = (): RPCStub<Remote> => {
    if (isDisposed) {
      throw new RPCDisposedError("Cannot invoke a method on a disposed HTTP RPC client");
    }
    if (activeSession === undefined || activeSession.disposed) {
      const session = createHTTPBatchSession<Remote>(url, options);
      activeSession = session;
      void (async () => {
        await yieldToMacrotask();
        if (activeSession === session) {
          activeSession = undefined;
        }
      })();
    }
    return activeSession.remote;
  };

  const createDelegatedProxy = (path: readonly string[]): unknown => {
    const invoke = (...argumentsList: readonly unknown[]): unknown => {
      let current: unknown = getActiveRemote();
      for (const segment of path) {
        if ((typeof current !== "object" && typeof current !== "function") || current === null) {
          current = undefined;
          break;
        }
        current = Reflect.get(current, segment);
      }
      if (typeof current !== "function") {
        throw new TypeError(`RPC target '${path.join(".") || "<root>"}' is not callable`);
      }
      return Reflect.apply(current, undefined, argumentsList);
    };

    return new Proxy(invoke, {
      apply(_target, _thisArgument, argumentsList: readonly unknown[]) {
        return invoke(...argumentsList);
      },
      get(_target, property): unknown {
        if (property === Symbol.dispose) {
          return () => {
            if (isDisposed) {
              return;
            }
            isDisposed = true;
            const pending = activeSession;
            activeSession = undefined;
            if (pending !== undefined) {
              void pending[Symbol.asyncDispose]();
            }
          };
        }
        if (property === "disposed") {
          return isDisposed;
        }
        if (typeof property === "symbol" || (property === "then" && path.length === 0)) {
          return undefined;
        }
        if (isDisposed) {
          throw new RPCDisposedError("Cannot access a property on a disposed HTTP RPC client");
        }
        return createDelegatedProxy([...path, property]);
      },
    });
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- delegated proxy dynamically forwards arbitrary Remote interface members
  return createDelegatedProxy([]) as RPCStub<Remote>;
}

async function readBoundedRequestPayload(
  request: Request,
  codec: RPCCodec,
  maximumBodyBytes: number,
): Promise<{ readonly payload?: string | Uint8Array; readonly tooLarge: boolean }> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && Number(declaredLength) > maximumBodyBytes) {
    return { tooLarge: true };
  }
  if (codec.encoding === RPC_ENCODING.binary) {
    const bytes = new Uint8Array(await request.arrayBuffer());
    return bytes.byteLength > maximumBodyBytes
      ? { tooLarge: true }
      : { payload: bytes, tooLarge: false };
  }
  const text = await request.text();
  return encodeUTF8(text).byteLength > maximumBodyBytes
    ? { tooLarge: true }
    : { payload: text, tooLarge: false };
}

function countIncomingPulls(messages: readonly unknown[]): number {
  let count = 0;
  for (const message of messages) {
    if (Array.isArray(message) && message[0] === "pull") {
      count += 1;
    }
  }
  return count;
}

/**
 * Handles a single incoming HTTP batch RPC `POST` request against `local`,
 * draining all pulled results and unconditionally disposing all server exports
 * before returning the `Response`.
 *
 * @param request Incoming Web `Request`.
 * @param local Local object or function exposed to the HTTP batch caller.
 * @param options Optional codec, body-size limit, session limits, and `onSendError`.
 * @returns Web `Response` carrying the encoded response batch.
 *
 * @example
 * ```ts
 * import { handleHTTPRequest } from "ttunlov:rpc/http";
 *
 * const response = await handleHTTPRequest(
 *   new Request("https://api.example.test/rpc", { method: "POST", body: "[]" }),
 *   { ping: () => "pong" },
 * );
 * console.log(response.status);
 * ```
 */
export async function handleHTTPRequest(
  request: Request,
  local: unknown,
  options?: HTTPHandlerOptions,
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  const codec = options?.codec ?? JSON_RPC_CODEC;
  const maximumBodyBytes = options?.maximumBodyBytes ?? DEFAULT_MAXIMUM_BODY_BYTES;
  const bodyResult = await readBoundedRequestPayload(request, codec, maximumBodyBytes);
  if (bodyResult.tooLarge || bodyResult.payload === undefined) {
    return new Response("Content Too Large", { status: 413 });
  }

  let incomingMessages: unknown[];
  try {
    incomingMessages = decodeBatchArray(bodyResult.payload, codec);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Invalid HTTP RPC payload";
    return new Response(message, { status: 400 });
  }

  const outgoingMessages: unknown[] = [];
  let remainingPulls = countIncomingPulls(incomingMessages);
  let resolveBatchDone: (() => void) | undefined;
  const batchDone = new Promise<void>((resolve) => {
    resolveBatchDone = resolve;
  });
  let allDelivered = false;

  const checkDone = (): void => {
    if (allDelivered && remainingPulls <= 0) {
      resolveBatchDone?.();
    }
  };

  let index = 0;
  const serverTransport: RPCTransport = {
    encoding: codec.encoding,
    send(message: unknown): void {
      outgoingMessages.push(message);
      if (Array.isArray(message)) {
        if (message[0] === "resolve" || message[0] === "reject") {
          remainingPulls -= 1;
          checkDone();
        } else if (message[0] === "abort") {
          remainingPulls = 0;
          resolveBatchDone?.();
        }
      }
    },
    receive(): Promise<unknown> {
      if (index < incomingMessages.length) {
        const next = incomingMessages[index];
        index += 1;
        return Promise.resolve(next);
      }
      allDelivered = true;
      checkDone();
      return new Promise(() => {});
    },
  };

  const session = createRPCSession(serverTransport, {
    local,
    ...(options?.limits === undefined ? {} : { limits: options.limits }),
    ...(options?.onSendError === undefined ? {} : { onSendError: options.onSendError }),
  });
  try {
    await batchDone;
    await Promise.resolve();
  } finally {
    await session[Symbol.asyncDispose]();
  }

  return new Response(toBodyInit(codec.encode(outgoingMessages)), {
    headers: { "Content-Type": codec.contentType },
    status: 200,
  });
}

/**
 * Creates a reusable `(request: Request) => Promise<Response>` HTTP RPC
 * handler bound to `local` and `options`.
 *
 * @param local Local object or function exposed to incoming HTTP RPC callers.
 * @param options Optional codec, body-size limit, session limits, and `onSendError`.
 * @returns Reusable `HTTPHandler` function.
 *
 * @example
 * ```ts
 * import { createHTTPHandler } from "ttunlov:rpc/http";
 *
 * const handler = createHTTPHandler({ ping: () => "pong" });
 * const response = await handler(
 *   new Request("https://api.example.test/rpc", { method: "POST", body: "[]" }),
 * );
 * console.log(response.status);
 * ```
 */
export function createHTTPHandler(local: unknown, options?: HTTPHandlerOptions): HTTPHandler {
  return (request: Request) => handleHTTPRequest(request, local, options);
}
