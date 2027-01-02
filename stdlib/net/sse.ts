/**
 * Formats and streams Server-Sent Events (SSE) over Web `Request` and `Response` objects.
 *
 * @module ttunlov:net/sse
 */
import type { AsyncDisposable } from "ttunlov:shared/types";
import { createAbortScope } from "ttunlov:async/abort";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { createLineSplitter, stripByteOrderMark } from "ttunlov:text/lines";

const DEFAULT_EVENT_NAME = "message";
const LINE_BREAK_PATTERN = /\r\n|\n|\r/u;
const RETRY_DIGITS_PATTERN = /^\d+$/u;

/**
 * Callbacks invoked by a `ServerSentEventParser` as SSE frames and control fields are parsed.
 *
 * @example
 * ```ts
 * import type { ServerSentEventParserCallbacks } from "ttunlov:net/sse";
 * import { createServerSentEventParser } from "ttunlov:net/sse";
 *
 * const callbacks: ServerSentEventParserCallbacks = {
 *   onEvent(event) {
 *     console.log(event.event, event.id, event.data);
 *   },
 *   onId(lastEventId) {
 *     console.log("lastEventId:", lastEventId);
 *   },
 *   onRetry(retryMilliseconds) {
 *     console.log("retry:", retryMilliseconds);
 *   },
 * };
 *
 * const parser = createServerSentEventParser(callbacks);
 * parser.feed("id: 1\nevent: ping\ndata: ok\n\n");
 * ```
 */
export interface ServerSentEventParserCallbacks {
  /** Invoked when a blank line terminates a frame that contains at least one `data:` line. */
  readonly onEvent: (event: ServerSentEventMessage) => void;
  /** Invoked when a valid `id:` field (containing no NUL character) is parsed. */
  readonly onId?: (lastEventId: string) => void;
  /** Invoked when a `retry:` field containing only ASCII digits is parsed. */
  readonly onRetry?: (retryMilliseconds: number) => void;
}

/**
 * Streaming parser for Server-Sent Events wire text.
 *
 * Has zero Web global dependencies so it can be shared between `EventSource` and
 * non-DOM streaming callers.
 *
 * @example
 * ```ts
 * import type { ServerSentEventParser } from "ttunlov:net/sse";
 * import { createServerSentEventParser } from "ttunlov:net/sse";
 *
 * const parser: ServerSentEventParser = createServerSentEventParser({
 *   onEvent(event) {
 *     console.log(event.data);
 *   },
 * });
 *
 * parser.feed("data: hel");
 * parser.feed("lo\n\n");
 * parser.reset();
 * ```
 */
export interface ServerSentEventParser {
  /** Feeds the next decoded UTF-8 text chunk into the parser and dispatches any complete events. */
  readonly feed: (chunk: string) => void;
  /** Dispatches any currently buffered event frame without requiring a trailing blank line. */
  readonly flush: () => void;
  /** Clears buffered lines, partial chunk state, last event ID, and leading-BOM tracking. */
  readonly reset: () => void;
}

/**
 * Structured payload for a single Server-Sent Event frame.
 *
 * @example
 * ```ts
 * import type { ServerSentEventMessage } from "ttunlov:net/sse";
 * import { formatServerSentEvent } from "ttunlov:net/sse";
 *
 * const message: ServerSentEventMessage = {
 *   event: "progress",
 *   id: "step-1",
 *   retryMilliseconds: 3000,
 *   data: "Downloading\nVerifying",
 * };
 *
 * const frame = formatServerSentEvent(message);
 * console.log(frame);
 * ```
 */
export interface ServerSentEventMessage {
  /** Event payload text. Multi-line strings are split into separate `data:` fields. */
  readonly data: string;
  /** Optional event name written as an `event:` field. Must not contain `\r` or `\n`. */
  readonly event?: string;
  /** Optional event identifier written as an `id:` field. Must not contain `\r` or `\n`. */
  readonly id?: string;
  /** Optional reconnection delay in non-negative integer milliseconds written as a `retry:` field. */
  readonly retryMilliseconds?: number;
}

