/** Implements the global `EventSource` client over streaming fetch responses.
 *
 * @module ttunlov:web/_fetch/event-source
 * @internal
 */

import { createDecodeStream } from "ttunlov:encoding/utf8";
import { createServerSentEventParser } from "ttunlov:net/sse";
import { toURL } from "ttunlov:platform/url";

import { executeActiveFetch } from "./types.ts";

/** Internal implementation of the global `EventSource` class. */
export class EventSourceImplementation extends EventTarget {
  static readonly CLOSED = 2;
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;

  #activeController: AbortController | null = null;
  #isClosed = false;
  #lastEventId = "";
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #retryMilliseconds = 100;
  readonly CLOSED = 2;
  readonly CONNECTING = 0;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- EventSource is a Web IDL EventTarget subclass
  onerror: ((this: EventSource, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- EventSource is a Web IDL EventTarget subclass
  onmessage: ((this: EventSource, ev: MessageEvent<string>) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- EventSource is a Web IDL EventTarget subclass
  onopen: ((this: EventSource, ev: Event) => unknown) | null = null;
  readonly OPEN = 1;
  readyState: 0 | 1 | 2 = 0;
  readonly url: string;
  readonly withCredentials: boolean;

  constructor(url: string | URL, eventSourceInitDict?: Readonly<EventSourceInit>) {
    super();
    try {
      const parsed = toURL(url);
      this.url = parsed.href;
    } catch {
      throw new DOMException("Invalid EventSource URL", "SyntaxError");
    }
    this.withCredentials = eventSourceInitDict?.withCredentials === true;
    void this.#connectLoop();
  }

  async #connectLoop(): Promise<void> {
    if (this.#isClosed) {
      return;
    }
    const controller = new AbortController();
    this.#activeController = controller;
    const headers: Record<string, string> = {
      accept: "text/event-stream",
    };
    if (this.#lastEventId.length > 0) {
      headers["last-event-id"] = this.#lastEventId;
    }
    try {
      const response = await executeActiveFetch(this.url, {
        headers,
        signal: controller.signal,
      });
      if (this.#isClosed) {
        return;
      }
      if (!response.ok || response.body === null) {
        this.#scheduleReconnect();
        return;
      }
      this.readyState = 1;
      $ttunlov_dispatch_event(this, new Event("open"));
      await this.#readEventStream(response.body);
      this.#scheduleReconnect();
    } catch {
      this.#scheduleReconnect();
    }
  }

  #createStreamParser(): ReturnType<typeof createServerSentEventParser> {
    return createServerSentEventParser({
      onEvent: (parsedEvent): void => {
        const eventName = parsedEvent.event ?? "message";
        const messageEvent = new MessageEvent(eventName, {
          data: parsedEvent.data,
          lastEventId: this.#lastEventId,
        });
        if (eventName === "message") {
          $ttunlov_dispatch_event(this, messageEvent);
          return;
        }
        this.dispatchEvent(messageEvent);
      },
      onId: (nextLastEventId): void => {
        this.#lastEventId = nextLastEventId;
      },
      onRetry: (retryMilliseconds): void => {
        this.#retryMilliseconds = retryMilliseconds;
      },
    });
  }

  async #readEventStream(body: ReadableStream<Uint8Array>): Promise<void> {
    const parser = this.#createStreamParser();
    const decodedStream = body.pipeThrough(createDecodeStream({ fatal: false, ignoreBOM: true }));
    for await (const chunk of decodedStream) {
      if (this.#isClosed) {
        return;
      }
      parser.feed(chunk);
    }
    if (!this.#isClosed) {
      parser.flush();
    }
  }

  #scheduleReconnect(): void {
    if (this.#isClosed) {
      return;
    }
    this.readyState = 0;
    $ttunlov_dispatch_event(this, new Event("error"));
    this.#reconnectTimer = setTimeout((): void => {
      this.#reconnectTimer = null;
      void this.#connectLoop();
    }, this.#retryMilliseconds);
  }

  close(): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    this.readyState = 2;
    if (this.#reconnectTimer !== null) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
    if (this.#activeController !== null) {
      this.#activeController.abort();
      this.#activeController = null;
    }
  }
}
