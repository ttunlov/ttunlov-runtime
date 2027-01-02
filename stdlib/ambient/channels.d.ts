/**
 * Structured cloning (`structuredClone`, `Transferable`) and channel messaging (`MessageChannel`, `MessagePort`, `BroadcastChannel`).
 *
 * @module globalThis/channels
 * @category Globals
 */

/** Options for `structuredClone()` and `MessagePort.prototype.postMessage()`. */
interface StructuredSerializeOptions {
  /**
   * List of `Transferable` objects (`ArrayBuffer`, `MessagePort`, `ReadableStream`,
   * `WritableStream`, `TransformStream`) whose ownership is moved instead of cloned,
   * detaching or neutering the originals in the caller's scope.
   */
  readonly transfer?: readonly Transferable[];
}

/**
 * Union of ambient types that transfer ownership instead of cloning in
 * `structuredClone()`, `MessagePort.prototype.postMessage()`, and worker `postMessage()`.
 */
type Transferable = ArrayBuffer | MessagePort | ReadableStream | TransformStream | WritableStream;

/**
 * Deep-clones `value` using structured serialization (including cyclic graphs, `Map`, `Set`,
 * `Date`, `RegExp`, `Error`, `Blob`, `File`, and `ArrayBuffer`/TypedArrays), preserving cyclic
 * references and moving any `options.transfer` objects instead of copying them.
 *
 * @param value Value to clone.
 * @param options Optional `{ transfer }` list of `Transferable` objects to move into the clone.
 * @returns Deep-cloned value.
 * @throws `DOMException` When `value` contains a non-cloneable value (such as a function, `Symbol`, or `WeakMap`), `options.transfer` contains duplicate entries, or a transferable object is already detached or locked (`"DataCloneError"`).
 *
 * @example
 * ```ts
 * interface Snapshot {
 *   readonly createdAt: Date;
 *   readonly tags: Set<string>;
 *   readonly payload: Uint8Array;
 *   self?: Snapshot;
 * }
 *
 * const rawBuffer = new ArrayBuffer(8);
 * const bytes = new Uint8Array(rawBuffer);
 * bytes.set([1, 2, 3, 4, 5, 6, 7, 8]);
 *
 * const original: Snapshot = {
 *   createdAt: new Date(),
 *   tags: new Set(["alpha", "beta"]),
 *   payload: bytes,
 * };
 * original.self = original;
 *
 * // Deep-clone with cyclic reference and transfer ownership of rawBuffer
 * const cloned = structuredClone(original, { transfer: [rawBuffer] });
 *
 * console.log(`Original byteLength after transfer: ${rawBuffer.byteLength}`);
 * console.log(`Cloned byteLength: ${cloned.payload.byteLength}`);
 * console.log(`Cyclic reference preserved: ${cloned.self === cloned}`);
 * console.log(`Cloned tags count: ${cloned.tags.size}`);
 * ```
 */
declare function structuredClone<T>(value: T, options?: StructuredSerializeOptions): T;

/**
 * Creates a new messaging channel with two entangled `MessagePort` endpoints.
 *
 * @example
 * ```ts
 * const channel = new MessageChannel();
 *
 * channel.port2.addEventListener("message", (event: MessageEvent<unknown>) => {
 *   console.log("port2 received:", event.data);
 *   channel.port2.postMessage({ ack: true });
 * });
 * channel.port2.start();
 *
 * channel.port1.onmessage = (event: MessageEvent<unknown>) => {
 *   console.log("port1 received:", event.data);
 *   channel.port1.close();
 *   channel.port2.close();
 * };
 *
 * channel.port1.postMessage({ greeting: "hello" });
 * ```
 */
declare class MessageChannel {
  /** First endpoint of the channel. */
  readonly port1: MessagePort;
  /** Second endpoint of the channel. */
  readonly port2: MessagePort;
  /** Creates a `MessageChannel` with `port1` and `port2` entangled to each other. */
  constructor();
}

/** Event map for `MessagePort`. */
interface MessagePortEventMap {
  /** Fired when a message arrives on the port. */
  message: MessageEvent<unknown>;
  /** Fired when a received message cannot be deserialized. */
  messageerror: MessageEvent<unknown>;
}

/**
 * One end of a `MessageChannel`. Sends structured-cloned messages, transfers `Transferable`
 * objects, and emits `"message"` and `"messageerror"` events.
 *
 * @example
 * ```ts
 * const { port1, port2 } = new MessageChannel();
 * const buffer = new Uint8Array([10, 20, 30]).buffer;
 *
 * const { promise: done, resolve } = Promise.withResolvers<number>();
 * port2.onmessage = (event: MessageEvent<unknown>) => {
 *   if (event.data instanceof ArrayBuffer) {
 *     resolve(event.data.byteLength);
 *   }
 * };
 *
 * port1.postMessage(buffer, [buffer]);
 * console.log("Original buffer detached byteLength:", buffer.byteLength); // 0
 * console.log("Transferred byteLength:", await done); // 3
 *
 * port1.close();
 * port2.close();
 * ```
 */