/**
 * Options for `createEventStream()`.
 *
 * @example
 * ```ts
 * import type { EventStreamOptions } from "ttunlov:net/sse";
 * import { createEventStream } from "ttunlov:net/sse";
 *
 * const options: EventStreamOptions = {
 *   retryMilliseconds: 5000,
 *   headers: { "X-Stream-Origin": "server" },
 * };
 *
 * const request = new Request("http://127.0.0.1/events");
 * const { stream } = createEventStream(request, options);
 * await stream.close();
 * ```
 */
export interface EventStreamOptions {
  /** Optional additional HTTP headers merged into the SSE `Response`. */
  readonly headers?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[];
  /** Optional initial reconnection delay in non-negative integer milliseconds sent as a `retry:` frame. */
  readonly retryMilliseconds?: number;
}

/**
 * Writable handle for a Server-Sent Events HTTP response stream.
 *
 * Implements `AsyncDisposable` so callers can use `await using` to ensure the
 * stream is cleanly closed when leaving scope.
 *
 * @example
 * ```ts
 * import { serve } from "ttunlov:net/http";
 * import { createEventStream } from "ttunlov:net/sse";
 *
 * await using server = await serve({
 *   hostname: "127.0.0.1",
 *   async onRequest(request: Request): Promise<Response> {
 *     const { response, stream } = createEventStream(request);
 *     queueMicrotask(async () => {
 *       await using activeStream = stream;
 *       await activeStream.send({ event: "greeting", data: "hello" });
 *     });
 *     return response;
 *   },
 * });
 *
 * const response = await fetch(`http://${server.hostname}:${server.port}/`);
 * console.log(await response.text());
 * ```
 */
export interface ServerEventStream extends AsyncDisposable {
  /** Resolves when the stream closes via `close()`, disposal, consumer cancellation, or request abort. */
  readonly closed: Promise<void>;
  /** Value of the incoming `Last-Event-ID` request header, or `undefined` when absent. */
  readonly lastEventId: string | undefined;
  /** Closes the underlying readable stream and resolves `closed`. Repeated calls are no-ops. */
  readonly close: () => Promise<void>;
  /**
   * Formats and enqueues a Server-Sent Event frame on the response stream.
   *
   * @param message Event payload or raw string message to send.
   * @returns Promise resolving once the event frame is enqueued.
   * @throws `RangeError` When a single-line event field contains CR or LF characters.
   * @throws `TypeError` When the stream is already closed.
   */
  readonly send: (message: ServerSentEventMessage | string) => Promise<void>;
  /**
   * Formats and enqueues one or more SSE comment lines (`: <line>`) terminated by a blank line.
   *
   * Useful for keep-alive heartbeats that clients ignore as events.
   *
   * @param comment Comment text to emit.
   * @returns Promise resolving once the comment lines are enqueued.
   * @throws `TypeError` When the stream is already closed.
   */
  readonly sendComment: (comment: string) => Promise<void>;
}

/**
 * Return value of `createEventStream()`.
 *
 * @example
 * ```ts
 * import type { EventStreamResult } from "ttunlov:net/sse";
 * import { createEventStream } from "ttunlov:net/sse";
 *
 * const request = new Request("http://127.0.0.1/events");
 * const result: EventStreamResult = createEventStream(request);
 * console.log(result.response.headers.get("Content-Type"));
 * await result.stream.close();
 * ```
 */
export interface EventStreamResult {
  /** Streaming HTTP `Response` emitting Server-Sent Events. Return this from your request handler. */
  readonly response: Response;
  /** Controller handle for sending events, comments, and closing the stream. */
  readonly stream: ServerEventStream;
}

