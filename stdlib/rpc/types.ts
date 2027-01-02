/**
 * `ttunlov:rpc/types`: Shared transport, session, call-context, target, stub,
 * and pipelined promise interfaces for `ttunlov:rpc/*`.
 *
 * @module
 */
import type { RPCEncoding } from "ttunlov:rpc/codec";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";

/**
 * Property traversal path used when invoking a nested method or property on a
 * remote target (for example `["users", "getProfile"]`).
 *
 * @example
 * ```ts
 * import type { RPCPropertyPath } from "ttunlov:rpc/types";
 *
 * const path: RPCPropertyPath = ["users", "getProfile"];
 * console.log(path.join("."));
 * ```
 */
export type RPCPropertyPath = readonly (string | number)[];

/**
 * Logical message-level transport consumed by `createRPCSession()`.
 *
 * @example
 * ```ts
 * import type { RPCTransport } from "ttunlov:rpc/types";
 * import { RPC_ENCODING } from "ttunlov:rpc/codec";
 *
 * const transport: RPCTransport = {
 *   encoding: RPC_ENCODING.structured,
 *   send(_message) {},
 *   receive() {
 *     return new Promise(() => {});
 *   },
 * };
 * console.log(transport.encoding);
 * ```
 */
export interface RPCTransport {
  /**
   * Encoding level expected by `send()` and returned by `receive()`.
   *
   * @default `"json"`
   */
  readonly encoding?: RPCEncoding;
  /** Sends one logical RPC protocol message to the remote peer. */
  readonly send: (message: unknown) => void | Promise<void>;
  /** Waits for the next logical RPC protocol message and rejects when disconnected. */
  readonly receive: () => Promise<unknown>;
  /** Optional hook signaling unrecoverable shutdown so the transport can flush and close. */
  readonly abort?: (reason?: unknown) => void;
}

/**
 * Active per-call metadata exposed via `getRPCCallContext()` inside an RPC
 * handler.
 *
 * @example
 * ```ts
 * import type { RPCCallContext } from "ttunlov:rpc/types";
 * import { getRPCCallContext } from "ttunlov:rpc/session";
 *
 * function readSignal(): AbortSignal {
 *   const context: RPCCallContext = getRPCCallContext();
 *   return context.signal;
 * }
 * console.log(typeof readSignal);
 * ```
 */
export interface RPCCallContext {
  /** Property path invoked on the local target. */
  readonly path: RPCPropertyPath;
  /** Aborts when the caller cancels the call or the session closes. */
  readonly signal: AbortSignal;
}

/**
 * Safety limits enforced by an RPC session to bound untrusted peer resource
 * usage.
 *
 * @example
 * ```ts
 * import type { RPCSessionLimits } from "ttunlov:rpc/types";
 *
 * const limits: RPCSessionLimits = {
 *   maximumDepth: 32,
 *   maximumExports: 1024,
 *   maximumImports: 1024,
 * };
 * console.log(limits.maximumDepth);
 * ```
 */
export interface RPCSessionLimits {
  /** Maximum nesting depth allowed when serializing or evaluating RPC values. */
  readonly maximumDepth?: number;
  /** Maximum number of simultaneous local exports held for the remote peer. */
  readonly maximumExports?: number;
  /** Maximum number of simultaneous remote imports tracked by this session. */
  readonly maximumImports?: number;
}

/**
 * Configuration options for `createRPCSession()`.
 *
 * @example
 * ```ts
 * import type { RPCSessionOptions } from "ttunlov:rpc/types";
 *
 * const options: RPCSessionOptions = {
 *   local: {
 *     ping() {
 *       return "pong";
 *     },
 *   },
 * };
 * console.log(typeof options.local);
 * ```
 */
export interface RPCSessionOptions {
  /** Optional safety limits bounding payload depth and table sizes. */
  readonly limits?: RPCSessionLimits;
  /** Local object or function exposed to the remote peer as its `session.remote`. */
  readonly local?: unknown;
  /** Optional hook to observe, redact, or replace errors before they cross the wire. */
  readonly onSendError?: (error: unknown) => Error | void;
}

/**
 * Branded object type returned by `byReference()` indicating that the object
 * stays pinned on the exporting peer and crosses RPC as a disposable stub.
 *
 * @example
 * ```ts
 * import type { RPCTarget } from "ttunlov:rpc/types";
 * import { byReference } from "ttunlov:rpc/session";
 *
 * const target: RPCTarget<{ ping(): string }> = byReference({
 *   ping() {
 *     return "pong";
 *   },
 * });
 * console.log(target.ping());
 * ```
 */
export type RPCTarget<Target extends object> = Target & {
  readonly __rpcTargetBrand: true;
};

type RPCBuiltinValue =
  | Date
  | Error
  | RegExp
  | Readonly<Uint8Array>
  | Uint8Array
  | URL
  | bigint
  | boolean
  | null
  | number
  | string
  | undefined;

type UnwrapRPCPromise<Value> = Value extends RPCPromise<infer Inner> ? Inner : Awaited<Value>;

type ElementOf<Value> = Value extends readonly (infer Element)[]
  ? Element
  : Value extends null | undefined
    ? never
    : Value;

