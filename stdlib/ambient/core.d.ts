/**
 * DOM events (`Event`, `EventTarget`), cancellation primitives (`AbortController`, `AbortSignal`), `DOMException`, `reportError()`, and Base64 utilities (`atob()`, `btoa()`).
 *
 * @module globalThis/core
 * @category Globals
 */

/**
 * Base options dictionary for `new Event()`.
 */
interface EventInit {
  /** Whether the event bubbles up through ancestors. Defaults to `false`. */
  bubbles?: boolean;
  /** Whether `preventDefault()` can cancel the event's default action. Defaults to `false`. */
  cancelable?: boolean;
  /** Whether the event crosses shadow boundaries. Defaults to `false`. */
  composed?: boolean;
}

/**
 * Options for `EventTarget.prototype.removeEventListener()`.
 */
interface EventListenerOptions {
  /** Whether the listener is registered for the capture phase. */
  capture?: boolean;
}

/**
 * Options for `EventTarget.prototype.addEventListener()`, extending
 * `EventListenerOptions`.
 */
interface AddEventListenerOptions extends EventListenerOptions {
  /** Invoke the listener at most once, then automatically remove it. */
  once?: boolean;
  /** Hint that the listener will not call `preventDefault()`. */
  passive?: boolean;
  /** Automatically removes the listener when the given `AbortSignal` aborts. */
  signal?: AbortSignal;
}

/**
 * Object listener accepted by `addEventListener()` and `removeEventListener()`.
 */
interface EventListenerObject {
  /**
   * Invoked when an event of the registered type is dispatched.
   *
   * @param object The dispatched `Event` instance.
   */
  handleEvent(object: Event): void;
}

/**
 * Callback function signature for event listeners.
 */
type EventListener = (event: Event) => void;

/**
 * Union of function and object event listener forms accepted by `EventTarget`.
 */
type EventListenerOrEventListenerObject = EventListener | EventListenerObject;

/**
 * Options dictionary for `new CloseEvent()`, extending `EventInit`.
 */
interface CloseEventInit extends EventInit {
  /** Close status code (e.g., `1000`). */
  code?: number;
  /** Human-readable close reason. */
  reason?: string;
  /** `true` if the connection closed cleanly. */
  wasClean?: boolean;
}

/**
 * Options dictionary for `new CustomEvent()`, extending `EventInit`.
 */
interface CustomEventInit<T = unknown> extends EventInit {
  /** Application-defined custom payload attached to the event. */
  detail?: T;
}

/**
 * Options dictionary for `new ErrorEvent()`, extending `EventInit`.
 */
interface ErrorEventInit extends EventInit {
  /** 1-based column number where the error occurred. */
  colno?: number;
  /** Thrown error value. */
  error?: unknown;
  /** Source file path or URL. */
  filename?: string;
  /** 1-based line number where the error occurred. */
  lineno?: number;
  /** Human-readable error message string. */
  message?: string;
}

/**
 * Options dictionary for `new MessageEvent()`, extending `EventInit`.
 */
interface MessageEventInit<T = unknown> extends EventInit {
  /** Message payload. */
  data?: T;
  /** Last event ID string (used by `EventSource`). */
  lastEventId?: string;
  /** Origin string of the message sender. */
  origin?: string;
  /** Transferred `MessagePort` instances. */
  ports?: readonly unknown[];
  /** Source port or `null`. */
  source?: unknown;
}

/**
 * Options dictionary for `new ProgressEvent()`, extending `EventInit`.
 */
interface ProgressEventInit extends EventInit {
  /** `true` if `total` is known. */
  lengthComputable?: boolean;
  /** Amount of work already performed. */
  loaded?: number;
  /** Total amount of work, or `0` if unknown. */
  total?: number;
}

/**
 * Options dictionary for `new PromiseRejectionEvent()`, extending `EventInit`.
 */
interface PromiseRejectionEventInit extends EventInit {
  /** The rejected `Promise`. */
  promise: Promise<unknown>;
  /** The rejection reason. */
  reason?: unknown;
}

/**
 * Options dictionary for `new StorageEvent()`, extending `EventInit`.
 */
interface StorageEventInit extends EventInit {
  /** Changed key name, or `null` if `clear()` was called. */
  key?: string | null;
  /** Value after the change, or `null` if the key was removed or cleared. */
  newValue?: string | null;
  /** Value before the change, or `null` if the key was newly added or cleared. */
  oldValue?: string | null;
  /** Affected `Storage` instance (`localStorage` or `sessionStorage`). */
  storageArea?: unknown;
  /** Associated origin/URL string. */
  url?: string;
}