function assertSingleLineField(fieldName: string, fieldValue: string): void {
  if (fieldValue.includes("\r") || fieldValue.includes("\n")) {
    throw new RangeError(
      `Server-Sent Event "${fieldName}" field must not contain CR or LF characters`,
    );
  }
}

function assertValidRetryMilliseconds(retryMilliseconds: number): void {
  if (!Number.isInteger(retryMilliseconds) || retryMilliseconds < 0) {
    throw new RangeError(
      `Server-Sent Event "retryMilliseconds" must be a non-negative integer, received ${String(retryMilliseconds)}`,
    );
  }
}

function formatCommentLines(comment: string): string {
  const lines = comment.split(LINE_BREAK_PATTERN);
  return `${lines.map((line) => `: ${line}`).join("\n")}\n\n`;
}

/**
 * Formats a Server-Sent Event message or plain data string into a wire-format SSE frame.
 *
 * Line breaks (`\r\n`, `\n`, and `\r`) in `data` are emitted as separate `data:` lines.
 * The returned frame always ends with `\n\n`.
 *
 * @param message Event object or raw payload string.
 * @returns Wire-format SSE frame ready for UTF-8 encoding.
 * @throws `RangeError` If `event` or `id` contains `\r` or `\n`, or if `retryMilliseconds`
 *   is not a non-negative integer.
 *
 * @example
 * ```ts
 * import { formatServerSentEvent } from "ttunlov:net/sse";
 *
 * const simpleFrame = formatServerSentEvent("line one\nline two");
 * console.log(simpleFrame);
 *
 * const structuredFrame = formatServerSentEvent({
 *   event: "update",
 *   id: "42",
 *   retryMilliseconds: 1500,
 *   data: JSON.stringify({ status: "ready" }),
 * });
 * console.log(structuredFrame);
 * ```
 */
export function formatServerSentEvent(message: ServerSentEventMessage | string): string {
  const normalizedMessage: ServerSentEventMessage =
    typeof message === "string" ? { data: message } : message;
  const fields: string[] = [];

  if (normalizedMessage.event !== undefined) {
    assertSingleLineField("event", normalizedMessage.event);
    fields.push(`event: ${normalizedMessage.event}`);
  }

  if (normalizedMessage.id !== undefined) {
    assertSingleLineField("id", normalizedMessage.id);
    fields.push(`id: ${normalizedMessage.id}`);
  }

  if (normalizedMessage.retryMilliseconds !== undefined) {
    assertValidRetryMilliseconds(normalizedMessage.retryMilliseconds);
    fields.push(`retry: ${normalizedMessage.retryMilliseconds}`);
  }

  const dataLines = normalizedMessage.data.split(LINE_BREAK_PATTERN);
  for (const dataLine of dataLines) {
    fields.push(`data: ${dataLine}`);
  }

  return `${fields.join("\n")}\n\n`;
}

/**
 * Creates a streaming Server-Sent Events parser with zero Web global dependencies.
 *
 * Strips a single optional leading UTF-8 BOM (`\uFEFF`), handles `\r\n`, `\n`, and `\r`
 * line endings across arbitrary chunk boundaries, ignores comment lines starting with `:`,
 * ignores `id:` values containing a NUL character (`\0`), and emits `retry:` updates only
 * when the field value consists solely of ASCII digits.
 *
 * @param callbacks Handlers invoked for parsed events, `id:` updates, and `retry:` updates.
 * @returns A `ServerSentEventParser` with `feed()`, `flush()`, and `reset()` methods.
 *
 * @example
 * ```ts
 * import { createServerSentEventParser } from "ttunlov:net/sse";
 *
 * const received: string[] = [];
 * const parser = createServerSentEventParser({
 *   onEvent(event) {
 *     received.push(`${event.event ?? "message"}:${event.id ?? ""}:${event.data}`);
 *   },
 * });
 *
 * parser.feed("\uFEFFid: 7\r\nevent: update\r\ndata: line one\r\ndata: line two\r\n\r\n");
 * console.log(received); // ["update:7:line one\nline two"]
 * ```
 */
