/**
 * Client-side RPC proxy and Server-Sent Events response parser.
 *
 * @module
 * @internal
 */

import type { Batcher } from "ttunlov:async/batch";
import type { RPCCallOptions, RPCClient, RPCClientOptions } from "ttunlov:webapp/_rpc/types";
import type { Route } from "ttunlov:webapp/router";
import { createBatcher } from "ttunlov:async/batch";
import { createDecodeStream } from "ttunlov:encoding/utf8";
import { createServerSentEventParser } from "ttunlov:net/sse";
import { joinPathname, resolveBaseURL, resolveURL } from "ttunlov:platform/url";
import { RPCError } from "ttunlov:webapp/_rpc/types";

function resolveClientBaseURL(options?: RPCClientOptions): URL {
  try {
    return resolveBaseURL(options?.url);
  } catch (error) {
    if (options?.url === undefined && error instanceof TypeError) {
      throw new TypeError(
        "createRPCClient() requires an explicit `url` option outside a browser `location` environment",
        { cause: error },
      );
    }
    throw error;
  }
}

function resolveEndpointURL(baseURL: URL, segments: readonly string[]): URL {
  const pathname = joinPathname(...segments);
  return resolveURL(pathname, baseURL);
}

async function dispatchRPCRequest(
  initialRequest: Request,
  options: RPCClientOptions | undefined,
): Promise<Response> {
  const fetchImplementation = options?.fetch ?? globalThis.fetch;
  let activeRequest = initialRequest;

  if (options?.onRequest !== undefined) {
    const modified = await options.onRequest(activeRequest);
    if (modified instanceof Request) {
      activeRequest = modified;
    }
  }

  let activeResponse = await fetchImplementation(activeRequest);

  if (options?.onResponse !== undefined) {
    const modified = await options.onResponse(activeResponse, activeRequest);
    if (modified instanceof Response) {
      activeResponse = modified;
    }
  }

  if (!activeResponse.ok) {
    throw await parseRPCError(activeResponse);
  }

  return activeResponse;
}

async function parseRPCError(response: Response): Promise<RPCError> {
  const fallback = response.statusText || `RPC request failed with status ${response.status}`;
  try {
    const payload = (await response.json()) as { readonly error?: unknown };
    const message =
      typeof payload.error === "string" && payload.error.length > 0 ? payload.error : fallback;
    return new RPCError(message, response.status);
  } catch {
    return new RPCError(fallback, response.status);
  }
}

async function* parseSSEResponseEvents<Event>(response: Response): AsyncGenerator<Event> {
  if (response.body === null) {
    return;
  }

  const parsedEvents: Event[] = [];
  const parser = createServerSentEventParser({
    onEvent(event) {
      parsedEvents.push(JSON.parse(event.data) as Event);
    },
  });

  for await (const chunk of response.body.pipeThrough(createDecodeStream({ fatal: false }))) {
    parser.feed(chunk);
    yield* parsedEvents;
    parsedEvents.length = 0;
  }

  parser.flush();
  yield* parsedEvents;
}

async function executeRPCBatch(
  endpointURL: URL,
  inputs: readonly unknown[],
  signal: AbortSignal,
  options?: RPCClientOptions,
): Promise<readonly unknown[]> {
  const isBatched = inputs.length > 1;
  const body = JSON.stringify(isBatched ? { inputs } : { input: inputs[0] });
  const request = new Request(endpointURL, {
    body,
    headers: {
      "Content-Type": "application/json",
    },
    method: "POST",
    signal,
  });

  const response = await dispatchRPCRequest(request, options);
  const payload = (await response.json()) as {
    readonly result?: unknown;
    readonly results?: readonly unknown[];
  };

  if (isBatched) {
    const results = payload.results ?? [];
    return inputs.map((_, index) => results[index]);
  }
  return [payload.result];
}