/**
 * Standard Web error class thrown or rejected by Web APIs, with `message`,
 * `name`, and legacy numeric `code`.
 *
 * @example
 * ```ts
 * const err = new DOMException("Target handle is closed", "InvalidStateError");
 * console.log(`${err.name} (code ${err.code}): ${err.message}`);
 * ```
 */
declare class DOMException extends Error {
  /** Legacy code `20` (`"AbortError"`). */
  static readonly ABORT_ERR: 20;
  /** Legacy code `25` (`"DataCloneError"`). */
  static readonly DATA_CLONE_ERR: 25;
  /** Legacy code `2` (`"DOMStringSizeError"`). */
  static readonly DOMSTRING_SIZE_ERR: 2;
  /** Legacy code `3` (`"HierarchyRequestError"`). */
  static readonly HIERARCHY_REQUEST_ERR: 3;
  /** Legacy code `1` (`"IndexSizeError"`). */
  static readonly INDEX_SIZE_ERR: 1;
  /** Legacy code `10` (`"InUseAttributeError"`). */
  static readonly INUSE_ATTRIBUTE_ERR: 10;
  /** Legacy code `15` (`"InvalidAccessError"`). */
  static readonly INVALID_ACCESS_ERR: 15;
  /** Legacy code `5` (`"InvalidCharacterError"`). */
  static readonly INVALID_CHARACTER_ERR: 5;
  /** Legacy code `13` (`"InvalidModificationError"`). */
  static readonly INVALID_MODIFICATION_ERR: 13;
  /** Legacy code `24` (`"InvalidNodeTypeError"`). */
  static readonly INVALID_NODE_TYPE_ERR: 24;
  /** Legacy code `11` (`"InvalidStateError"`). */
  static readonly INVALID_STATE_ERR: 11;
  /** Legacy code `14` (`"NamespaceError"`). */
  static readonly NAMESPACE_ERR: 14;
  /** Legacy code `19` (`"NetworkError"`). */
  static readonly NETWORK_ERR: 19;
  /** Legacy code `6` (`"NoDataAllowedError"`). */
  static readonly NO_DATA_ALLOWED_ERR: 6;
  /** Legacy code `7` (`"NoModificationAllowedError"`). */
  static readonly NO_MODIFICATION_ALLOWED_ERR: 7;
  /** Legacy code `8` (`"NotFoundError"`). */
  static readonly NOT_FOUND_ERR: 8;
  /** Legacy code `9` (`"NotSupportedError"`). */
  static readonly NOT_SUPPORTED_ERR: 9;
  /** Legacy code `22` (`"QuotaExceededError"`). */
  static readonly QUOTA_EXCEEDED_ERR: 22;
  /** Legacy code `18` (`"SecurityError"`). */
  static readonly SECURITY_ERR: 18;
  /** Legacy code `12` (`"SyntaxError"`). */
  static readonly SYNTAX_ERR: 12;
  /** Legacy code `23` (`"TimeoutError"`). */
  static readonly TIMEOUT_ERR: 23;
  /** Legacy code `17` (`"TypeMismatchError"`). */
  static readonly TYPE_MISMATCH_ERR: 17;
  /** Legacy code `21` (`"URLMismatchError"`). */
  static readonly URL_MISMATCH_ERR: 21;
  /** Legacy code `16` (`"ValidationError"`). */
  static readonly VALIDATION_ERR: 16;
  /** Legacy code `4` (`"WrongDocumentError"`). */
  static readonly WRONG_DOCUMENT_ERR: 4;

  /** Legacy numeric error code corresponding to `name` (or `0` if `name` has no legacy code). */
  readonly code: number;
  /** Human-readable error message. */
  readonly message: string;
  /** Error name (e.g., `"AbortError"`, `"InvalidStateError"`, `"NotFoundError"`, `"DataCloneError"`). */
  readonly name: string;

  /**
   * Creates a `DOMException` with `message` (defaults to `""`) and `name`
   * (defaults to `"Error"`). Legacy `code` is populated automatically from
   * `name`.
   *
   * @param message Optional human-readable error description (defaults to `""`).
   * @param name Optional DOM exception error name (defaults to `"Error"`).
   */
  constructor(message?: string, name?: string);
}

