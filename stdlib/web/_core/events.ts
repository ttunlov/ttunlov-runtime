/**
 * Core Web Event class and standard event subclasses.
 *
 * @module
 * @internal
 */
/* oxlint-disable max-classes-per-file */
/** Initialization dictionary for `Event`. */
export interface LocalEventInit {
  bubbles?: boolean;
  cancelable?: boolean;
  composed?: boolean;
}

/** Initialization dictionary for `CustomEvent`. */
export interface LocalCustomEventInit extends LocalEventInit {
  detail?: unknown;
}

/** Initialization dictionary for `ErrorEvent`. */
export interface LocalErrorEventInit extends LocalEventInit {
  colno?: unknown;
  error?: unknown;
  filename?: unknown;
  lineno?: unknown;
  message?: unknown;
}

/** Initialization dictionary for `PromiseRejectionEvent`. */
export interface LocalPromiseRejectionEventInit extends LocalEventInit {
  promise: Promise<unknown>;
  reason?: unknown;
}

/** Initialization dictionary for `ProgressEvent`. */
export interface LocalProgressEventInit extends LocalEventInit {
  lengthComputable?: boolean;
  loaded?: unknown;
  total?: unknown;
}

/** Initialization dictionary for `CloseEvent`. */
export interface LocalCloseEventInit extends LocalEventInit {
  code?: unknown;
  reason?: unknown;
  wasClean?: boolean;
}

/** Initialization dictionary for `MessageEvent`. */
export interface LocalMessageEventInit extends LocalEventInit {
  data?: unknown;
  lastEventId?: unknown;
  origin?: unknown;
  ports?: readonly unknown[];
  source?: unknown;
}

/** Initialization dictionary for `StorageEvent`. */
export interface LocalStorageEventInit extends LocalEventInit {
  key?: string | null;
  newValue?: string | null;
  oldValue?: string | null;
  storageArea?: unknown;
  url?: unknown;
}

let monotonicMillisecondsReader: () => number = (): number => 0;

/**
 * Installs the monotonic clock reader used to populate `Event.timeStamp`.
 */
export function setMonotonicMillisecondsReader(reader: () => number): void {
  monotonicMillisecondsReader = reader;
}

/**
 * Core Web `Event` implementation.
 */
export class Event {
  static readonly AT_TARGET: number = 2;
  static readonly BUBBLING_PHASE: number = 3;
  static readonly CAPTURING_PHASE: number = 1;
  static readonly NONE: number = 0;

  readonly bubbles: boolean;
  readonly cancelable: boolean;
  readonly composed: boolean;
  currentTarget: EventTarget | null;
  eventPhase: number;
  isDefaultPrevented: boolean;
  isInPassiveListener: boolean;
  isTrusted: boolean;
  shouldStopImmediatePropagation: boolean;
  shouldStopPropagation: boolean;
  target: EventTarget | null;
  readonly timeStamp: number;
  readonly type: string;

  constructor(type: string, init?: LocalEventInit) {
    if (arguments.length === 0) {
      throw new TypeError("Event constructor requires a type argument");
    }
    const resolvedInit: LocalEventInit = init && typeof init === "object" ? init : {};
    this.type = String(type);
    this.bubbles = Boolean(resolvedInit.bubbles);
    this.cancelable = Boolean(resolvedInit.cancelable);
    this.composed = Boolean(resolvedInit.composed);
    this.timeStamp = monotonicMillisecondsReader();
    this.isTrusted = false;
    this.target = null;
    this.currentTarget = null;
    this.eventPhase = Event.NONE;
    this.isDefaultPrevented = false;
    this.shouldStopPropagation = false;
    this.shouldStopImmediatePropagation = false;
    this.isInPassiveListener = false;
  }

  composedPath(): EventTarget[] {
    return this.currentTarget === null ? [] : [this.currentTarget];
  }

  get defaultPrevented(): boolean {
    return this.isDefaultPrevented;
  }

  preventDefault(): void {
    if (this.cancelable && !this.isInPassiveListener) {
      this.isDefaultPrevented = true;
    }
  }

  stopImmediatePropagation(): void {
    this.shouldStopPropagation = true;
    this.shouldStopImmediatePropagation = true;
  }

  stopPropagation(): void {
    this.shouldStopPropagation = true;
  }
}

/**
 * Web `CustomEvent` carrying an arbitrary `detail` payload.
 */
export class CustomEvent extends Event {
  readonly detail: unknown;

  constructor(type: string, init?: LocalCustomEventInit) {
    super(type, init);
    const resolvedInit: LocalCustomEventInit = init && typeof init === "object" ? init : {};
    this.detail = Object.prototype.hasOwnProperty.call(resolvedInit, "detail")
      ? resolvedInit.detail
      : null;
  }
}

