/**
 * `ttunlov:webapp/router`: Declarative, flat route definitions and composition
 * (`defineRouter`, `defineGroup`, `defineEndpoint`, `defineStream`,
 * `defineStreamChannel`) for `ttunlov:webapp/*`.
 */

import type { ServerSentEventMessage } from "ttunlov:net/sse";
import type { RequestContext } from "ttunlov:webapp/request";
import type { JoinPath } from "ttunlov:webapp/types";
import { formatServerSentEvent } from "ttunlov:net/sse";
import { joinPathname } from "ttunlov:platform/url";

/**
 * Handler invoked when a `Route` matches an incoming `Request`.
 * Returning `undefined` (or `void`) falls through to the next matching route;
 * returning `null` stops matching without a response.
 *
 * @example
 * ```ts
 * import type { EndpointCallback } from "ttunlov:webapp/router";
 *
 * const getUser: EndpointCallback<"/users/:id"> = ({ parameters }) => {
 *   return Response.json({ id: parameters.id });
 * };
 * ```
 */
export type EndpointCallback<Path extends string = string> = (
  context: RequestContext<Path>,
) => Promise<Response | null | void> | Response | null | void;

/**
 * Structured Server-Sent Event payload emitted by `defineStream()` and
 * `defineStreamChannel()`.
 *
 * @example
 * ```ts
 * import type { StreamEvent } from "ttunlov:webapp/router";
 *
 * const progressEvent: StreamEvent = {
 *   data: { step: 1, total: 3 },
 *   event: "progress",
 *   id: "job-1",
 * };
 * ```
 */
export interface StreamEvent {
  /** Payload emitted on `data:` lines. Strings are sent verbatim; other values are JSON-serialized. */
  readonly data: unknown;
  /** Optional SSE event name emitted as `event: <name>`. */
  readonly event?: string;
  /** Optional SSE event identifier emitted as `id: <id>`. */
  readonly id?: string;
  /** Optional client reconnection delay in milliseconds emitted as `retry: <ms>`. */
  readonly retryMilliseconds?: number;
}

/**
 * Optional HTTP response configuration for `defineStream()` and
 * `defineStreamChannel()`.
 *
 * @example
 * ```ts
 * import type { StreamOptions } from "ttunlov:webapp/router";
 *
 * const options: StreamOptions = {
 *   headers: { "X-Stream-Version": "1" },
 * };
 * ```
 */
export interface StreamOptions {
  /** Optional extra HTTP headers applied to the `text/event-stream` response. */
  readonly headers?: HeadersInit;
  /** Optional HTTP status code for the stream response (defaults to `200`). */
  readonly status?: number;
}

/**
 * Pull-based callback passed to `defineStream()`. May return a single
 * `StreamEvent`, a sync `Iterable<StreamEvent>`, an `AsyncIterable<StreamEvent>`,
 * or `null` / `void` to stop without opening a stream.
 *
 * @example
 * ```ts
 * import type { StreamCallback } from "ttunlov:webapp/router";
 *
 * const streamCounter: StreamCallback<"/count"> = async function* () {
 *   yield { data: { value: 1 }, event: "tick" };
 * };
 * ```
 */
export type StreamCallback<Path extends string = string> = (
  context: RequestContext<Path>,
) =>
  | AsyncIterable<StreamEvent>
  | Iterable<StreamEvent>
  | Promise<AsyncIterable<StreamEvent> | Iterable<StreamEvent> | StreamEvent | null | void>
  | StreamEvent
  | null
  | void;

/**
 * Imperative push controls passed to a `defineStreamChannel()` callback.
 *
 * @example
 * ```ts
 * import type { StreamChannelControls } from "ttunlov:webapp/router";
 *
 * function emitAndClose(controls: StreamChannelControls): void {
 *   controls.push({ data: { ready: true }, event: "ready" });
 *   controls.done();
 * }
 * ```
 */
export interface StreamChannelControls {
  /** Closes the stream cleanly after flushing all previously pushed events. */
  readonly done: () => void;
  /** Terminates the stream with an error. */
  readonly error: (reason?: unknown) => void;
  /** Enqueues a structured `StreamEvent` to be streamed to the client. */
  readonly push: (event: StreamEvent) => void;
}

/**
 * Optional cleanup callback returned by a `defineStreamChannel()` handler.
 * Invoked automatically when `done()`, `error()`, stream cancellation, or
 * `request.signal` abort terminates the channel.
 *
 * @example
 * ```ts
 * import type { StreamChannelCleanup } from "ttunlov:webapp/router";
 *
 * const cleanup: StreamChannelCleanup = () => {
 *   console.log("Stream closed");
 * };
 * ```
 */
export type StreamChannelCleanup = () => Promise<void> | void;