/**
 * Base class for all standard DOM and global events.
 *
 * @example
 * ```ts
 * const evt = new Event("refresh", { cancelable: true });
 * evt.preventDefault();
 * console.log(`type=${evt.type}, defaultPrevented=${evt.defaultPrevented}`);
 * ```
 */
declare class Event {
  /** Event has arrived at its target (`2`). */
  static readonly AT_TARGET: 2;
  /** Event is bubbling back up through target ancestors (`3`). */
  static readonly BUBBLING_PHASE: 3;
  /** Event is propagating down through target ancestors (`1`). */
  static readonly CAPTURING_PHASE: 1;
  /** Event is not currently being processed (`0`). */
  static readonly NONE: 0;

  /** Whether the event bubbles up through ancestors. */
  readonly bubbles: boolean;
  /** Whether `preventDefault()` can cancel the default action. */
  readonly cancelable: boolean;
  /** Whether the event crosses shadow boundaries. */
  readonly composed: boolean;
  /** Target whose listener is currently executing. */
  readonly currentTarget: EventTarget | null;
  /** `true` if `preventDefault()` was called on a cancelable event. */
  readonly defaultPrevented: boolean;
  /** Current dispatch phase (`0`–`3`). */
  readonly eventPhase: number;
  /** `true` when dispatched by the runtime, or `false` when dispatched via `dispatchEvent()`. */
  readonly isTrusted: boolean;
  /** Original target on which the event was dispatched. */
  readonly target: EventTarget | null;
  /** High-resolution timestamp in milliseconds when the event was created. */
  readonly timeStamp: number;
  /** Event type name. */
  readonly type: string;

  /**
   * Creates a new `Event`.
   *
   * @param type Event type name.
   * @param eventInitDict Optional initialization options (`bubbles`, `cancelable`, `composed`).
   */
  constructor(type: string, eventInitDict?: EventInit);

  /**
   * Returns the propagation path of `EventTarget` objects.
   *
   * @returns Ordered array of `EventTarget` objects along the dispatch path.
   */
  composedPath(): EventTarget[];

  /**
   * Marks `defaultPrevented` as `true` if `cancelable` is `true`.
   */
  preventDefault(): void;

  /**
   * Stops propagation and prevents remaining listeners on the current target
   * from running.
   */
  stopImmediatePropagation(): void;

  /**
   * Prevents further propagation to subsequent targets.
   */
  stopPropagation(): void;
}

/**
 * Base class implemented by objects that can receive events and have listeners
 * attached (`globalThis`, `AbortSignal`, `BroadcastChannel`, `MessagePort`,
 * `EventSource`, `FileReader`, `Node`, etc.).
 *
 * @example
 * ```ts
 * const target = new EventTarget();
 * const controller = new AbortController();
 *
 * target.addEventListener(
 *   "ping",
 *   () => {
 *     console.log("Received ping");
 *   },
 *   { signal: controller.signal },
 * );
 *
 * target.dispatchEvent(new Event("ping"));
 * controller.abort();
 * target.dispatchEvent(new Event("ping")); // Not logged
 * ```
 */
declare class EventTarget {
  /** Creates a new `EventTarget`. */
  constructor();

  /**
   * Registers `callback` for `type`. Passing `{ signal }` in `options`
   * automatically removes the listener when the `AbortSignal` aborts;
   * `{ once: true }` removes it after the first invocation.
   *
   * @param type Event type name to listen for.
   * @param callback Listener function, `EventListenerObject`, or `null`.
   * @param options Optional `AddEventListenerOptions` or boolean `capture` flag.
   */
  addEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: AddEventListenerOptions | boolean,
  ): void;

  /**
   * Dispatches `event` synchronously to registered listeners.
   *
   * @param event Event instance to dispatch.
   * @returns `false` if `event.cancelable` is `true` and `preventDefault()` was called, otherwise `true`.
   */
  dispatchEvent(event: Event): boolean;

  /**
   * Removes a matching listener previously registered with `addEventListener()`.
   *
   * @param type Event type name.
   * @param callback Listener function, `EventListenerObject`, or `null`.
   * @param options Optional `EventListenerOptions` or boolean `capture` flag.
   */
  removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject | null,
    options?: EventListenerOptions | boolean,
  ): void;
}

