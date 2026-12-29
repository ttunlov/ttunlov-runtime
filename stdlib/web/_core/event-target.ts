/**
 * Core Web EventTarget listener registration and dispatch implementation.
 *
 * @module
 * @internal
 */
import { Event } from "./events.ts";

/** Options accepted by `EventTarget.prototype.removeEventListener`. */
export interface LocalEventListenerOptions {
  capture?: boolean;
}

/** Options accepted by `EventTarget.prototype.addEventListener`. */
export interface LocalAddEventListenerOptions extends LocalEventListenerOptions {
  once?: boolean;
  passive?: boolean;
  signal?: {
    readonly aborted: boolean;
    addEventListener(type: string, callback: () => void, options?: { once?: boolean }): void;
  };
}

/** Object-form event listener implementing `handleEvent`. */
export interface LocalEventListenerObject {
  handleEvent(event: unknown): void;
}

/** Function or object event listener accepted by `EventTarget`. */
export type LocalEventListener =
  | ((this: unknown, event: unknown) => unknown)
  | LocalEventListenerObject;

interface ListenerRecord {
  callback: LocalEventListener;
  isCapture: boolean;
  isOnce: boolean;
  isPassive: boolean;
  isRemoved: boolean;
}

const EVENT_TARGET_LISTENER_COUNT_SYMBOL: symbol = Symbol.for("ttunlov.eventTarget.listenerCount");

const listenerStore: WeakMap<object, Map<string, ListenerRecord[]>> = new WeakMap<
  object,
  Map<string, ListenerRecord[]>
>();

function getOrCreateListenerMap(target: object): Map<string, ListenerRecord[]> {
  let listenerMap = listenerStore.get(target);
  if (listenerMap === undefined) {
    listenerMap = new Map<string, ListenerRecord[]>();
    listenerStore.set(target, listenerMap);
  }
  return listenerMap;
}

function normalizeCaptureOption(options: unknown): boolean {
  if (typeof options === "boolean") {
    return options;
  }
  if (options && typeof options === "object") {
    return Boolean((options as LocalEventListenerOptions).capture);
  }
  return false;
}

function hasExistingListener(
  listeners: readonly ListenerRecord[],
  callback: LocalEventListener,
  isCapture: boolean,
): boolean {
  for (let listenerIndex = 0; listenerIndex < listeners.length; listenerIndex += 1) {
    const existingRecord = listeners[listenerIndex];
    if (
      existingRecord !== undefined &&
      existingRecord.callback === callback &&
      existingRecord.isCapture === isCapture
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Core Web `EventTarget` supporting listener deduplication, `once`, `passive`, and `signal`.
 */
export class EventTarget {
  addEventListener(
    type: string,
    callback: LocalEventListener | null | undefined,
    options?: LocalAddEventListenerOptions | boolean,
  ): void {
    if (callback === null || callback === undefined) {
      return;
    }
    if (typeof callback !== "function" && typeof callback !== "object") {
      throw new TypeError("Event listener must be a function or an EventListenerObject");
    }
    const eventType = String(type);
    const isCapture = normalizeCaptureOption(options);
    const resolvedOptions: LocalAddEventListenerOptions =
      options && typeof options === "object" ? options : {};
    const abortSignal = resolvedOptions.signal;
    if (abortSignal && abortSignal.aborted) {
      return;
    }

    const listenerMap = getOrCreateListenerMap(this);
    let listeners = listenerMap.get(eventType);
    if (listeners === undefined) {
      listeners = [];
      listenerMap.set(eventType, listeners);
    }
    if (hasExistingListener(listeners, callback, isCapture)) {
      return;
    }
    listeners.push({
      callback,
      isCapture,
      isOnce: Boolean(resolvedOptions.once),
      isPassive: Boolean(resolvedOptions.passive),
      isRemoved: false,
    });

    if (abortSignal && typeof abortSignal.addEventListener === "function") {
      abortSignal.addEventListener(
        "abort",
        (): void => {
          this.removeEventListener(eventType, callback, { capture: isCapture });
        },
        { once: true },
      );
    }
  }

  dispatchEvent(event: Event): boolean {
    if (!(event instanceof Event)) {
      throw new TypeError("dispatchEvent argument must be an Event");
    }
    const eventTarget = this as unknown as globalThis.EventTarget;
    event.target = eventTarget;
    event.currentTarget = eventTarget;
    event.eventPhase = Event.AT_TARGET;
    event.shouldStopPropagation = false;
    event.shouldStopImmediatePropagation = false;

    const listenerMap = listenerStore.get(this);
    const listeners = listenerMap ? listenerMap.get(event.type) : undefined;
    if (listeners && listeners.length > 0) {
      const listenerSnapshot = listeners.slice();
      for (let listenerIndex = 0; listenerIndex < listenerSnapshot.length; listenerIndex += 1) {
        const listenerRecord = listenerSnapshot[listenerIndex];
        if (listenerRecord === undefined || listenerRecord.isRemoved) {
          continue;
        }
        if (listenerRecord.isOnce) {
          this.removeEventListener(event.type, listenerRecord.callback, {
            capture: listenerRecord.isCapture,
          });
        }
        const previousPassiveState = event.isInPassiveListener;
        event.isInPassiveListener = listenerRecord.isPassive;
        try {
          if (typeof listenerRecord.callback === "function") {
            listenerRecord.callback.call(this, event);
          } else if (typeof listenerRecord.callback.handleEvent === "function") {
            listenerRecord.callback.handleEvent(event);
          }
        } finally {
          event.isInPassiveListener = previousPassiveState;
        }
        if (event.shouldStopImmediatePropagation) {
          break;
        }
      }
    }

    event.currentTarget = null;
    event.eventPhase = Event.NONE;
    return !event.defaultPrevented;
  }

  removeEventListener(
    type: string,
    callback: LocalEventListener | null | undefined,
    options?: LocalEventListenerOptions | boolean,
  ): void {
    if (callback === null || callback === undefined) {
      return;
    }
    const eventType = String(type);
    const isCapture = normalizeCaptureOption(options);
    const listenerMap = listenerStore.get(this);
    if (listenerMap === undefined) {
      return;
    }
    const listeners = listenerMap.get(eventType);
    if (listeners === undefined) {
      return;
    }
    for (let listenerIndex = 0; listenerIndex < listeners.length; listenerIndex += 1) {
      const existingRecord = listeners[listenerIndex];
      if (
        existingRecord !== undefined &&
        existingRecord.callback === callback &&
        existingRecord.isCapture === isCapture
      ) {
        existingRecord.isRemoved = true;
        listeners.splice(listenerIndex, 1);
        break;
      }
    }
  }
}

Object.defineProperty(EventTarget.prototype, EVENT_TARGET_LISTENER_COUNT_SYMBOL, {
  value: function getListenerCount(this: object, type: string): number {
    const listenerMap = listenerStore.get(this);
    const listeners = listenerMap ? listenerMap.get(String(type)) : undefined;
    return listeners ? listeners.length : 0;
  },
  enumerable: false,
  configurable: true,
});
