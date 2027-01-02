/**
 * Installs core Web globals (`DOMException`, `Event`, `EventTarget`, event
 * subclasses, `AbortController`, `AbortSignal`, `atob`, `btoa`, `reportError`,
 * global `EventTarget` listeners, and promise rejection tracking hooks).
 *
 * @module ttunlov:web/core
 * @internal
 */
import {
  decodeBytes as decodeBase64Bytes,
  encodeBytes as encodeBase64Bytes,
} from "ttunlov:encoding/base64";
import {
  decodeBytes as decodeLatin1Bytes,
  encodeText as encodeLatin1Text,
} from "ttunlov:encoding/latin1";

import type {
  LocalAddEventListenerOptions,
  LocalEventListener,
  LocalEventListenerOptions,
} from "./_core/event-target.ts";
import { AbortController, AbortSignal } from "./_core/abort.ts";
import { DOMException } from "./_core/dom-exception.ts";
import { EventTarget } from "./_core/event-target.ts";
import {
  CloseEvent,
  CustomEvent,
  ErrorEvent,
  Event,
  MessageEvent,
  ProgressEvent,
  PromiseRejectionEvent,
  StorageEvent,
  setMonotonicMillisecondsReader,
} from "./_core/events.ts";

/** Native host bridge contract for core Web globals and rejection tracking. */
export interface WebCoreNativeBridge {
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- native hook passes Promise<unknown>
  __on_promise_rejection?: (isHandled: boolean, promise: Promise<unknown>, reason: unknown) => void;
  web_core_monotonic_us?: () => number;
  web_core_report_error?: (detail: string) => void;
}

interface WebCoreGlobal {
  AbortController: unknown;
  AbortSignal: unknown;
  CloseEvent: unknown;
  CustomEvent: unknown;
  DOMException: unknown;
  ErrorEvent: unknown;
  Event: unknown;
  EventTarget: unknown;
  MessageEvent: unknown;
  ProgressEvent: unknown;
  PromiseRejectionEvent: unknown;
  StorageEvent: unknown;
  addEventListener: (
    type: string,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- EventListener callback accepts Event
    callback: LocalEventListener | null | undefined,
    options?: LocalAddEventListenerOptions | boolean,
  ) => void;
  atob: (data: string) => string;
  btoa: (data: string) => string;
  dispatchEvent: (event: unknown) => boolean;
  removeEventListener: (
    type: string,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- EventListener callback accepts Event
    callback: LocalEventListener | null | undefined,
    options?: LocalEventListenerOptions | boolean,
  ) => void;
  reportError: (error: unknown) => void;
}

let activeWebCoreNativeBridge: WebCoreNativeBridge = {};

function btoa(data: string): string {
  let bytes: Uint8Array;
  try {
    bytes = encodeLatin1Text(data);
  } catch {
    throw new DOMException(
      "The string to be encoded contains characters outside of the Latin1 range",
      "InvalidCharacterError",
    );
  }
  return encodeBase64Bytes(bytes);
}

function atob(data: string): string {
  let decodedBytes: Uint8Array;
  try {
    decodedBytes = decodeBase64Bytes(data);
  } catch {
    throw new DOMException(
      "The string to be decoded is not correctly encoded",
      "InvalidCharacterError",
    );
  }
  return decodeLatin1Bytes(decodedBytes);
}

function reportError(error: unknown): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- reads dispatchEvent installed on globalThis
  const globalObject = globalThis as unknown as WebCoreGlobal;
  const message = error instanceof Error ? error.message || String(error) : String(error);
  const errorEvent = new ErrorEvent("error", {
    message,
    error,
    cancelable: true,
  });
  errorEvent.isTrusted = true;
  const isUnhandled = globalObject.dispatchEvent(errorEvent);
  if (isUnhandled && typeof activeWebCoreNativeBridge.web_core_report_error === "function") {
    const detail =
      error instanceof Error && typeof error.stack === "string"
        ? error.stack
        : "Uncaught " + message;
    activeWebCoreNativeBridge.web_core_report_error(detail);
  }
}