declare class MessagePort extends EventTarget {
  /** Handler invoked on message receipt. Assigning a handler implicitly calls `start()` on the port. */
  onmessage: ((this: MessagePort, ev: MessageEvent<unknown>) => unknown) | null;
  /** Handler invoked when a message cannot be deserialized. */
  onmessageerror: ((this: MessagePort, ev: MessageEvent<unknown>) => unknown) | null;

  /**
   * Registers an event listener for `"message"` or `"messageerror"`.
   * Note that `start()` must be called to begin dispatching queued `"message"` events when using `addEventListener()`.
   *
   * @param type Event type (`"message"` or `"messageerror"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  override addEventListener<K extends keyof MessagePortEventMap>(
    type: K,
    listener: (this: MessagePort, ev: MessagePortEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers an event listener.
   * Note that `start()` must be called to begin dispatching queued `"message"` events when using `addEventListener()`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /** Disconnects the port so it no longer sends or receives messages. */
  close(): void;
  /**
   * Sends a structured-cloned message to the entangled port, transferring ownership of the listed `Transferable` objects.
   *
   * @param message Payload to structured-clone and deliver.
   * @param transfer Array of `Transferable` objects to transfer ownership of.
   * @throws `DOMException` When `message` cannot be cloned or a transferred object is not transferable or already detached (`"DataCloneError"`).
   */
  postMessage(message: unknown, transfer: Transferable[]): void;
  /**
   * Sends a structured-cloned message to the entangled port, optionally transferring ownership of `Transferable` objects.
   *
   * @param message Payload to structured-clone and deliver.
   * @param options Optional `StructuredSerializeOptions` containing a `transfer` list.
   * @throws `DOMException` When `message` cannot be cloned or a transferred object is not transferable or already detached (`"DataCloneError"`).
   */
  postMessage(message: unknown, options?: StructuredSerializeOptions): void;
  /**
   * Removes a previously registered listener for `"message"` or `"messageerror"`.
   *
   * @param type Event type (`"message"` or `"messageerror"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  override removeEventListener<K extends keyof MessagePortEventMap>(
    type: K,
    listener: (this: MessagePort, ev: MessagePortEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
  /** Starts dispatching queued messages on this port. */
  start(): void;
}

/** Event map for `BroadcastChannel`. */
interface BroadcastChannelEventMap {
  /** Fired when a message is broadcast by another open channel with the same name. */
  message: MessageEvent<unknown>;
  /** Fired when a received broadcast message cannot be deserialized. */
  messageerror: MessageEvent<unknown>;
}

/**
 * Named publish-subscribe channel for structured-cloned messages across same-identity contexts:
 * same runtime, worker threads, and child processes on desktop platforms.
 *
 * Messages posted on an instance are delivered to all other open instances with the same `name`
 * (never to the sender).
 *
 * @example
 * ```ts
 * const sender = new BroadcastChannel("app-events");
 * const receiver = new BroadcastChannel("app-events");
 *
 * const { promise: received, resolve } = Promise.withResolvers<unknown>();
 *
 * receiver.addEventListener("message", (event: MessageEvent<unknown>) => {
 *   resolve(event.data);
 * });
 *
 * sender.postMessage({ type: "reload", version: 2 });
 * const payload = await received;
 * console.log("Received broadcast:", payload);
 *
 * sender.close();
 * receiver.close();
 * ```
 */
declare class BroadcastChannel extends EventTarget {
  /** Channel name passed to the constructor. */
  readonly name: string;
  /** Handler invoked on message receipt. */
  onmessage: ((this: BroadcastChannel, ev: MessageEvent<unknown>) => unknown) | null;
  /** Handler invoked when deserialization fails. */
  onmessageerror: ((this: BroadcastChannel, ev: MessageEvent<unknown>) => unknown) | null;

  /**
   * Opens a channel bound to `name`.
   *
   * @param name Channel name.
   */
  constructor(name: string);
  /**
   * Registers a listener for `"message"` or `"messageerror"`.
   *
   * @param type Event type (`"message"` or `"messageerror"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  override addEventListener<K extends keyof BroadcastChannelEventMap>(
    type: K,
    listener: (this: BroadcastChannel, ev: BroadcastChannelEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for events on this channel.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  override addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /** Closes the channel and stops receiving further messages. */
  close(): void;
  /**
   * Structured-clones `message` and broadcasts it to all other open channels with the same `name`.
   *
   * @param message Payload to structured-clone and broadcast.
   * @throws `DOMException` When the channel is already closed (`"InvalidStateError"`).
   * @throws `DOMException` When `message` is not structured-cloneable (`"DataCloneError"`).
   */
  postMessage(message: unknown): void;
  /**
   * Removes a previously registered listener for `"message"` or `"messageerror"`.
   *
   * @param type Event type (`"message"` or `"messageerror"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  override removeEventListener<K extends keyof BroadcastChannelEventMap>(
    type: K,
    listener: (this: BroadcastChannel, ev: BroadcastChannelEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  override removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}
