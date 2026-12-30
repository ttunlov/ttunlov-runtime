/**
 * Shared types, constants, and error classes for webapp RPC routes and clients.
 *
 * @module
 * @internal
 */

import type { Route, StreamChannelCleanup } from "ttunlov:webapp/router";
import type { TrimSlashes } from "ttunlov:webapp/types";

/**
 * Discriminant values identifying each RPC route kind.
 *
 * @example
 * ```ts
 * import { RPC_KIND } from "ttunlov:webapp/rpc";
 *
 * console.log(RPC_KIND.procedure); // "procedure"
 * ```
 */
export const RPC_KIND = {
  aggregate: "aggregate",
  form: "form",
  procedure: "procedure",
  subscription: "subscription",
} as const;

/**
 * Union of supported RPC route kinds derived from `RPC_KIND`.
 *
 * @example
 * ```ts
 * import type { RPCKind } from "ttunlov:webapp/rpc";
 *
 * const kind: RPCKind = "procedure";
 * ```
 */
export type RPCKind = (typeof RPC_KIND)[keyof typeof RPC_KIND];

/**
 * Error thrown by `createRPCClient()` when a remote RPC endpoint returns a
 * non-2xx HTTP status or malformed RPC payload.
 *
 * @example
 * ```ts
 * import { RPCError } from "ttunlov:webapp/rpc";
 *
 * const error = new RPCError("Unauthorized", 401);
 * ```
 */
export class RPCError extends Error {
  /** HTTP status code returned by the server. */
  public readonly status: number;

  public constructor(message: string, status: number, options?: ErrorOptions) {
    super(message, options);
    this.name = "RPCError";
    this.status = status;
  }
}

/**
 * Compiled `Route` carrying phantom RPC metadata for `createRPCClient<typeof router>()`.
 *
 * @example
 * ```ts
 * import type { RPCRoute } from "ttunlov:webapp/rpc";
 *
 * type PingRoute = RPCRoute<"/rpc/ping", "procedure", void, string>;
 * ```
 */
export interface RPCRoute<
  Path extends string = string,
  Kind extends RPCKind = RPCKind,
  Input = unknown,
  Output = unknown,
> extends Route<Path> {
  /** Phantom type-level metadata consumed by `RPCClient<typeof router>`. */
  readonly __rpc: {
    readonly input: Input;
    readonly kind: Kind;
    readonly output: Output;
  };
  /** Runtime discriminant identifying the RPC route kind. */
  readonly kind: Kind;
}

/**
 * Server handler for `defineProcedure()`.
 *
 * @example
 * ```ts
 * import type { ProcedureCallback } from "ttunlov:webapp/rpc";
 *
 * const doubleValue: ProcedureCallback<number, number> = (value) => value * 2;
 * ```
 */
export type ProcedureCallback<Input, Output> = (input: Input) => Promise<Output> | Output;

/**
 * Server handler for `defineAggregate()`. Receives all inputs coalesced in one
 * batch and returns either a positional array of outputs or a lookup function
 * mapping each input to its output.
 *
 * @example
 * ```ts
 * import type { AggregateCallback } from "ttunlov:webapp/rpc";
 *
 * const batchLookup: AggregateCallback<string, number> = (keys) => keys.map((key) => key.length);
 * ```
 */
export type AggregateCallback<Input, Output> = (
  inputs: readonly Input[],
) =>
  | Promise<readonly Output[] | ((input: Input) => Output)>
  | readonly Output[]
  | ((input: Input) => Output);

/**
 * Pull-based server handler for `defineSubscription()`.
 *
 * @example
 * ```ts
 * import type { SubscriptionCallback } from "ttunlov:webapp/rpc";
 *
 * const countTo: SubscriptionCallback<number, number> = async function* (limit) {
 *   for (let value = 1; value <= limit; value += 1) {
 *     yield value;
 *   }
 * };
 * ```
 */
export type SubscriptionCallback<Input, Event> = (
  input: Input,
) => AsyncIterable<Event> | Iterable<Event> | Promise<AsyncIterable<Event> | Iterable<Event>>;

/**
 * Typed push controls passed to a `defineSubscriptionChannel()` handler.
 *
 * @example
 * ```ts
 * import type { SubscriptionChannelControls } from "ttunlov:webapp/rpc";
 *
 * function sendTick(controls: SubscriptionChannelControls<number>): void {
 *   controls.push(1);
 *   controls.done();
 * }
 * ```
 */
export interface SubscriptionChannelControls<Event> {
  /** Closes the subscription cleanly once all queued events have been flushed. */
  readonly done: () => void;
  /** Terminates the subscription with an error. */
  readonly error: (reason?: unknown) => void;
  /** Enqueues a typed event to be streamed to the client. */
  readonly push: (event: Event) => void;
}

/**
 * Push-based server handler for `defineSubscriptionChannel()`. Receives the
 * typed input and `{ done, error, push }` controls and may return a cleanup
 * function invoked on `done()`, `error()`, stream cancellation, or client abort.
 *
 * @example
 * ```ts
 * import type { SubscriptionChannelCallback } from "ttunlov:webapp/rpc";
 *
 * const roomFeed: SubscriptionChannelCallback<string, string> = (room, { done, push }) => {
 *   push(`joined:${room}`);
 *   done();
 * };
 * ```
 */