/**
 * Event dispatched when a connection such as a `WebSocket` or
 * `WebSocketStream` closes.
 *
 * @example
 * ```ts
 * const closeEvt = new CloseEvent("close", {
 *   code: 1000,
 *   reason: "Normal closure",
 *   wasClean: true,
 * });
 * console.log(`Closed (${closeEvt.code}, clean=${closeEvt.wasClean}): ${closeEvt.reason}`);
 * ```
 */
declare class CloseEvent extends Event {
  /** Close status code (e.g., `1000`). */
  readonly code: number;
  /** Human-readable close reason. */
  readonly reason: string;
  /** `true` if the connection closed cleanly. */
  readonly wasClean: boolean;

  /**
   * Creates a new `CloseEvent`.
   *
   * @param type Event type name (typically `"close"`).
   * @param eventInitDict Optional close event initialization fields.
   */
  constructor(type: string, eventInitDict?: CloseEventInit);
}

/**
 * Event carrying application-defined data in its `detail` property.
 *
 * @example
 * ```ts
 * interface SavePayload {
 *   readonly path: string;
 * }
 *
 * const bus = new EventTarget();
 * bus.addEventListener("saved", (event: Event) => {
 *   if (event instanceof CustomEvent) {
 *     const detail = event.detail as SavePayload;
 *     console.log(`Saved file: ${detail.path}`);
 *   }
 * });
 *
 * bus.dispatchEvent(new CustomEvent<SavePayload>("saved", { detail: { path: "notes.md" } }));
 * ```
 */
declare class CustomEvent<T = unknown> extends Event {
  /** Custom payload passed in `eventInitDict.detail`. */
  readonly detail: T;

  /**
   * Creates a new `CustomEvent`.
   *
   * @param type Event type name.
   * @param eventInitDict Optional initialization options including `detail`.
   */
  constructor(type: string, eventInitDict?: CustomEventInit<T>);
}

/**
 * Event representing a runtime error, dispatched on `globalThis` when an
 * uncaught synchronous exception occurs or `reportError()` is called.
 *
 * @example
 * ```ts
 * const errEvent = new ErrorEvent("error", {
 *   message: "Unexpected state",
 *   filename: "mod.ts",
 *   lineno: 42,
 *   colno: 5,
 *   error: new Error("Unexpected state"),
 * });
 * console.log(`${errEvent.filename}:${errEvent.lineno}:${errEvent.colno} - ${errEvent.message}`);
 * ```
 */
declare class ErrorEvent extends Event {
  /** 1-based column number where the error occurred. */
  readonly colno: number;
  /** Thrown error value. */
  readonly error: unknown;
  /** Source file path or URL. */
  readonly filename: string;
  /** 1-based line number where the error occurred. */
  readonly lineno: number;
  /** Error message string. */
  readonly message: string;

  /**
   * Creates a new `ErrorEvent`.
   *
   * @param type Event type name (typically `"error"`).
   * @param eventInitDict Optional error metadata fields.
   */
  constructor(type: string, eventInitDict?: ErrorEventInit);
}

/**
 * Event representing a message received by `BroadcastChannel`, `MessagePort`,
 * `EventSource`, or `WebSocket`.
 *
 * @example
 * ```ts
 * const msg = new MessageEvent("message", { data: { count: 1 } });
 * console.log("Message data:", msg.data);
 * ```
 */
declare class MessageEvent<T = unknown> extends Event {
  /** Message payload. */
  readonly data: T;
  /** Last event ID string (used by `EventSource`). */
  readonly lastEventId: string;
  /** Origin string of the sender. */
  readonly origin: string;
  /** Transferred `MessagePort` instances. */
  readonly ports: readonly unknown[];
  /** Source port or `null`. */
  readonly source: unknown;

  /**
   * Creates a new `MessageEvent`.
   *
   * @param type Event type name (typically `"message"`).
   * @param eventInitDict Optional message payload and metadata fields.
   */
  constructor(type: string, eventInitDict?: MessageEventInit<T>);
}

/**
 * Event measuring progress of an underlying operation such as `FileReader`.
 *
 * @example
 * ```ts
 * const progress = new ProgressEvent("progress", {
 *   lengthComputable: true,
 *   loaded: 512,
 *   total: 1024,
 * });
 * console.log(`Progress: ${(progress.loaded / progress.total) * 100}%`);
 * ```
 */