/**
 * Push-based callback passed to `defineStreamChannel()`. Receives the matched
 * `RequestContext` and `{ done, error, push }` controls, and may return an
 * optional cleanup callback.
 *
 * @example
 * ```ts
 * import type { StreamChannelCallback } from "ttunlov:webapp/router";
 *
 * const roomStream: StreamChannelCallback<"/rooms/:id"> = ({ parameters }, { push }) => {
 *   push({ data: { room: parameters.id }, event: "joined" });
 * };
 * ```
 */
export type StreamChannelCallback<Path extends string = string> = (
  context: RequestContext<Path>,
  controls: StreamChannelControls,
) => Promise<StreamChannelCleanup | null | void> | StreamChannelCleanup | null | void;

/**
 * Compiled, flat route entry matched linearly by a router dispatcher.
 *
 * @example
 * ```ts
 * import type { Route } from "ttunlov:webapp/router";
 *
 * const healthRoute: Route<"/health"> = {
 *   callback: () => Response.json({ status: "ok" }),
 *   path: "/health",
 *   urlPattern: new URLPattern({ pathname: "/health" }),
 * };
 * ```
 */
export interface Route<Path extends string = string> {
  /** Endpoint callback executed when `urlPattern` matches. */
  readonly callback: EndpointCallback;
  /** Normalized pathname string (including any flattened `defineGroup` prefix). */
  readonly path: Path;
  /** Precompiled `URLPattern` used for fast request matching. */
  readonly urlPattern: URLPattern;
}

/**
 * Single `Route` or arbitrarily nested read-only array of `RouteItem` entries
 * flattened by `defineRouter()` and `defineGroup()`.
 *
 * @example
 * ```ts
 * import type { RouteItem } from "ttunlov:webapp/router";
 *
 * function countRoutes(item: RouteItem): number {
 *   return Array.isArray(item) ? item.reduce((sum, entry) => sum + countRoutes(entry), 0) : 1;
 * }
 * ```
 */
export type RouteItem = Route | readonly RouteItem[];

/**
 * Extracts the union of concrete leaf `Route` types from a `Route` or
 * arbitrarily nested `RouteItem` array.
 *
 * @example
 * ```ts
 * import type { FlattenRouteItem, Route } from "ttunlov:webapp/router";
 *
 * type Leaf = FlattenRouteItem<readonly [Route<"/a">, readonly [Route<"/b">]]>;
 * ```
 */
export type FlattenRouteItem<
  Item,
  Depth extends readonly unknown[] = readonly [1, 1, 1, 1, 1, 1, 1, 1],
> = Depth extends readonly [unknown, ...infer Rest]
  ? Item extends Route
    ? Item
    : Item extends readonly (infer Element)[]
      ? FlattenRouteItem<Element, Rest>
      : never
  : Route;

/**
 * Prefixes a `Route`'s `path` type with `Prefix` while preserving all extra
 * metadata properties (such as `RPCRoute` type carriers).
 *
 * @example
 * ```ts
 * import type { PrefixRoute, Route } from "ttunlov:webapp/router";
 *
 * type Prefixed = PrefixRoute<"/api", Route<"/health">>;
 * ```
 */
export type PrefixRoute<Prefix extends string, Entry extends Route> =
  Entry extends Route<infer Path>
    ? Omit<Entry, "path"> & { readonly path: JoinPath<Prefix, Path> }
    : never;

/**
 * Flat, immutable list of compiled `Route` entries produced by `defineRouter()`.
 *
 * @example
 * ```ts
 * import type { Router } from "ttunlov:webapp/router";
 *
 * const emptyRouter: Router = [];
 * ```
 */
export type Router = readonly Route[];

const TEXT_ENCODER = new TextEncoder();

function getStreamIterator(
  candidate: unknown,
): AsyncIterator<StreamEvent> | Iterator<StreamEvent> | null {
  if (typeof candidate !== "object" || candidate === null) {
    return null;
  }
  if (
    Symbol.asyncIterator in candidate &&
    typeof (candidate as { readonly [Symbol.asyncIterator]: unknown })[Symbol.asyncIterator] ===
      "function"
  ) {
    return (candidate as AsyncIterable<StreamEvent>)[Symbol.asyncIterator]();
  }
  if (
    Symbol.iterator in candidate &&
    typeof (candidate as { readonly [Symbol.iterator]: unknown })[Symbol.iterator] === "function"
  ) {
    return (candidate as Iterable<StreamEvent>)[Symbol.iterator]();
  }
  return null;
}