export type SubscriptionChannelCallback<Input, Event> = (
  input: Input,
  controls: SubscriptionChannelControls<Event>,
) => Promise<StreamChannelCleanup | null | void> | StreamChannelCleanup | null | void;

/**
 * Server handler for `defineForm()`.
 *
 * @example
 * ```ts
 * import type { FormCallback } from "ttunlov:webapp/rpc";
 *
 * const saveTitle: FormCallback<string> = (formData) => String(formData.get("title") ?? "");
 * ```
 */
export type FormCallback<Output> = (formData: FormData) => Promise<Output> | Output;

/**
 * Per-call transport options accepted by generated RPC client methods.
 *
 * @example
 * ```ts
 * import type { RPCCallOptions } from "ttunlov:webapp/rpc";
 *
 * const options: RPCCallOptions = { signal: new AbortController().signal };
 * ```
 */
export interface RPCCallOptions {
  /** Optional `AbortSignal` cancelling the underlying request or subscription. */
  readonly signal?: AbortSignal;
}

/**
 * Client handle exposed for `defineForm()` routes, supporting both progressive
 * enhancement (`<form action={...} method="POST">`) and typed JS submission.
 *
 * @example
 * ```ts
 * import type { RPCFormHandle } from "ttunlov:webapp/rpc";
 *
 * type CreatePostForm = RPCFormHandle<{ readonly id: string }>;
 * ```
 */
export interface RPCFormHandle<Output> {
  /** Target endpoint URL string suitable for `<form action={...}>`. */
  readonly action: string;
  /** HTTP method suitable for `<form method={...}>`. */
  readonly method: "POST";
  /** Submits `formData` to the form RPC endpoint and resolves with its typed output. */
  readonly submit: (formData: FormData, options?: RPCCallOptions) => Promise<Output>;
}

/**
 * Configuration options for `createRPCClient()`.
 *
 * @example
 * ```ts
 * import { createRPCClient } from "ttunlov:webapp/rpc";
 *
 * const client = createRPCClient({
 *   onRequest: (request) => {
 *     request.headers.set("Authorization", "Bearer token");
 *   },
 *   url: new URL("https://api.example.test"),
 * });
 * ```
 */
export interface RPCClientOptions {
  /**
   * Custom `fetch` implementation.
   *
   * @default `globalThis.fetch`
   */
  readonly fetch?: typeof globalThis.fetch;
  /** Hook invoked with every constructed `Request` before `fetch()`. Return a `Request` to replace it. */
  readonly onRequest?: (request: Request) => Promise<Request | void> | Request | void;
  /** Hook invoked with every `Response` returned by `fetch()`. Return a `Response` to replace it. */
  readonly onResponse?: (
    response: Response,
    request: Request,
  ) => Promise<Response | void> | Response | void;
  /**
   * Base origin/URL for RPC requests.
   *
   * @default `new URL(location.href)` in browser environments
   */
  readonly url?: URL;
}

type RPCMetadataCarrier<
  Path extends string = string,
  Kind extends RPCKind = RPCKind,
  Input = unknown,
  Output = unknown,
> = Pick<RPCRoute<Path, Kind, Input, Output>, "__rpc" | "path">;

type RPCInvoker<Input, Result> = [Input] extends [void]
  ? (input?: void, options?: RPCCallOptions) => Result
  : (input: Input, options?: RPCCallOptions) => Result;

type RPCLeaf<Entry> =
  Entry extends RPCMetadataCarrier<string, "form", FormData, infer Output>
    ? RPCFormHandle<Output>
    : Entry extends RPCMetadataCarrier<string, "subscription", infer Input, infer Event>
      ? RPCInvoker<Input, AsyncIterable<Event>>
      : Entry extends RPCMetadataCarrier<
            string,
            "aggregate" | "procedure",
            infer Input,
            infer Output
          >
        ? RPCInvoker<Input, Promise<Output>>
        : never;

type PathToNestedRecord<Path extends string, Leaf> = Path extends `${infer Head}/${infer Tail}`
  ? { readonly [Key in Head]: PathToNestedRecord<Tail, Leaf> }
  : Path extends ""
    ? never
    : { readonly [Key in Path]: Leaf };

type UnionToIntersection<Union> = (
  Union extends unknown ? (argument: Union) => void : never
) extends (argument: infer Intersection) => void
  ? Intersection
  : never;

/**
 * Nested dot-notation client type inferred from a server `Router` tuple,
 * exposing only `RPCRoute` entries and ignoring non-RPC endpoints, streams,
 * and views.
 *
 * @example
 * ```ts
 * import type { RPCClient } from "ttunlov:webapp/rpc";
 *
 * type EmptyClient = RPCClient<readonly []>;
 * ```
 */
export type RPCClient<RouterType extends readonly Route[]> = UnionToIntersection<
  RouterType[number] extends infer Entry
    ? Entry extends RPCMetadataCarrier<infer Path, RPCKind, unknown, unknown>
      ? PathToNestedRecord<TrimSlashes<Path>, RPCLeaf<Entry>>
      : never
    : never
>;
