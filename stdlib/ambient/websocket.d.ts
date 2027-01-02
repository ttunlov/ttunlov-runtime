/// <reference path="./core.d.ts" />
/// <reference path="./streams.d.ts" />

/**
 * Full-duplex `WebSocket` and backpressure-aware `WebSocketStream` clients over HTTP/1.1 and HTTP/2.
 *
 * @module globalThis/websocket
 * @category Globals
 */

/** Representation used for incoming binary WebSocket messages. */
type BinaryType = "blob" | "arraybuffer";

/** Close status dictionary used by `WebSocketStream`. */
interface WebSocketCloseInfo {
  /** Close status code (e.g., `1000` or `3000`–`4999`). */
  readonly closeCode?: number;
  /** UTF-8 close reason string. */
  readonly reason?: string;
}

/** Connection metadata resolved by `WebSocketStream.prototype.opened`. */
interface WebSocketOpenInfo {
  /** Negotiated WebSocket extensions. */
  readonly extensions: string;
  /** Selected WebSocket subprotocol (or `""`). */
  readonly protocol: string;
  /** Backpressure-aware stream of incoming WebSocket messages. */
  readonly readable: ReadableStream<Uint8Array | string>;
  /** Backpressure-aware stream for sending outgoing WebSocket messages. */
  readonly writable: WritableStream<Uint8Array | string>;
}

/** Options accepted by `new WebSocketStream()`. */
interface WebSocketStreamOptions {
  /** Subprotocols to advertise during the handshake. */
  readonly protocols?: readonly string[];
  /** `AbortSignal` to cancel connection establishment. */
  readonly signal?: AbortSignal;
}

/**
 * Event-driven WebSocket client extending `EventTarget`.
 *
 * @example
 * ```ts
 * const ws = new WebSocket("wss://echo.websocket.events", ["v1"]);
 * ws.binaryType = "arraybuffer";
 *
 * const { promise: done, resolve } = Promise.withResolvers<void>();
 *
 * ws.addEventListener("open", () => {
 *   ws.send("hello websocket");
 * });
 *
 * ws.addEventListener("message", (event: MessageEvent<unknown>) => {
 *   console.log("Received:", event.data);
 *   ws.close(1000, "done");
 * });
 *
 * ws.addEventListener("close", (event: CloseEvent) => {
 *   console.log(`Closed (${event.code}): ${event.reason}`);
 *   resolve();
 * });
 *
 * await done;
 * ```
 */
declare class WebSocket extends EventTarget {
  /** Connection is closed (`3`). */
  static readonly CLOSED: 3;
  /** Closing handshake is in progress (`2`). */
  static readonly CLOSING: 2;
  /** Connection has not yet opened (`0`). */
  static readonly CONNECTING: 0;
  /** Connection is open and ready to communicate (`1`). */
  static readonly OPEN: 1;

  /** Format for received binary frames (`"blob"` or `"arraybuffer"`, defaulting to `"blob"`). */
  binaryType: BinaryType;
  /** Queued outbound bytes not yet transmitted. */
  readonly bufferedAmount: number;
  /** Negotiated WebSocket extensions. */
  readonly extensions: string;
  /** Listener for `"close"` events. */
  onclose: ((this: WebSocket, ev: CloseEvent) => unknown) | null;
  /** Listener for `"error"` events. */
  onerror: ((this: WebSocket, ev: Event) => unknown) | null;
  /** Listener for `"message"` events. */
  onmessage: ((this: WebSocket, ev: MessageEvent<unknown>) => unknown) | null;
  /** Listener for `"open"` events. */
  onopen: ((this: WebSocket, ev: Event) => unknown) | null;
  /** Selected subprotocol (or `""`). */
  readonly protocol: string;
  /** One of `CONNECTING` (`0`), `OPEN` (`1`), `CLOSING` (`2`), or `CLOSED` (`3`). */
  readonly readyState: number;
  /** Resolved WebSocket URL. */
  readonly url: string;