declare class ProgressEvent<T extends EventTarget = EventTarget> extends Event {
  /** `true` if `total` is known. */
  readonly lengthComputable: boolean;
  /** Amount of work already performed. */
  readonly loaded: number;
  /** Target `EventTarget` or `null`. */
  readonly target: T | null;
  /** Total amount of work, or `0` if unknown. */
  readonly total: number;

  /**
   * Creates a new `ProgressEvent`.
   *
   * @param type Event type name (e.g., `"progress"`, `"load"`, `"loadend"`).
   * @param eventInitDict Optional progress counts (`lengthComputable`, `loaded`, `total`).
   */
  constructor(type: string, eventInitDict?: ProgressEventInit);
}

/**
 * Event dispatched on `globalThis` when a `Promise` rejection is unhandled
 * (`"unhandledrejection"`) or subsequently handled (`"rejectionhandled"`).
 *
 * @example
 * ```ts
 * globalThis.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
 *   event.preventDefault();
 *   console.log("Caught unhandled rejection:", event.reason);
 * });
 * ```
 */
declare class PromiseRejectionEvent extends Event {
  /** The rejected `Promise`. */
  readonly promise: Promise<unknown>;
  /** The rejection reason. */
  readonly reason: unknown;

  /**
   * Creates a new `PromiseRejectionEvent`.
   *
   * @param type Event type name (`"unhandledrejection"` or `"rejectionhandled"`).
   * @param eventInitDict Required rejection details (`promise` and optional `reason`).
   */
  constructor(type: string, eventInitDict: PromiseRejectionEventInit);
}

/**
 * Event dispatched on `globalThis` (`"storage"`) when `localStorage` is
 * modified from another thread or process.
 *
 * @example
 * ```ts
 * globalThis.addEventListener("storage", (event: Event) => {
 *   const storageEvent = event as StorageEvent;
 *   console.log(
 *     `Storage updated: key=${storageEvent.key ?? "(cleared)"} old=${storageEvent.oldValue ?? "null"} new=${storageEvent.newValue ?? "null"}`,
 *   );
 * });
 * ```
 */
declare class StorageEvent extends Event {
  /** Modified key name, or `null` if `clear()` was called. */
  readonly key: string | null;
  /** New value, or `null` if the key was removed or cleared. */
  readonly newValue: string | null;
  /** Previous value, or `null` if the key was newly added or cleared. */
  readonly oldValue: string | null;
  /** Reference to the affected `Storage` object. */
  readonly storageArea: unknown;
  /** Origin/URL associated with the change. */
  readonly url: string;

  /**
   * Creates a new `StorageEvent`.
   *
   * @param type Event type name (typically `"storage"`).
   * @param eventInitDict Optional storage change metadata.
   */
  constructor(type: string, eventInitDict?: StorageEventInit);
}

/**
 * Map of event names to `Event` types dispatched by `AbortSignal`.
 */
interface AbortSignalEventMap {
  /** Fired once when the signal transitions to the aborted state. */
  abort: Event;
}

/**
 * `EventTarget` whose state transitions once when aborted, communicating
 * cancellation state to `fetch()` requests, stream pipelines, and custom async
 * tasks.
 *
 * @example
 * ```ts
 * async function fetchWithTimeout(url: string, timeoutMilliseconds: number): Promise<string> {
 *   const controller = new AbortController();
 *   const timerId = setTimeout(() => {
 *     controller.abort(new DOMException("Timed out", "TimeoutError"));
 *   }, timeoutMilliseconds);
 *
 *   try {
 *     controller.signal.throwIfAborted();
 *     const response = await fetch(url, { signal: controller.signal });
 *     return await response.text();
 *   } finally {
 *     clearTimeout(timerId);
 *   }
 * }
 *
 * try {
 *   const body = await fetchWithTimeout("https://example.com/data.txt", 2500);
 *   console.log(`Fetched ${body.length} characters`);
 * } catch (error: unknown) {
 *   console.error("Operation failed or aborted:", error);
 * }
 * ```
 */
declare class AbortSignal extends EventTarget {
  /** `true` once aborted, or `false` otherwise. */
  readonly aborted: boolean;
  /** Handler invoked on `"abort"`. */
  onabort: ((this: AbortSignal, event: Event) => unknown) | null;
  /** Reason passed to `abort()`, or `undefined` if not aborted. */
  readonly reason: unknown;

  /**
   * Returns an `AbortSignal` that is already aborted with `reason` (defaulting
   * to an `"AbortError"` `DOMException`).
   *
   * @param reason Optional abort reason.
   * @returns An already-aborted `AbortSignal`.
   */
  static abort(reason?: unknown): AbortSignal;