function encodeStreamEvent(event: StreamEvent): string {
  const serializedData =
    typeof event.data === "string" ? event.data : (JSON.stringify(event.data) ?? "null");
  const retryMilliseconds =
    event.retryMilliseconds !== undefined &&
    Number.isFinite(event.retryMilliseconds) &&
    event.retryMilliseconds >= 0
      ? Math.trunc(event.retryMilliseconds)
      : undefined;
  const message: ServerSentEventMessage = {
    data: serializedData,
    ...(event.event === undefined ? {} : { event: event.event }),
    ...(event.id === undefined ? {} : { id: event.id }),
    ...(retryMilliseconds === undefined ? {} : { retryMilliseconds }),
  };
  return formatServerSentEvent(message);
}

function createStreamHeaders(options?: StreamOptions): Headers {
  const headers = new Headers({
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream; charset=utf-8",
  });
  if (options?.headers !== undefined) {
    new Headers(options.headers).forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return headers;
}

function createStreamResponse(
  output: AsyncIterable<StreamEvent> | Iterable<StreamEvent> | StreamEvent,
  options?: StreamOptions,
): Response {
  const headers = createStreamHeaders(options);
  const status = options?.status ?? 200;
  const iterator = getStreamIterator(output);

  if (iterator !== null) {
    let isCancelled = false;

    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (isCancelled) {
          return;
        }
        try {
          const step = await iterator.next();
          if (isCancelled) {
            return;
          }
          if (step.done) {
            controller.close();
          } else {
            controller.enqueue(TEXT_ENCODER.encode(encodeStreamEvent(step.value)));
          }
        } catch (thrownError) {
          controller.error(thrownError);
        }
      },
      async cancel() {
        isCancelled = true;
        if (typeof iterator.return === "function") {
          await iterator.return();
        }
      },
    });

    return new Response(body, { headers, status });
  }

  const singleBody = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(TEXT_ENCODER.encode(encodeStreamEvent(output as StreamEvent)));
      controller.close();
    },
  });

  return new Response(singleBody, { headers, status });
}

/**
 * Flattens one or more `Route` or nested `RouteItem` values into a single
 * flat, immutable `Router`.
 *
 * @param routes Routes or grouped route lists to flatten.
 * @returns Flat read-only `Router`.
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineGroup, defineRouter } from "ttunlov:webapp/router";
 *
 * const router = defineRouter(
 *   defineEndpoint("/health", () => Response.json({ status: "ok" })),
 *   defineGroup(
 *     "/api",
 *     defineEndpoint("/users/:id", ({ parameters }) => Response.json({ id: parameters.id })),
 *   ),
 * );
 * ```
 */
export function defineRouter<const Routes extends readonly RouteItem[]>(
  ...routes: Routes
): readonly FlattenRouteItem<Routes[number]>[] {
  return (routes as readonly unknown[]).flat(Infinity) as unknown as readonly FlattenRouteItem<
    Routes[number]
  >[];
}

function prefixSingleRoute(route: Route, prefix: string): Route {
  const joinedPath = joinPathname(prefix, route.path);
  return {
    ...route,
    path: joinedPath,
    urlPattern: new URLPattern({ pathname: joinedPath }),
  };
}

/**
 * Flattens `routes` and prepends `prefix` onto every descendant route's `path`
 * and compiled `urlPattern`.
 *
 * @param prefix Pathname prefix prepended to every child route (for example `"/api/v1"`).
 * @param routes Child routes or nested groups to prefix and flatten.
 * @returns Flat read-only array of prefixed `Route` entries.
 *
 * @example
 * ```ts
 * import { defineEndpoint, defineGroup } from "ttunlov:webapp/router";
 *
 * const apiRoutes = defineGroup(
 *   "/api/v1",
 *   defineEndpoint("/health", () => Response.json({ status: "ok" })),
 *   defineEndpoint("/users/:id", ({ parameters }) => Response.json({ id: parameters.id })),
 * );
 * ```
 */
export function defineGroup<const Prefix extends string, const Routes extends readonly RouteItem[]>(
  prefix: Prefix,
  ...routes: Routes
): readonly PrefixRoute<Prefix, FlattenRouteItem<Routes[number]>>[] {
  const flatRoutes = defineRouter(...routes);

  if (prefix.length === 0 || prefix === "/") {
    return flatRoutes as unknown as readonly PrefixRoute<
      Prefix,
      FlattenRouteItem<Routes[number]>
    >[];
  }

  return flatRoutes.map((route) =>
    prefixSingleRoute(route, prefix),
  ) as unknown as readonly PrefixRoute<Prefix, FlattenRouteItem<Routes[number]>>[];
}

/**
 * Defines a leaf HTTP endpoint route backed by a precompiled
 * `URLPattern`, inferring `:parameter` names directly from `path`.
 *
 * @param path Pathname pattern (for example `"/users/:id"`).
 * @param callback Handler invoked when `path` matches an incoming request.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import { defineEndpoint } from "ttunlov:webapp/router";
 *
 * const userRoute = defineEndpoint("/users/:id", ({ parameters }) => {
 *   return Response.json({ id: parameters.id });
 * });
 * ```
 */
