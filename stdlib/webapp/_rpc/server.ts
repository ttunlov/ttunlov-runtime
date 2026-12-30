/**
 * Server-side RPC route definition helpers for procedures, aggregates, subscriptions, and forms.
 *
 * @module
 * @internal
 */

import type {
  AggregateCallback,
  FormCallback,
  ProcedureCallback,
  RPCKind,
  RPCRoute,
  SubscriptionCallback,
  SubscriptionChannelCallback,
} from "ttunlov:webapp/_rpc/types";
import type { Route } from "ttunlov:webapp/router";
import { HTTPRedirect } from "ttunlov:net/_http/types";
import { toURL } from "ttunlov:platform/url";
import { extractErrorStatus } from "ttunlov:webapp/_internal";
import { RPC_KIND } from "ttunlov:webapp/_rpc/types";
import { withRequestContext } from "ttunlov:webapp/request";
import { defineEndpoint, defineStream, defineStreamChannel } from "ttunlov:webapp/router";

function extractErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return typeof error === "string" && error.length > 0 ? error : "Internal Server Error";
}

function createErrorResponse(error: unknown): Response {
  if (error instanceof HTTPRedirect) {
    return error.toResponse();
  }
  const status = extractErrorStatus(error);
  return Response.json({ error: extractErrorMessage(error) }, { status });
}

async function readRPCEnvelope(request: Request): Promise<{
  readonly hasInputs: boolean;
  readonly input: unknown;
  readonly inputs: readonly unknown[];
}> {
  const rawText = await request.text();
  if (rawText.trim().length === 0) {
    return { hasInputs: false, input: undefined, inputs: [] };
  }
  const parsed = JSON.parse(rawText) as {
    readonly input?: unknown;
    readonly inputs?: readonly unknown[];
  };
  if (Array.isArray(parsed.inputs)) {
    return { hasInputs: true, input: undefined, inputs: parsed.inputs };
  }
  return { hasInputs: false, input: parsed.input, inputs: [] };
}

async function readSubscriptionInput<Input>(request: Request): Promise<Input> {
  if (request.method === "GET") {
    const url = toURL(request.url);
    const encoded = url.searchParams.get("input");
    return (encoded === null ? undefined : JSON.parse(encoded)) as Input;
  }
  const envelope = await readRPCEnvelope(request);
  return envelope.input as Input;
}

function attachRPCMetadata<const Path extends string, Kind extends RPCKind, Input, Output>(
  route: Route<Path>,
  kind: Kind,
): RPCRoute<Path, Kind, Input, Output> {
  return {
    ...route,
    __rpc: undefined as unknown as RPCRoute<Path, Kind, Input, Output>["__rpc"],
    kind,
  };
}

function definePostRPCRoute<const Path extends string, Kind extends RPCKind, Input, Output>(
  path: Path,
  kind: Kind,
  handler: (request: Request) => Promise<Response>,
): RPCRoute<Path, Kind, Input, Output> {
  const route = defineEndpoint<Path>(
    path,
    withRequestContext(async (context) => {
      if (context.request.method !== "POST") {
        return Response.json({ error: "Method Not Allowed" }, { status: 405 });
      }
      try {
        return await handler(context.request);
      } catch (thrownError) {
        return createErrorResponse(thrownError);
      }
    }),
  );

  return attachRPCMetadata<Path, Kind, Input, Output>(route, kind);
}

/**
 * Defines a typed 1:1 RPC procedure route (`Input -> Promise<Output>`).
 * Runs inside `withRequestContext` so `getRequestContext()` is available
 * throughout the handler call stack.
 *
 * @param path Pathname segment or pattern (for example `"/list"`).
 * @param callback Procedure implementation receiving the typed input.
 * @returns Compiled `RPCRoute` entry.
 *
 * @example
 * ```ts
 * import { defineProcedure } from "ttunlov:webapp/rpc";
 *
 * const listPosts = defineProcedure("/list", (input: { readonly limit: number }) => {
 *   return { count: input.limit };
 * });
 * ```
 */
export function defineProcedure<const Path extends string, Input = void, Output = void>(
  path: Path,
  callback: ProcedureCallback<Input, Output>,
): RPCRoute<Path, "procedure", Input, Output> {
  return definePostRPCRoute<Path, "procedure", Input, Output>(
    path,
    RPC_KIND.procedure,
    async (request) => {
      const envelope = await readRPCEnvelope(request);
      if (envelope.hasInputs) {
        const results = await Promise.all(envelope.inputs.map((item) => callback(item as Input)));
        return Response.json({ results });
      }
      const result = await callback(envelope.input as Input);
      return Response.json({ result });
    },
  );
}

/**
 * Defines an auto-batched RPC aggregate route. Concurrent client calls within
 * the same microtask coalesce into a single HTTP request. The server receives
 * `readonly Input[]` and returns either a positional `readonly Output[]` or a
 * lookup function `(input: Input) => Output`.
 *
 * @param path Pathname segment or pattern (for example `"/byID"`).
 * @param callback Batch resolver implementation.
 * @returns Compiled `RPCRoute` entry.
 *
 * @example
 * ```ts
 * import { defineAggregate } from "ttunlov:webapp/rpc";
 *
 * const postByID = defineAggregate("/byID", (ids: readonly string[]) => {
 *   return (id) => ({ id });
 * });
 * ```
 */