  /**
   * Opens a new WebSocket connection to `url`.
   *
   * @param url `ws://` or `wss://` endpoint URL.
   * @param protocols Subprotocol or list of subprotocols to advertise.
   * @throws `DOMException` When `url` is invalid, uses an unsupported scheme, contains a fragment, or `protocols` contains invalid or duplicate values (`"SyntaxError"`).
   */
  constructor(url: string | URL, protocols?: string | string[]);

  /**
   * Registers a listener for `"open"` or `"error"` events.
   *
   * @param type Event type (`"open"` or `"error"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "open" | "error",
    listener: (this: WebSocket, ev: Event) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"message"` events.
   *
   * @param type Event type (`"message"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "message",
    listener: (this: WebSocket, ev: MessageEvent<unknown>) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"close"` events.
   *
   * @param type Event type (`"close"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "close",
    listener: (this: WebSocket, ev: CloseEvent) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers an event listener on this `WebSocket`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Initiates the WebSocket closing handshake.
   *
   * @param code Close status code (`1000` or `3000`–`4999`).
   * @param reason UTF-8 close reason (at most 123 bytes).
   * @throws `DOMException` When `code` is invalid (`"InvalidAccessError"`).
   * @throws `DOMException` When `reason` exceeds 123 UTF-8 bytes (`"SyntaxError"`).
   */
  close(code?: number, reason?: string): void;
  /**
   * Removes a previously registered listener for `"open"` or `"error"` events.
   *
   * @param type Event type (`"open"` or `"error"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "open" | "error",
    listener: (this: WebSocket, ev: Event) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener for `"message"` events.
   *
   * @param type Event type (`"message"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "message",
    listener: (this: WebSocket, ev: MessageEvent<unknown>) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener for `"close"` events.
   *
   * @param type Event type (`"close"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "close",
    listener: (this: WebSocket, ev: CloseEvent) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered event listener on this `WebSocket`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Enqueues a text or binary frame for transmission.
   *
   * @param data Text or binary payload to transmit.
   * @throws `DOMException` When `readyState === WebSocket.CONNECTING` (`"InvalidStateError"`).
   */
  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void;
}

/**
 * Streams-based WebSocket client providing automatic backpressure over
 * `ReadableStream` and `WritableStream`.
 *
 * @example
 * ```ts
 * const controller = new AbortController();
 * const wss = new WebSocketStream("wss://echo.websocket.events", {
 *   signal: controller.signal,
 * });
 *
 * const { readable, writable, protocol } = await wss.opened;
 * console.log(`Connected (protocol=${protocol || "none"})`);
 *
 * const writer = writable.getWriter();
 * await writer.write("streamed hello");
 *
 * const reader = readable.getReader();
 * const { value, done } = await reader.read();
 * if (!done) {
 *   console.log("Stream received:", value);
 * }
 *
 * reader.releaseLock();
 * writer.releaseLock();
 * wss.close({ closeCode: 1000, reason: "complete" });
 * const closeResult = await wss.closed;
 * console.log(`Closed with code ${closeResult.closeCode ?? 1000}`);
 * ```
 */
declare class WebSocketStream {
  /** Resolves with `{ closeCode, reason }` on clean close, or rejects on connection error. */
  readonly closed: Promise<WebSocketCloseInfo>;
  /** Resolves once connected with `{ readable, writable, protocol, extensions }`. */
  readonly opened: Promise<WebSocketOpenInfo>;
  /** Resolved WebSocket URL. */
  readonly url: string;

  /**
   * Opens a Streams-based WebSocket connection to `url`.
   *
   * @param url `ws://` or `wss://` endpoint URL.
   * @param options Optional `{ protocols, signal }`.
   * @throws `DOMException` When `url` is invalid or `protocols` is malformed (`"SyntaxError"`).
   */
  constructor(url: string | URL, options?: WebSocketStreamOptions);

  /**
   * Closes the WebSocket connection with an optional `{ closeCode, reason }`.
   *
   * @param closeInfo Optional close code and reason.
   */
  close(closeInfo?: WebSocketCloseInfo): void;
}