async function* openRPCSubscription(
  endpointURL: URL,
  input: unknown,
  options?: RPCClientOptions,
  callOptions?: RPCCallOptions,
): AsyncIterable<unknown> {
  const request = new Request(endpointURL, {
    body: JSON.stringify({ input }),
    headers: {
      Accept: "text/event-stream",
      "Content-Type": "application/json",
    },
    method: "POST",
    signal: callOptions?.signal ?? null,
  });

  const response = await dispatchRPCRequest(request, options);
  yield* parseSSEResponseEvents<unknown>(response);
}

async function submitRPCForm(
  endpointURL: URL,
  formData: FormData,
  options?: RPCClientOptions,
  callOptions?: RPCCallOptions,
): Promise<unknown> {
  const request = new Request(endpointURL, {
    body: formData,
    method: "POST",
    signal: callOptions?.signal ?? null,
  });

  const response = await dispatchRPCRequest(request, options);
  const payload = (await response.json()) as { readonly result?: unknown };
  return payload.result;
}

/**
 * Creates a zero-server-import typed RPC client proxy from a server router's
 * type (`import type { router } from "./server/router.ts"`).
 *
 * @param options Optional `url`, `fetch`, `onRequest`, and `onResponse` hooks.
 * @returns Typed nested dot-notation RPC client proxy.
 * @throws `TypeError` When no base `url` is provided and no ambient location URL is available.
 *
 * @example
 * ```ts
 * import type { router } from "./server/router.ts";
 *
 * import { createRPCClient } from "ttunlov:webapp/rpc";
 *
 * const api = createRPCClient<typeof router>({
 *   url: new URL("https://example.test"),
 * });
 * ```
 */
export function createRPCClient<RouterType extends readonly Route[]>(
  options?: RPCClientOptions,
): RPCClient<RouterType> {
  const baseURL = resolveClientBaseURL(options);
  const endpointBatchers = new Map<string, Batcher<unknown, unknown>>();

  const enqueueRPCCall = (
    endpointURL: URL,
    input: unknown,
    callOptions?: RPCCallOptions,
  ): Promise<unknown> => {
    const key = endpointURL.href;
    let batcher = endpointBatchers.get(key);
    if (batcher === undefined) {
      batcher = createBatcher<unknown, unknown>((inputs, signal) =>
        executeRPCBatch(endpointURL, inputs, signal, options),
      );
      endpointBatchers.set(key, batcher);
    }
    return batcher.run(input, { signal: callOptions?.signal });
  };

  const createProxyNode = (segments: readonly string[]): unknown => {
    const invokeTarget = (input?: unknown, callOptions?: RPCCallOptions): unknown => {
      const endpointURL = resolveEndpointURL(baseURL, segments);
      let pendingPromise: Promise<unknown> | null = null;

      const getPromise = (): Promise<unknown> => {
        if (pendingPromise === null) {
          pendingPromise = enqueueRPCCall(endpointURL, input, callOptions);
        }
        return pendingPromise;
      };

      return {
        catch(onRejected?: (reason: unknown) => unknown): Promise<unknown> {
          return getPromise().catch(onRejected);
        },
        finally(onFinally?: () => void): Promise<unknown> {
          return getPromise().finally(onFinally);
        },
        // oxlint-disable-next-line unicorn/no-thenable -- RPC call handles double as lazy thenables and async iterables
        then(
          onFulfilled?: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ): Promise<unknown> {
          return getPromise().then(onFulfilled, onRejected);
        },
        [Symbol.asyncIterator](): AsyncIterator<unknown> {
          return openRPCSubscription(endpointURL, input, options, callOptions)[
            Symbol.asyncIterator
          ]();
        },
      };
    };

    return new Proxy(invokeTarget, {
      get(_target, property) {
        if (typeof property === "symbol" || property === "then") {
          return;
        }
        if (segments.length > 0) {
          if (property === "action") {
            return resolveEndpointURL(baseURL, segments).href;
          }
          if (property === "method") {
            return "POST";
          }
          if (property === "submit") {
            const endpointURL = resolveEndpointURL(baseURL, segments);
            return (formData: FormData, callOptions?: RPCCallOptions) =>
              submitRPCForm(endpointURL, formData, options, callOptions);
          }
        }
        return createProxyNode([...segments, property]);
      },
    });
  };

  return createProxyNode([]) as RPCClient<RouterType>;
}