export function defineEndpoint<const Path extends string>(
  path: Path,
  callback: EndpointCallback<Path>,
): Route<Path> {
  return {
    callback: callback as EndpointCallback,
    path,
    urlPattern: new URLPattern({ pathname: path }),
  };
}

/**
 * Defines a pull-based Server-Sent Events (`text/event-stream`) route backed by
 * a precompiled `URLPattern`. The callback may return a single
 * structured `StreamEvent`, a sync `Iterable<StreamEvent>`, an
 * `AsyncIterable<StreamEvent>`, or `null` / `void` to stop without a response.
 *
 * @param path Pathname pattern (for example `"/events/progress/:jobID"`).
 * @param callback Pull-based stream callback.
 * @param options Optional extra headers and HTTP status code.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import { defineStream } from "ttunlov:webapp/router";
 *
 * const progressRoute = defineStream("/events/:jobID", async function* ({ parameters }) {
 *   yield { data: { jobID: parameters.jobID, step: 1 }, event: "progress" };
 * });
 * ```
 */
export function defineStream<const Path extends string>(
  path: Path,
  callback: StreamCallback<Path>,
  options?: StreamOptions,
): Route<Path> {
  return defineEndpoint(path, async (context) => {
    const output = await callback(context);
    if (output === null || output === undefined) {
      return null;
    }
    return createStreamResponse(output, options);
  });
}

/**
 * Defines a push-based Server-Sent Events (`text/event-stream`) route backed by
 * an internal async queue and automatic lifecycle cleanup. The callback
 * receives `{ done, error, push }` controls and may return a cleanup function
 * that runs on `done()`, `error()`, stream cancellation, or client
 * `request.signal` abort.
 *
 * @param path Pathname pattern (for example `"/events/rooms/:roomID"`).
 * @param callback Push-based channel callback.
 * @param options Optional extra headers and HTTP status code.
 * @returns Compiled `Route` entry.
 *
 * @example
 * ```ts
 * import { defineStreamChannel } from "ttunlov:webapp/router";
 *
 * const roomRoute = defineStreamChannel("/rooms/:id", ({ parameters }, { done, push }) => {
 *   push({ data: { joined: parameters.id }, event: "connected" });
 *   done();
 * });
 * ```
 */
export function defineStreamChannel<const Path extends string>(
  path: Path,
  callback: StreamChannelCallback<Path>,
  options?: StreamOptions,
): Route<Path> {
  return defineStream(
    path,
    (context) => {
      const { signal } = context.request;
      const queue: StreamEvent[] = [];

      let isDone = false;
      let hasError = false;
      let thrownError: unknown;
      let waitingResolve: (() => void) | null = null;

      const wakeUp = (): void => {
        waitingResolve?.();
        waitingResolve = null;
      };

      const done = (): void => {
        isDone = true;
        wakeUp();
      };

      const error = (reason?: unknown): void => {
        hasError = true;
        thrownError = reason;
        isDone = true;
        wakeUp();
      };

      const push = (event: StreamEvent): void => {
        if (isDone) {
          return;
        }
        queue.push(event);
        wakeUp();
      };

      let cleanup: StreamChannelCleanup | null | void = null;
      let isStarted = false;
      let hasCleanedUp = false;

      const runCleanup = async (): Promise<void> => {
        if (hasCleanedUp) {
          return;
        }
        hasCleanedUp = true;
        signal.removeEventListener("abort", done);
        if (typeof cleanup === "function") {
          await cleanup();
        }
      };

      const pullNext = async (): Promise<IteratorResult<StreamEvent, void>> => {
        if (!isStarted) {
          isStarted = true;
          if (signal.aborted) {
            done();
          } else {
            signal.addEventListener("abort", done);
          }
          try {
            cleanup = await callback(context, { done, error, push });
          } catch (startError) {
            await runCleanup();
            throw startError;
          }
        }

        if (hasError) {
          await runCleanup();
          throw thrownError;
        }
        const queuedEvent = queue.shift();
        if (queuedEvent !== undefined) {
          return { done: false, value: queuedEvent };
        }
        if (isDone) {
          await runCleanup();
          return { done: true, value: undefined };
        }
        await new Promise<void>((resolve) => {
          waitingResolve = resolve;
        });
        return pullNext();
      };

      const iterable: AsyncIterable<StreamEvent> = {
        [Symbol.asyncIterator](): AsyncIterator<StreamEvent, void, void> {
          return {
            next: pullNext,
            async return(): Promise<IteratorResult<StreamEvent, void>> {
              done();
              await runCleanup();
              return { done: true, value: undefined };
            },
          };
        },
      };

      return iterable;
    },
    options,
  );
}
