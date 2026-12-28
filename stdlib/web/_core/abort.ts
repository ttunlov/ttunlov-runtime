/**
 * AbortSignal and AbortController implementations built on EventTarget and DOMException.
 *
 * @module
 * @internal
 */
/* oxlint-disable max-classes-per-file */
import { attachCompositeAbortListeners } from "ttunlov:web/_internal";

import type { Event } from "./events";
import { DOMException } from "./dom-exception";
import { EventTarget } from "./event-target";

const INTERNAL_SIGNAL_TOKEN: object = {};

/**
 * Web `AbortSignal` supporting `abort`, `any`, and `timeout` factories.
 */
export class AbortSignal extends EventTarget {
  abortReason: unknown;
  isAborted: boolean;
  onabort: ((this: AbortSignal, event: Event) => unknown) | null;

  constructor(token?: unknown) {
    if (token !== INTERNAL_SIGNAL_TOKEN && new.target === AbortSignal) {
      throw new TypeError("Illegal constructor");
    }
    super();
    this.isAborted = false;
    this.abortReason = undefined;
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    this.onabort = null;
  }

  static abort(reason?: unknown): AbortSignal {
    const signal = new AbortSignal(INTERNAL_SIGNAL_TOKEN);
    signal.isAborted = true;
    signal.abortReason =
      reason === undefined ? new DOMException("The operation was aborted", "AbortError") : reason;
    return signal;
  }

  get aborted(): boolean {
    return this.isAborted;
  }

  static any(signals: Iterable<AbortSignal>): AbortSignal {
    const compositeSignal = new AbortSignal(INTERNAL_SIGNAL_TOKEN);
    const inputSignals = Array.from(signals);
    for (let signalIndex = 0; signalIndex < inputSignals.length; signalIndex += 1) {
      const candidateSignal = inputSignals[signalIndex];
      if (!(candidateSignal instanceof AbortSignal)) {
        throw new TypeError("AbortSignal.any expects AbortSignal instances");
      }
      if (candidateSignal.aborted) {
        compositeSignal.isAborted = true;
        compositeSignal.abortReason = candidateSignal.reason;
        return compositeSignal;
      }
    }
    attachCompositeAbortListeners(inputSignals, (reason: unknown): void => {
      __ttunlov_trigger_abort(compositeSignal as unknown as __TtunlovAbortSignalInternal, reason);
    });
    return compositeSignal;
  }

  get reason(): unknown {
    return this.abortReason;
  }

  throwIfAborted(): void {
    if (this.isAborted) {
      throw this.abortReason;
    }
  }

  static timeout(milliseconds: number): AbortSignal {
    const delayMilliseconds = Number(milliseconds);
    if (!Number.isFinite(delayMilliseconds) || delayMilliseconds < 0) {
      throw new TypeError("AbortSignal.timeout expects a non-negative delay");
    }
    const signal = new AbortSignal(INTERNAL_SIGNAL_TOKEN);
    const globalObject = globalThis as unknown as {
      setTimeout?: (callback: () => void, delay?: number) => number;
    };
    if (typeof globalObject.setTimeout === "function") {
      globalObject.setTimeout(function (): void {
        __ttunlov_trigger_abort(
          signal as unknown as __TtunlovAbortSignalInternal,
          new DOMException("The operation timed out", "TimeoutError"),
        );
      }, delayMilliseconds);
    }
    return signal;
  }
}

/**
 * Web `AbortController` owning a single abortable `AbortSignal`.
 */
export class AbortController {
  readonly signal: AbortSignal;

  constructor() {
    this.signal = new AbortSignal(INTERNAL_SIGNAL_TOKEN);
  }

  abort(reason?: unknown): void {
    __ttunlov_trigger_abort(this.signal as unknown as __TtunlovAbortSignalInternal, reason);
  }
}
