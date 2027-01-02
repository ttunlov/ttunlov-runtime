/**
 * AbortSignal and AbortController implementations built on EventTarget and DOMException.
 *
 * @module ttunlov:web/_core/abort
 * @internal
 */
import { attachCompositeAbortListeners } from "ttunlov:web/_internal/runtime";

import type { Event } from "./events.ts";
import { DOMException } from "./dom-exception.ts";
import { EventTarget } from "./event-target.ts";

const INTERNAL_SIGNAL_TOKEN: object = {};

/**
 * Web `AbortSignal` supporting `abort`, `any`, and `timeout` factories.
 */
export class AbortSignal extends EventTarget {
  abortReason: unknown;
  isAborted: boolean;
  onabort: ((this: AbortSignal, event: Event) => unknown) | null = null;

  constructor(token?: unknown) {
    if (token !== INTERNAL_SIGNAL_TOKEN && new.target === AbortSignal) {
      throw new TypeError("Illegal constructor");
    }
    super();
    this.isAborted = false;
    this.abortReason = undefined;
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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL AbortSignal.any accepts any Iterable<AbortSignal>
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
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges AbortSignal to internal host abort hook
      $ttunlov_trigger_abort(compositeSignal as unknown as __TtunlovAbortSignalInternal, reason);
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
    const delayMilliseconds = milliseconds;
    if (!Number.isFinite(delayMilliseconds) || delayMilliseconds < 0) {
      throw new TypeError("AbortSignal.timeout expects a non-negative delay");
    }
    const signal = new AbortSignal(INTERNAL_SIGNAL_TOKEN);
    if (typeof globalThis.setTimeout === "function") {
      globalThis.setTimeout(function (): void {
        $ttunlov_trigger_abort(
          // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges AbortSignal to internal host abort hook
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
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges AbortSignal to internal host abort hook
    $ttunlov_trigger_abort(this.signal as unknown as __TtunlovAbortSignalInternal, reason);
  }
}