export function defineAggregate<const Path extends string, Input, Output>(
  path: Path,
  callback: AggregateCallback<Input, Output>,
): RPCRoute<Path, "aggregate", Input, Output> {
  return definePostRPCRoute<Path, "aggregate", Input, Output>(
    path,
    RPC_KIND.aggregate,
    async (request) => {
      const envelope = await readRPCEnvelope(request);
      const batchInputs = (
        envelope.hasInputs ? envelope.inputs : [envelope.input]
      ) as readonly Input[];
      const resolved = await callback(batchInputs);
      const results =
        typeof resolved === "function"
          ? batchInputs.map((item) => (resolved as (input: Input) => Output)(item))
          : resolved;

      if (!envelope.hasInputs) {
        return Response.json({ result: results[0] });
      }
      return Response.json({ results });
    },
  );
}

/**
 * Defines a pull-based typed streaming RPC subscription (`Input -> AsyncIterable<Event>`)
 * backed by Server-Sent Events (`defineStream()`). Runs inside `withRequestContext`.
 *
 * @param path Pathname segment or pattern (for example `"/updates"`).
 * @param callback Pull-based subscription callback (such as an `async function*`).
 * @returns Compiled `RPCRoute` entry.
 *
 * @example
 * ```ts
 * import { defineSubscription } from "ttunlov:webapp/rpc";
 *
 * const ticks = defineSubscription("/ticks", async function* (count: number) {
 *   for (let step = 1; step <= count; step += 1) {
 *     yield { step };
 *   }
 * });
 * ```
 */
export function defineSubscription<const Path extends string, Input = void, Event = unknown>(
  path: Path,
  callback: SubscriptionCallback<Input, Event>,
): RPCRoute<Path, "subscription", Input, Event> {
  const streamRoute = defineStream(path, async (context) => {
    const input = await readSubscriptionInput<Input>(context.request);
    const source = await callback(input);

    const stream = async function* () {
      for await (const event of source) {
        yield { data: event, event: "data" };
      }
    };

    return stream();
  });

  return attachRPCMetadata<Path, "subscription", Input, Event>(
    {
      ...streamRoute,
      callback: withRequestContext(streamRoute.callback),
    },
    RPC_KIND.subscription,
  );
}

/**
 * Defines a push-based typed streaming RPC subscription backed by
 * `defineStreamChannel()`. Receives the typed input and `{ done, error, push }`
 * controls and runs any returned cleanup function on `done()`, `error()`,
 * stream cancellation, or client `request.signal` abort.
 *
 * @param path Pathname segment or pattern (for example `"/rooms"`).
 * @param callback Push-based channel subscription callback.
 * @returns Compiled `RPCRoute` entry.
 *
 * @example
 * ```ts
 * import { defineSubscriptionChannel } from "ttunlov:webapp/rpc";
 *
 * const roomEvents = defineSubscriptionChannel<"/room", string, string>(
 *   "/room",
 *   (room, { done, push }) => {
 *     push(`joined:${room}`);
 *     done();
 *   },
 * );
 * ```
 */
export function defineSubscriptionChannel<const Path extends string, Input = void, Event = unknown>(
  path: Path,
  callback: SubscriptionChannelCallback<Input, Event>,
): RPCRoute<Path, "subscription", Input, Event> {
  const channelRoute = defineStreamChannel(path, async (context, controls) => {
    const input = await readSubscriptionInput<Input>(context.request);
    return callback(input, {
      done: controls.done,
      error: controls.error,
      push: (event) => {
        controls.push({ data: event, event: "data" });
      },
    });
  });

  return attachRPCMetadata<Path, "subscription", Input, Event>(
    {
      ...channelRoute,
      callback: withRequestContext(channelRoute.callback),
    },
    RPC_KIND.subscription,
  );
}

/**
 * Defines a progressive-enhancement form RPC route (`FormData -> Promise<Output>`).
 * Runs inside `withRequestContext`.
 *
 * @param path Pathname segment or pattern (for example `"/create"`).
 * @param callback Form submission handler receiving `FormData`.
 * @returns Compiled `RPCRoute` entry.
 *
 * @example
 * ```ts
 * import { defineForm } from "ttunlov:webapp/rpc";
 *
 * const createPost = defineForm("/create", (formData) => {
 *   return { title: String(formData.get("title") ?? "") };
 * });
 * ```
 */
export function defineForm<const Path extends string, Output = void>(
  path: Path,
  callback: FormCallback<Output>,
): RPCRoute<Path, "form", FormData, Output> {
  return definePostRPCRoute<Path, "form", FormData, Output>(
    path,
    RPC_KIND.form,
    async (request) => {
      const formData = await request.formData();
      const result = await callback(formData);
      return Response.json({ result });
    },
  );
}