/**
 * Transforms a remote return type into its client-side resolved value:
 * `RPCTarget<T>` becomes `RPCStub<T>`, bare functions become callable stubs,
 * and plain data objects are unwrapped recursively.
 *
 * @example
 * ```ts
 * import type { RPCResolved } from "ttunlov:rpc/types";
 *
 * type Greeting = RPCResolved<{ readonly message: string }>;
 * const greeting: Greeting = { message: "hello" };
 * console.log(greeting.message);
 * ```
 */
export type RPCResolved<Value> =
  Value extends RPCTarget<infer Inner>
    ? RPCStub<Inner>
    : Value extends (...argumentsList: infer Arguments) => infer Return
      ? RPCStub<(...argumentsList: Arguments) => Return>
      : Value extends RPCBuiltinValue
        ? Value
        : Value extends ReadonlyMap<infer Key, infer Entry>
          ? Map<RPCResolved<Key>, RPCResolved<Entry>>
          : Value extends ReadonlySet<infer Entry>
            ? Set<RPCResolved<Entry>>
            : Value extends readonly (infer Element)[]
              ? readonly RPCResolved<Element>[]
              : Value extends object
                ? { readonly [Key in keyof Value]: RPCResolved<Value[Key]> }
                : Value;

type RPCMethodArgument<Argument> = Argument | RPCPromise<Argument>;

type RPCMethodArguments<Arguments extends readonly unknown[]> = Arguments extends readonly []
  ? readonly []
  : Arguments extends readonly [infer Head, ...infer Tail extends readonly unknown[]]
    ? readonly [RPCMethodArgument<Head>, ...RPCMethodArguments<Tail>]
    : number extends Arguments["length"]
      ? readonly RPCMethodArgument<Arguments[number]>[]
      : Arguments extends readonly [(infer Head)?, ...infer Tail extends readonly unknown[]]
        ? readonly [RPCMethodArgument<Head>?, ...RPCMethodArguments<Tail>]
        : readonly RPCMethodArgument<Arguments[number]>[];

type RPCStubProperties<Target> = {
  readonly [Key in keyof Target as Key extends symbol ? never : Key]: Target[Key] extends (
    ...argumentsList: infer Arguments
  ) => infer Return
    ? (...argumentsList: RPCMethodArguments<Arguments>) => RPCPromise<Awaited<Return>>
    : Target[Key] extends object
      ? RPCStub<Target[Key]> & RPCPromise<Target[Key]>
      : RPCPromise<Target[Key]>;
};

/**
 * Pipelined, `Disposable` proxy representing a remote capability target or
 * function.
 *
 * @example
 * ```ts
 * import type { RPCStub } from "ttunlov:rpc/types";
 *
 * type PingStub = RPCStub<{ ping(): string }>;
 * const label: keyof PingStub = "ping";
 * console.log(label);
 * ```
 */
export type RPCStub<Target> = Disposable &
  (Target extends (...argumentsList: infer Arguments) => infer Return
    ? (...argumentsList: RPCMethodArguments<Arguments>) => RPCPromise<Awaited<Return>>
    : Target extends object
      ? RPCStubProperties<Target>
      : unknown);

type PipelinedMembers<Value> =
  Value extends RPCTarget<infer Inner>
    ? RPCStubProperties<Inner>
    : Value extends RPCBuiltinValue
      ? unknown
      : Value extends readonly unknown[]
        ? unknown
        : Value extends object
          ? RPCStubProperties<Value>
          : unknown;

/**
 * Lazy, pipelined promise returned by remote RPC invocations. Supports
 * awaiting, property and method chaining before resolution, single-round-trip
 * `.map()`, and `using` disposal.
 *
 * @example
 * ```ts
 * import type { RPCPromise } from "ttunlov:rpc/types";
 *
 * type NamePromise = RPCPromise<string>;
 * const check: keyof NamePromise = "then";
 * console.log(check);
 * ```
 */
export type RPCPromise<Value> = Disposable &
  Readonly<PromiseLike<RPCResolved<Value>>> & {
    /**
     * Maps each element of a remote array (or non-nullish value) on the remote
     * peer in a single round trip.
     */
    readonly map: <Mapped>(
      callback: (item: RPCPromise<ElementOf<Value>>) => Mapped,
    ) => RPCPromise<readonly UnwrapRPCPromise<Mapped>[]>;
  } & PipelinedMembers<Value>;

/**
 * Active bidirectional RPC session handle returned by `createRPCSession()`.
 *
 * @example
 * ```ts
 * import type { RPCSession } from "ttunlov:rpc/types";
 *
 * type PingSession = RPCSession<{ ping(): string }>;
 * const field: keyof PingSession = "remote";
 * console.log(field);
 * ```
 */
export interface RPCSession<Remote = unknown> extends AsyncDisposable {
  /** `true` once the session has closed or disposal has started. */
  readonly disposed: boolean;
  /** Typed remote stub representing the peer's `local` object. */
  readonly remote: RPCStub<Remote>;
  /**
   * Subscribes to session close notifications. `reason` is `undefined` on a
   * clean shutdown or an `Error` when closed due to a transport or protocol failure.
   */
  readonly onClose: (handler: (reason: Error | undefined) => void) => Disposable;
}