export function createServerSentEventParser(
  callbacks: ServerSentEventParserCallbacks,
): ServerSentEventParser {
  let dataLines: string[] = [];
  let eventName = DEFAULT_EVENT_NAME;
  let lastEventId = "";
  let hasCheckedLeadingBom = false;

  function applyEventField(line: string): void {
    const colonIndex = line.indexOf(":");
    const fieldName = colonIndex >= 0 ? line.slice(0, colonIndex) : line;
    let fieldValue = colonIndex >= 0 ? line.slice(colonIndex + 1) : "";
    if (fieldValue.startsWith(" ")) {
      fieldValue = fieldValue.slice(1);
    }

    if (fieldName === "event") {
      eventName = fieldValue;
    } else if (fieldName === "data") {
      dataLines.push(fieldValue);
    } else if (fieldName === "id") {
      if (!fieldValue.includes("\0")) {
        lastEventId = fieldValue;
        callbacks.onId?.(lastEventId);
      }
    } else if (fieldName === "retry" && RETRY_DIGITS_PATTERN.test(fieldValue)) {
      callbacks.onRetry?.(Number(fieldValue));
    }
  }

  function dispatchBufferedEvent(): void {
    if (dataLines.length === 0) {
      eventName = DEFAULT_EVENT_NAME;
      return;
    }

    const payloadData = dataLines.join("\n");
    const currentEventName = eventName;
    dataLines = [];
    eventName = DEFAULT_EVENT_NAME;
    callbacks.onEvent({
      data: payloadData,
      event: currentEventName,
      id: lastEventId,
    });
  }

  const lineSplitter = createLineSplitter((line) => {
    if (line.length === 0) {
      dispatchBufferedEvent();
      return;
    }
    if (!line.startsWith(":")) {
      applyEventField(line);
    }
  });

  return {
    feed(chunk: string): void {
      if (chunk.length === 0) {
        return;
      }

      let normalizedChunk = chunk;
      if (!hasCheckedLeadingBom) {
        hasCheckedLeadingBom = true;
        normalizedChunk = stripByteOrderMark(normalizedChunk);
      }

      if (normalizedChunk.length === 0) {
        return;
      }

      lineSplitter.push(normalizedChunk);
    },
    flush(): void {
      lineSplitter.finish();
      dispatchBufferedEvent();
    },
    reset(): void {
      lineSplitter.reset();
      dataLines = [];
      eventName = DEFAULT_EVENT_NAME;
      lastEventId = "";
      hasCheckedLeadingBom = false;
    },
  };
}

/**
 * Creates a Server-Sent Events HTTP `Response` paired with a `ServerEventStream` writer.
 *
 * Reads the incoming `Last-Event-ID` header into `stream.lastEventId`, sets default
 * `Content-Type: text/event-stream; charset=utf-8` and `Cache-Control: no-cache` headers
 * (preserving any custom headers supplied in `options.headers`), and closes the stream
 * when `close()`, `[Symbol.asyncDispose]()`, consumer cancellation, or `request.signal` abort occurs.
 *
 * @param request Incoming HTTP `Request` for the SSE endpoint.
 * @param options Optional initial retry interval and extra response headers.
 * @returns An `EventStreamResult` containing the streaming `Response` and `ServerEventStream` handle.
 * @throws `RangeError` If `options.retryMilliseconds` is not a non-negative integer.
 *
 * @example
 * ```ts
 * import { createEventStream } from "ttunlov:net/sse";
 *
 * const request = new Request("http://127.0.0.1/events", {
 *   headers: { "Last-Event-ID": "10" },
 * });
 * const { response, stream } = createEventStream(request, {
 *   retryMilliseconds: 2000,
 * });
 *
 * console.log(stream.lastEventId);
 * console.log(response.headers.get("Content-Type"));
 * await stream.sendComment("keepalive");
 * await stream.send({ id: "11", data: "connected" });
 * await stream.close();
 * ```
 */
