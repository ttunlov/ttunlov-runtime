/**
 * Client-side RPC proxy and Server-Sent Events response parser.
 *
 * @module
 * @internal
 */

import type { RPCCallOptions, RPCClient, RPCClientOptions } from "ttunlov:webapp/_rpc/types";
import type { Route } from "ttunlov:webapp/router";
import { joinPathname, resolveBaseURL, resolveURL } from "ttunlov:platform/url";
import { RPCError } from "ttunlov:webapp/_rpc/types";

interface BatchQueueEntry {
  readonly input: unknown;
  readonly options: RPCCallOptions | undefined;
  readonly reject: (reason: unknown) => void;
  readonly resolve: (value: unknown) => void;
}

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

function appendSSEDataLine(rawLine: string, dataLines: string[]): string {
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  if (line.startsWith("data:")) {
    dataLines.push(line.startsWith("data: ") ? line.slice(6) : line.slice(5));
  }
  return line;
}

async function* parseSSEResponseEvents<Event>(response: Response): AsyncGenerator<Event> {
  if (response.body === null) {
    return;
  }

  const decoder = new TextDecoder();
  let buffer = "";
  let dataLines: string[] = [];

  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });

    let newlineIndex = buffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const rawLine = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      const line = appendSSEDataLine(rawLine, dataLines);

      if (line.length === 0 && dataLines.length > 0) {
        const payload = dataLines.join("\n");
        dataLines = [];
        yield JSON.parse(payload) as Event;
      }

      newlineIndex = buffer.indexOf("\n");
    }
  }

  const trailing = buffer + decoder.decode();
  if (trailing.length > 0) {
    appendSSEDataLine(trailing, dataLines);
  }
  if (dataLines.length > 0) {
    yield JSON.parse(dataLines.join("\n")) as Event;
  }
}

async function flushRPCBatch(
  pendingBatches: Map<string, BatchQueueEntry[]>,
  endpointKey: string,
  endpointURL: URL,
  options?: RPCClientOptions,
): Promise<void> {
  const batch = pendingBatches.get(endpointKey);
  pendingBatches.delete(endpointKey);
  if (batch === undefined || batch.length === 0) {
    return;
  }

  const activeEntries = batch.filter((entry) => {
    if (entry.options?.signal?.aborted) {
      entry.reject(entry.options.signal.reason ?? new DOMException("Aborted", "AbortError"));
      return false;
    }
    return true;
  });
  const firstEntry = activeEntries[0];
  if (firstEntry === undefined) {
    return;
  }

  const isBatched = activeEntries.length > 1;
  const body = JSON.stringify(
    isBatched ? { inputs: activeEntries.map((entry) => entry.input) } : { input: firstEntry.input },
  );

  const request = new Request(endpointURL, {
    body,
    headers: {
      "Content-Type": "application/json",
    },
    method: "POST",
    signal: isBatched ? null : (firstEntry.options?.signal ?? null),
  });

  try {
    const response = await dispatchRPCRequest(request, options);
    const payload = (await response.json()) as {
      readonly result?: unknown;
      readonly results?: readonly unknown[];
    };

    if (isBatched) {
      const results = payload.results ?? [];
      activeEntries.forEach((entry, index) => {
        entry.resolve(results[index]);
      });
    } else {
      firstEntry.resolve(payload.result);
    }
  } catch (thrownError) {
    for (const entry of activeEntries) {
      entry.reject(thrownError);
    }
  }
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
  for await (const event of parseSSEResponseEvents<unknown>(response)) {
    yield event;
  }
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
  const pendingBatches = new Map<string, BatchQueueEntry[]>();

  const enqueueRPCCall = (
    endpointURL: URL,
    input: unknown,
    callOptions?: RPCCallOptions,
  ): Promise<unknown> => {
    return new Promise((resolve, reject) => {
      const key = endpointURL.href;
      let batch = pendingBatches.get(key);
      if (batch === undefined) {
        batch = [];
        pendingBatches.set(key, batch);
        queueMicrotask(() => {
          void flushRPCBatch(pendingBatches, key, endpointURL, options);
        });
      }
      batch.push({ input, options: callOptions, reject, resolve });
    });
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
          return undefined;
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