  /**
   * Registers a typed listener for a known `AbortSignal` event (such as
   * `"abort"`).
   *
   * @param type Event type name.
   * @param listener Listener callback.
   * @param options Optional `AddEventListenerOptions` or boolean `capture` flag.
   */
  addEventListener<K extends keyof AbortSignalEventMap>(
    type: K,
    listener: (this: AbortSignal, event: AbortSignalEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `type`.
   *
   * @param type Event type name.
   * @param listener Listener function, `EventListenerObject`, or `null`.
   * @param options Optional `AddEventListenerOptions` or boolean `capture` flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;

  /**
   * Returns a composite `AbortSignal` that aborts as soon as any signal in
   * `signals` aborts, adopting the first aborted signal's `reason`.
   *
   * @param signals Iterable of `AbortSignal` instances to combine.
   * @returns A composite `AbortSignal`.
   */
  static any(signals: Iterable<AbortSignal>): AbortSignal;

  /**
   * Removes a registered typed listener for a known `AbortSignal` event.
   *
   * @param type Event type name.
   * @param listener Listener callback to remove.
   * @param options Optional `EventListenerOptions` or boolean `capture` flag.
   */
  removeEventListener<K extends keyof AbortSignalEventMap>(
    type: K,
    listener: (this: AbortSignal, event: AbortSignalEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a registered listener for `type`.
   *
   * @param type Event type name.
   * @param listener Listener function, `EventListenerObject`, or `null`.
   * @param options Optional `EventListenerOptions` or boolean `capture` flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;

  /**
   * Throws `this.reason` synchronously if `this.aborted` is `true`.
   *
   * @throws `unknown` When the signal has been aborted (throws `this.reason`).
   */
  throwIfAborted(): void;

  /**
   * Returns an `AbortSignal` that automatically aborts with a `"TimeoutError"`
   * `DOMException` after `milliseconds` have elapsed.
   *
   * @param milliseconds Delay in milliseconds before aborting.
   * @returns A timeout-driven `AbortSignal`.
   */
  static timeout(milliseconds: number): AbortSignal;
}

/**
 * Owns an `AbortSignal` and signals cancellation to observing operations such
 * as `fetch()`, stream pipelines, and custom async tasks.
 *
 * @example
 * ```ts
 * const controller = new AbortController();
 *
 * controller.signal.addEventListener("abort", () => {
 *   console.log("Aborted with reason:", controller.signal.reason);
 * });
 *
 * controller.abort(new Error("Request cancelled by user"));
 * console.log("Is aborted:", controller.signal.aborted);
 * ```
 */
declare class AbortController {
  /** Signal controlled by this instance. */
  readonly signal: AbortSignal;

  /** Creates an un-aborted `AbortController`. */
  constructor();

  /**
   * Sets `signal.aborted` to `true`, assigns `signal.reason` (defaulting to an
   * `"AbortError"` `DOMException` when omitted or `undefined`), and dispatches
   * `"abort"` on `signal`. Subsequent calls are no-ops.
   *
   * @param reason Optional abort reason stored on `signal.reason`.
   */
  abort(reason?: unknown): void;
}

/**
 * Decodes Base64 ASCII into a binary string where each character represents one
 * byte (`0x00`–`0xFF`).
 *
 * @param data Base64 ASCII input (ASCII whitespace is ignored).
 * @returns Decoded binary string.
 * @throws `DOMException` When `data` is invalid Base64 input (`"InvalidCharacterError"`).
 *
 * @example
 * ```ts
 * const encoded = "SGVsbG8sIHdvcmxkIQ==";
 * const decoded = atob(encoded);
 * console.log(decoded); // "Hello, world!"
 * ```
 */
declare function atob(data: string): string;

/**
 * Encodes a binary string (code units `U+0000`–`U+00FF`) into Base64 ASCII.
 *
 * @param data Binary string with code units `<= 0xFF`.
 * @returns Base64-encoded ASCII string.
 * @throws `DOMException` When any code unit in `data` exceeds `0xFF` (`"InvalidCharacterError"`).
 *
 * @example
 * ```ts
 * const text = "Hello, world!";
 * const encoded = btoa(text);
 * console.log(encoded); // "SGVsbG8sIHdvcmxkIQ=="
 *
 * const roundTrip = atob(encoded);
 * console.log(roundTrip === text); // true
 * ```
 */
declare function btoa(data: string): string;

/**
 * Dispatches an `"error"` `ErrorEvent` on `globalThis` and logs it via the
 * runtime error reporter without throwing or interrupting control flow.
 *
 * @param error Any error value to report.
 *
 * @example
 * ```ts
 * globalThis.addEventListener("error", (event: ErrorEvent) => {
 *   console.log(`Captured reported error: ${event.message}`);
 * });
 *
 * function runBackgroundTask(): void {
 *   try {
 *     throw new DOMException("Background sync skipped", "AbortError");
 *   } catch (error: unknown) {
 *     reportError(error);
 *   }
 * }
 *
 * runBackgroundTask();
 * console.log("Control flow continued normally.");
 * ```
 */
declare function reportError(error: unknown): void;

/**
 * Runtime lifecycle events emitted on `globalThis` (which inherits from
 * `EventTarget`).
 *
 * @example
 * ```ts
 * globalThis.addEventListener("online", () => {
 *   console.log("Network online:", navigator.onLine);
 * });
 *
 * globalThis.addEventListener("offline", () => {
 *   console.log("Network offline:", navigator.onLine);
 * });
 *
 * globalThis.addEventListener("languagechange", () => {
 *   console.log("Locale updated:", navigator.language);
 * });
 * ```
 */
interface GlobalEventMap {
  /** Fired on uncaught synchronous exceptions and `reportError()`. */
  error: ErrorEvent;
  /** Fired when the OS locale changes (synchronized with `navigator.language` and `navigator.languages`). */
  languagechange: Event;
  /** Fired when network connectivity transitions to offline (synchronized with `navigator.onLine`). */
  offline: Event;
  /** Fired when network connectivity transitions to online (synchronized with `navigator.onLine`). */
  online: Event;
  /** Fired when a previously unhandled rejected `Promise` later has a `.catch()` handler attached. */
  rejectionhandled: PromiseRejectionEvent;
  /** Fired when a rejected `Promise` has no rejection handler at the end of a microtask turn. */
  unhandledrejection: PromiseRejectionEvent;
}

/**
 * Registers a typed listener on `globalThis` for a runtime lifecycle event in
 * `GlobalEventMap`.
 *
 * @param type Global event type name.
 * @param listener Listener callback.
 * @param options Optional `AddEventListenerOptions` or boolean `capture` flag.
 */
declare function addEventListener<K extends keyof GlobalEventMap>(
  type: K,
  listener: (event: GlobalEventMap[K]) => unknown,
  options?: boolean | AddEventListenerOptions,
): void;
/**
 * Registers an event listener on `globalThis`.
 *
 * @param type Event type name.
 * @param listener Listener function, `EventListenerObject`, or `null`.
 * @param options Optional `AddEventListenerOptions` or boolean `capture` flag.
 */
declare function addEventListener(
  type: string,
  listener: EventListenerOrEventListenerObject | null,
  options?: boolean | AddEventListenerOptions,
): void;

/**
 * Removes a typed listener previously registered on `globalThis` for a
 * `GlobalEventMap` event.
 *
 * @param type Global event type name.
 * @param listener Listener callback to remove.
 * @param options Optional `EventListenerOptions` or boolean `capture` flag.
 */
declare function removeEventListener<K extends keyof GlobalEventMap>(
  type: K,
  listener: (event: GlobalEventMap[K]) => unknown,
  options?: boolean | EventListenerOptions,
): void;
/**
 * Removes an event listener previously registered on `globalThis`.
 *
 * @param type Event type name.
 * @param listener Listener function, `EventListenerObject`, or `null`.
 * @param options Optional `EventListenerOptions` or boolean `capture` flag.
 */
declare function removeEventListener(
  type: string,
  listener: EventListenerOrEventListenerObject | null,
  options?: boolean | EventListenerOptions,
): void;

/**
 * Dispatches `event` synchronously on `globalThis`.
 *
 * @param event Event instance to dispatch.
 * @returns `false` if `event.cancelable` is `true` and `preventDefault()` was called, otherwise `true`.
 */
declare function dispatchEvent(event: Event): boolean;

/**
 * ECMAScript module metadata object exposed via `import.meta`.
 */
interface ImportMeta {
  /** URL string of the current module (supported in static `new URL("./...", import.meta.url)` expressions). */
  readonly url: string;
}