function installPromiseRejectionTracker(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- attaches __on_promise_rejection onto nativeBridge
  nativeBridge: WebCoreNativeBridge,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- calls dispatchEvent on globalObject
  globalObject: WebCoreGlobal,
): void {
  // Native Static Hermes PromiseRejectionTracker hook (`hermes_bridge.cpp`).
  const pendingUnhandledRejections = new Map<Promise<unknown>, unknown>();
  const emittedUnhandledRejections = new Map<Promise<unknown>, unknown>();

  Reflect.set(
    nativeBridge,
    "__on_promise_rejection",
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- native hook passes Promise<unknown>
    function (isHandled: boolean, promise: Promise<unknown>, reason: unknown): void {
      if (!isHandled) {
        pendingUnhandledRejections.set(promise, reason);
        void Promise.resolve().then(function (): boolean {
          if (!pendingUnhandledRejections.has(promise)) {
            return false;
          }
          const storedReason = pendingUnhandledRejections.get(promise);
          pendingUnhandledRejections.delete(promise);
          emittedUnhandledRejections.set(promise, storedReason);
          const rejectionEvent = new PromiseRejectionEvent("unhandledrejection", {
            promise,
            reason: storedReason,
            cancelable: true,
          });
          rejectionEvent.isTrusted = true;
          return globalObject.dispatchEvent(rejectionEvent);
        });
      } else if (pendingUnhandledRejections.has(promise)) {
        pendingUnhandledRejections.delete(promise);
      } else if (emittedUnhandledRejections.has(promise)) {
        const storedReason = emittedUnhandledRejections.get(promise);
        emittedUnhandledRejections.delete(promise);
        void Promise.resolve().then(function (): boolean {
          const handledEvent = new PromiseRejectionEvent("rejectionhandled", {
            promise,
            reason: storedReason,
          });
          handledEvent.isTrusted = true;
          return globalObject.dispatchEvent(handledEvent);
        });
      }
    },
  );
}

/**
 * Installs core Web globals (`DOMException`, `Event`, `EventTarget`, `AbortController`,
 * `AbortSignal`, `atob`, `btoa`, `reportError`, and promise rejection hooks) onto `globalThis`.
 *
 * @param __native Native host bridge providing monotonic timing and error reporting hooks
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- installs rejection tracker hook onto native bridge
export function installWebCore(__native: WebCoreNativeBridge): void {
  activeWebCoreNativeBridge = __native;
  setMonotonicMillisecondsReader((): number => $ttunlov_monotonic_ms(activeWebCoreNativeBridge));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs Web Core globals onto globalThis
  const globalObject = globalThis as unknown as WebCoreGlobal;

  installPromiseRejectionTracker(__native, globalObject);

  globalObject.DOMException = DOMException;
  globalObject.Event = Event;
  globalObject.EventTarget = EventTarget;
  globalObject.CustomEvent = CustomEvent;
  globalObject.ErrorEvent = ErrorEvent;
  globalObject.PromiseRejectionEvent = PromiseRejectionEvent;
  globalObject.ProgressEvent = ProgressEvent;
  globalObject.CloseEvent = CloseEvent;
  globalObject.MessageEvent = MessageEvent;
  globalObject.StorageEvent = StorageEvent;
  globalObject.AbortSignal = AbortSignal;
  globalObject.AbortController = AbortController;
  globalObject.atob = atob;
  globalObject.btoa = btoa;
  globalObject.reportError = reportError;

  // Bind EventTarget methods onto `globalThis` so both `globalThis.addEventListener(...)`
  // and bare `addEventListener(...)` operate on the global target.
  globalObject.addEventListener = EventTarget.prototype.addEventListener.bind(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- binds EventTarget methods onto globalThis
    globalThis as unknown as EventTarget,
  );
  globalObject.removeEventListener = EventTarget.prototype.removeEventListener.bind(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- binds EventTarget methods onto globalThis
    globalThis as unknown as EventTarget,
  );
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- binds dispatchEvent onto globalThis
  globalObject.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- binds EventTarget methods onto globalThis
    globalThis as unknown as EventTarget,
  ) as unknown as (event: unknown) => boolean;
}