/**
 * Web `ErrorEvent` carrying message, source location, and error details.
 */
export class ErrorEvent extends Event {
  readonly colno: number;
  readonly error: unknown;
  readonly filename: string;
  readonly lineno: number;
  readonly message: string;

  constructor(type: string, init?: LocalErrorEventInit) {
    super(type, init);
    const resolvedInit: LocalErrorEventInit = init && typeof init === "object" ? init : {};
    this.message = resolvedInit.message === undefined ? "" : String(resolvedInit.message);
    this.filename = resolvedInit.filename === undefined ? "" : String(resolvedInit.filename);
    this.lineno = resolvedInit.lineno === undefined ? 0 : Number(resolvedInit.lineno);
    this.colno = resolvedInit.colno === undefined ? 0 : Number(resolvedInit.colno);
    this.error = Object.prototype.hasOwnProperty.call(resolvedInit, "error")
      ? resolvedInit.error
      : null;
  }
}

/**
 * Web `PromiseRejectionEvent` emitted for unhandled and late-handled rejections.
 */
export class PromiseRejectionEvent extends Event {
  readonly promise: Promise<unknown>;
  readonly reason: unknown;

  constructor(type: string, init: LocalPromiseRejectionEventInit) {
    if (!init || typeof init !== "object" || init.promise === undefined) {
      throw new TypeError("PromiseRejectionEvent requires an init dictionary with a promise");
    }
    super(type, init);
    this.promise = init.promise;
    this.reason = init.reason;
  }
}

/**
 * Web `ProgressEvent` reporting numeric progress metrics.
 */
export class ProgressEvent extends Event {
  readonly lengthComputable: boolean;
  readonly loaded: number;
  readonly total: number;

  constructor(type: string, init?: LocalProgressEventInit) {
    super(type, init);
    const resolvedInit: LocalProgressEventInit = init && typeof init === "object" ? init : {};
    this.lengthComputable = Boolean(resolvedInit.lengthComputable);
    this.loaded = resolvedInit.loaded === undefined ? 0 : Number(resolvedInit.loaded);
    this.total = resolvedInit.total === undefined ? 0 : Number(resolvedInit.total);
  }
}

/**
 * Web `CloseEvent` reporting WebSocket close status details.
 */
export class CloseEvent extends Event {
  readonly code: number;
  readonly reason: string;
  readonly wasClean: boolean;

  constructor(type: string, init?: LocalCloseEventInit) {
    super(type, init);
    const resolvedInit: LocalCloseEventInit = init && typeof init === "object" ? init : {};
    this.wasClean = Boolean(resolvedInit.wasClean);
    this.code = resolvedInit.code === undefined ? 0 : Number(resolvedInit.code);
    this.reason = resolvedInit.reason === undefined ? "" : String(resolvedInit.reason);
  }
}

/**
 * Web `MessageEvent` carrying cross-context message data and frozen ports.
 */
export class MessageEvent extends Event {
  readonly data: unknown;
  readonly lastEventId: string;
  readonly origin: string;
  readonly ports: readonly unknown[];
  readonly source: unknown;

  constructor(type: string, init?: LocalMessageEventInit) {
    super(type, init);
    const resolvedInit: LocalMessageEventInit = init && typeof init === "object" ? init : {};
    this.data = Object.prototype.hasOwnProperty.call(resolvedInit, "data")
      ? resolvedInit.data
      : null;
    this.origin = resolvedInit.origin === undefined ? "" : String(resolvedInit.origin);
    this.lastEventId =
      resolvedInit.lastEventId === undefined ? "" : String(resolvedInit.lastEventId);
    this.source = resolvedInit.source === undefined ? null : resolvedInit.source;
    this.ports = Array.isArray(resolvedInit.ports)
      ? Object.freeze(resolvedInit.ports.slice())
      : Object.freeze([]);
  }
}

/**
 * Web `StorageEvent` reporting storage key mutations.
 */
export class StorageEvent extends Event {
  readonly key: string | null;
  readonly newValue: string | null;
  readonly oldValue: string | null;
  readonly storageArea: unknown;
  readonly url: string;

  constructor(type: string, init?: LocalStorageEventInit) {
    super(type, init);
    const resolvedInit: LocalStorageEventInit = init && typeof init === "object" ? init : {};
    this.key = resolvedInit.key === undefined ? null : resolvedInit.key;
    this.oldValue = resolvedInit.oldValue === undefined ? null : resolvedInit.oldValue;
    this.newValue = resolvedInit.newValue === undefined ? null : resolvedInit.newValue;
    this.url = resolvedInit.url === undefined ? "" : String(resolvedInit.url);
    this.storageArea = resolvedInit.storageArea === undefined ? null : resolvedInit.storageArea;
  }
}