export function createEventStream(
  request: Request,
  options?: EventStreamOptions,
): EventStreamResult {
  const initialRetryMilliseconds = options?.retryMilliseconds;
  if (initialRetryMilliseconds !== undefined) {
    assertValidRetryMilliseconds(initialRetryMilliseconds);
  }

  const lastEventId = request.headers.get("Last-Event-ID") ?? undefined;
  const responseHeaders = createEventStreamHeaders(options?.headers);

  let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
  let isDisposed = false;
  const { promise: closed, resolve: resolveClosed } = Promise.withResolvers<void>();

  const abortScope = createAbortScope({ signal: request.signal });

  function finalizeStream(shouldCloseController: boolean): void {
    if (isDisposed) {
      return;
    }

    isDisposed = true;
    abortScope[Symbol.dispose]();

    if (shouldCloseController && streamController !== undefined) {
      try {
        streamController.close();
      } catch {
        // The stream may already be closed or errored by the consumer.
      }
    }

    streamController = undefined;
    resolveClosed();
  }

  const readableStream = new ReadableStream<Uint8Array>({
    start(controller): void {
      streamController = controller;

      if (initialRetryMilliseconds !== undefined) {
        const retryFrame = `retry: ${initialRetryMilliseconds}\n\n`;
        controller.enqueue(encodeUTF8Text(retryFrame));
      }

      abortScope.onAbort(() => {
        finalizeStream(true);
      });
    },
    cancel(): void {
      finalizeStream(false);
    },
  });

  function enqueueFrame(frame: string): Promise<void> {
    if (isDisposed || streamController === undefined) {
      return Promise.reject(new Error("Server-Sent Event stream is closed"));
    }

    try {
      streamController.enqueue(encodeUTF8Text(frame));
      return Promise.resolve();
    } catch (error: unknown) {
      finalizeStream(false);
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }

  const stream: ServerEventStream = {
    get disposed(): boolean {
      return isDisposed;
    },
    closed,
    lastEventId,
    send(message: ServerSentEventMessage | string): Promise<void> {
      try {
        return enqueueFrame(formatServerSentEvent(message));
      } catch (error: unknown) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    sendComment(comment: string): Promise<void> {
      return enqueueFrame(formatCommentLines(comment));
    },
    close(): Promise<void> {
      finalizeStream(true);
      return closed;
    },
    [Symbol.asyncDispose](): Promise<void> {
      finalizeStream(true);
      return closed;
    },
  };

  const response = new Response(readableStream, {
    status: 200,
    headers: responseHeaders,
  });

  return { response, stream };
}

function isHeaderEntryArray(
  headers: Readonly<Record<string, string>> | readonly (readonly [string, string])[],
): headers is readonly (readonly [string, string])[] {
  return Array.isArray(headers);
}

function createEventStreamHeaders(
  initialHeaders?:
    | Headers
    | Readonly<Record<string, string>>
    | readonly (readonly [string, string])[],
): Headers {
  let responseHeaders: Headers;
  if (initialHeaders === undefined) {
    responseHeaders = new Headers();
  } else if (initialHeaders instanceof Headers) {
    responseHeaders = new Headers(initialHeaders);
  } else {
    responseHeaders = new Headers();
    if (isHeaderEntryArray(initialHeaders)) {
      for (const pair of initialHeaders) {
        responseHeaders.append(pair[0], pair[1]);
      }
    } else {
      for (const [name, value] of Object.entries(initialHeaders)) {
        responseHeaders.append(name, value);
      }
    }
  }
  if (!responseHeaders.has("Content-Type")) {
    responseHeaders.set("Content-Type", "text/event-stream; charset=utf-8");
  }
  if (!responseHeaders.has("Cache-Control")) {
    responseHeaders.set("Cache-Control", "no-cache");
  }
  return responseHeaders;
}
