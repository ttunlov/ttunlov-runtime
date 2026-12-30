/**
 * `ttunlov:async/abort`: Structured, `Disposable` abort scoping, promise racing,
 * and normalized abort-error inspection built on ambient `AbortSignal`.
 *
 * @module
 */
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { Disposable } from "ttunlov:shared/types";
import { createNamedDOMError, validateNonNegativeMilliseconds } from "ttunlov:async/_internal";
import { createListenerRegistry } from "ttunlov:shared/listeners";

const DISPOSED_SUBSCRIPTION: Disposable = {
  disposed: true,
  [Symbol.dispose]() {
    // Already disposed.
  },
};

/**
 * Shared cancellation option accepted by abort-aware `ttunlov:async/*` operations.
 *
 * @example
 * ```ts
 * import type { AbortOptions } from "ttunlov:async/abort";
 *
 * const controller = new AbortController();
 * const options: AbortOptions = { signal: controller.signal };
 * console.log(options.signal?.aborted);
 * ```
 */
export interface AbortOptions {
  /** Optional `AbortSignal` cancelling this operation. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Configuration for `createAbortScope()` and `AbortScope.fork()`.
 *
 * @example
 * ```ts
 * import type { AbortScopeOptions } from "ttunlov:async/abort";
 *
 * const options: AbortScopeOptions = { timeoutMilliseconds: 5_000 };
 * console.log(options.timeoutMilliseconds);
 * ```
 */
export interface AbortScopeOptions {
  /** Optional parent `AbortSignal` or array of signals whose abort propagates to the scope. */
  readonly signal?: AbortSignal | readonly (AbortSignal | undefined)[] | undefined;
  /** Optional deadline in milliseconds that aborts the scope with a `"TimeoutError"` `DOMException`. */
  readonly timeoutMilliseconds?: number | undefined;
}

/**
 * Lifecycle hooks for `AbortScope.race()`.
 *
 * @example
 * ```ts
 * import type { RaceWithAbortOptions } from "ttunlov:async/abort";
 *
 * const hooks: RaceWithAbortOptions<string> = {
 *   onAbort(reason) {
 *     console.log(`Aborted: ${String(reason)}`);
 *   },
 *   onLateResolve(value) {
 *     console.log(`Late result: ${value}`);
 *   },
 * };
 * ```
 */
export interface RaceWithAbortOptions<ValueType> {
  /** Invoked if the scope aborts before the raced promise settles. */
  onAbort?(reason: unknown): void;
  /** Invoked if the raced promise fulfills after an abort rejection. */
  onLateResolve?(value: ValueType): void;
}

/**
 * Owns a structured, `Disposable` cancellation scope that links parent signals,
 * optional timeouts, one-shot abort listeners, and abort-aware promise racing.
 *
 * Disposing an `AbortScope` detaches parent listeners, clears any pending
 * timeout timer, and clears registered `onAbort` listeners without aborting
 * the scope. Call `abort()` explicitly to trigger cancellation.
 *
 * @example
 * ```ts
 * import { createAbortScope } from "ttunlov:async/abort";
 *
 * using scope = createAbortScope({ timeoutMilliseconds: 1_000 });
 * using subscription = scope.onAbort((reason) => {
 *   console.log(`Scope aborted: ${String(reason)}`);
 * });
 * const value = await scope.race(Promise.resolve("ok"));
 * console.log(value);
 * ```
 */
export interface AbortScope extends Disposable {
  /** Lazily created child `AbortSignal` reflecting this scope's abort state. */
  readonly signal: AbortSignal;
  /** `true` once this scope has been aborted by a parent signal, timeout, or `abort()`. */
  readonly aborted: boolean;
  /** The abort reason once `aborted` is `true`, or `undefined` while active. */
  readonly reason: unknown;
  /**
   * Aborts this scope with `reason`, defaulting to an `AbortError` `DOMException`.
   *
   * @param reason Optional abort reason.
   */
  abort(reason?: unknown): void;
  /**
   * Throws this scope's abort reason immediately when `aborted` is `true`.
   *
   * @throws `DOMException` The scope's abort reason when `aborted` is `true`.
   */
  throwIfAborted(): void;
  /**
   * Registers a one-shot listener invoked with the abort reason when this scope aborts.
   *
   * @param listener Callback invoked with the abort reason.
   * @returns A `Disposable` subscription handle that removes the listener.
   */
  onAbort(listener: (reason: unknown) => void): Disposable;
  /**
   * Races `promise` against cancellation, detaching abort listeners once settled.
   *
   * @param promise Promise to race against scope cancellation.
   * @param options Optional abort and late-resolution hooks.
   * @returns Promise resolving with `promise` or rejecting with the abort reason.
   */
  race<ValueType>(
    promise: Promise<ValueType>,
    options?: RaceWithAbortOptions<ValueType> | undefined,
  ): Promise<ValueType>;
  /**
   * Creates a child `AbortScope` linked to this scope plus any extra signals or timeout.
   *
   * @param options Optional extra parent signals and timeout deadline.
   * @returns A new child `AbortScope`.
   */
  fork(options?: AbortScopeOptions | undefined): AbortScope;
}

function normalizeParentSignals(
  signalOption: AbortSignal | readonly (AbortSignal | undefined)[] | undefined,
): AbortSignal[] {
  if (signalOption === undefined) {
    return [];
  }
  if (Array.isArray(signalOption)) {
    return signalOption.filter((candidate): candidate is AbortSignal => candidate !== undefined);
  }
  return [signalOption as AbortSignal];
}

/**
 * Returns `true` when `error` represents an `AbortError` (`DOMException` or
 * `Error`-like object whose `name` is `"AbortError"`).
 *
 * Timeout rejections have `name === "TimeoutError"` and return `false` so
 * callers can distinguish explicit cancellation from deadlines.
 *
 * @param error Caught value to inspect.
 * @returns `true` if `error` has `name === "AbortError"`.
 *
 * @example
 * ```ts
 * import { createAbortScope, isAbortError } from "ttunlov:async/abort";
 *
 * using scope = createAbortScope();
 * scope.abort();
 * try {
 *   scope.throwIfAborted();
 * } catch (error) {
 *   console.log(`Was aborted: ${isAbortError(error)}`);
 * }
 * ```
 */
export function isAbortError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  return (error as { readonly name?: unknown }).name === "AbortError";
}

/**
 * Returns `signal.reason` when defined, or constructs a standard `AbortError`
 * `DOMException` (falling back to an `Error` with `name = "AbortError"` when
 * `DOMException` is unavailable).
 *
 * @param signal Optional `AbortSignal` whose abort reason should be read.
 * @returns The signal's abort reason or a default `AbortError`.
 *
 * @example
 * ```ts
 * import { getAbortReason } from "ttunlov:async/abort";
 *
 * const controller = new AbortController();
 * controller.abort(new Error("user cancelled"));
 * console.log(getAbortReason(controller.signal));
 * ```
 */
export function getAbortReason(signal?: AbortSignal | undefined): unknown {
  if (signal !== undefined && signal.reason !== undefined) {
    return signal.reason;
  }
  return createNamedDOMError("The operation was aborted", "AbortError");
}

interface AbortScopeState {
  readonly listeners: ListenerRegistry<(reason: unknown) => void>;
  readonly cleanups: (() => void)[];
  isAborted: boolean;
  isDisposed: boolean;
  abortReason: unknown;
  controller: AbortController | undefined;
}

function detachExternalHandles(state: AbortScopeState): void {
  for (const cleanup of state.cleanups) {
    cleanup();
  }
  state.cleanups.length = 0;
}

function triggerScopeAbort(state: AbortScopeState, reason?: unknown): void {
  if (state.isAborted || state.isDisposed) {
    return;
  }
  state.isAborted = true;
  state.abortReason =
    reason === undefined ? createNamedDOMError("The operation was aborted", "AbortError") : reason;
  detachExternalHandles(state);
  if (state.controller !== undefined && !state.controller.signal.aborted) {
    state.controller.abort(state.abortReason);
  }
  state.listeners.notify(state.abortReason);
  state.listeners.clear();
}

function getOrCreateScopeSignal(state: AbortScopeState): AbortSignal {
  if (state.controller === undefined) {
    state.controller = new AbortController();
    if (state.isAborted) {
      state.controller.abort(state.abortReason);
    }
  }
  return state.controller.signal;
}

function registerScopeAbortListener(
  state: AbortScopeState,
  listener: (reason: unknown) => void,
): Disposable {
  if (state.isAborted) {
    listener(state.abortReason);
    return DISPOSED_SUBSCRIPTION;
  }
  if (state.isDisposed) {
    return DISPOSED_SUBSCRIPTION;
  }
  return state.listeners.add(listener);
}

function ignoreLateRejection(): void {
  // Suppress unhandled rejection on ignored promise after pre-abort.
}

function racePromiseWithScope<ValueType>(
  state: AbortScopeState,
  promise: Promise<ValueType>,
  raceOptions: RaceWithAbortOptions<ValueType> | undefined,
): Promise<ValueType> {
  if (state.isAborted) {
    raceOptions?.onAbort?.(state.abortReason);
    const onLateResolve = raceOptions?.onLateResolve;
    if (onLateResolve !== undefined) {
      const handleLateResolve = (lateValue: ValueType): void => {
        onLateResolve(lateValue);
      };
      void promise.then(handleLateResolve, ignoreLateRejection);
    }
    return Promise.reject(state.abortReason);
  }

  if (state.isDisposed) {
    return promise;
  }

  return new Promise<ValueType>((resolve, reject) => {
    let isSettled = false;

    const subscription = registerScopeAbortListener(state, (reason) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      raceOptions?.onAbort?.(reason);
      reject(reason);
    });

    const handleFulfill = (value: ValueType): void => {
      if (isSettled) {
        raceOptions?.onLateResolve?.(value);
        return;
      }
      isSettled = true;
      subscription[Symbol.dispose]();
      resolve(value);
    };

    const handleReject = (error: unknown): void => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      subscription[Symbol.dispose]();
      reject(error);
    };

    void promise.then(handleFulfill, handleReject);
  });
}

function attachScopeLinks(
  state: AbortScopeState,
  parentSignals: readonly AbortSignal[],
  timeoutMilliseconds: number | undefined,
): void {
  for (const parentSignal of parentSignals) {
    if (parentSignal.aborted) {
      state.isAborted = true;
      state.abortReason = getAbortReason(parentSignal);
      return;
    }
  }

  for (const parentSignal of parentSignals) {
    const handleParentAbort = (): void => {
      triggerScopeAbort(state, getAbortReason(parentSignal));
    };
    parentSignal.addEventListener("abort", handleParentAbort, { once: true });
    state.cleanups.push(() => {
      parentSignal.removeEventListener("abort", handleParentAbort);
    });
  }

  if (timeoutMilliseconds !== undefined) {
    const timerId = setTimeout(() => {
      triggerScopeAbort(state, createNamedDOMError("The operation timed out", "TimeoutError"));
    }, timeoutMilliseconds);
    state.cleanups.push(() => {
      clearTimeout(timerId);
    });
  }
}

function buildAbortScope(
  options: AbortScopeOptions | undefined,
  parentState: AbortScopeState | undefined,
): AbortScope {
  const timeoutMilliseconds = options?.timeoutMilliseconds;
  validateNonNegativeMilliseconds("timeoutMilliseconds", timeoutMilliseconds);

  const state: AbortScopeState = {
    listeners: createListenerRegistry<(reason: unknown) => void>(),
    cleanups: [],
    isAborted: false,
    isDisposed: false,
    abortReason: undefined,
    controller: undefined,
  };

  if (parentState !== undefined && parentState.isAborted) {
    state.isAborted = true;
    state.abortReason = parentState.abortReason;
  } else {
    attachScopeLinks(state, normalizeParentSignals(options?.signal), timeoutMilliseconds);
    if (parentState !== undefined && !state.isAborted) {
      const parentSubscription = registerScopeAbortListener(parentState, (reason) => {
        triggerScopeAbort(state, reason);
      });
      if (!parentSubscription.disposed) {
        state.cleanups.push(() => {
          parentSubscription[Symbol.dispose]();
        });
      }
    }
  }

  return {
    get signal(): AbortSignal {
      return getOrCreateScopeSignal(state);
    },
    get aborted(): boolean {
      return state.isAborted;
    },
    get reason(): unknown {
      return state.abortReason;
    },
    get disposed(): boolean {
      return state.isDisposed;
    },
    abort(reason?: unknown): void {
      triggerScopeAbort(state, reason);
    },
    throwIfAborted(): void {
      if (state.isAborted) {
        throw state.abortReason;
      }
    },
    onAbort(listener: (reason: unknown) => void): Disposable {
      return registerScopeAbortListener(state, listener);
    },
    race<ValueType>(
      promise: Promise<ValueType>,
      raceOptions?: RaceWithAbortOptions<ValueType> | undefined,
    ): Promise<ValueType> {
      return racePromiseWithScope(state, promise, raceOptions);
    },
    fork(forkOptions?: AbortScopeOptions | undefined): AbortScope {
      return buildAbortScope(forkOptions, state);
    },
    [Symbol.dispose](): void {
      if (state.isDisposed) {
        return;
      }
      state.isDisposed = true;
      detachExternalHandles(state);
      state.listeners.clear();
    },
  };
}

/**
 * Creates a `Disposable` `AbortScope` that links optional parent signals and an
 * optional deadline timer, and cleans up all listeners and timers on disposal.
 *
 * @param options Optional parent signal(s) and timeout deadline.
 * @returns A new `AbortScope` instance.
 * @throws `RangeError` when `timeoutMilliseconds` is negative or non-finite.
 *
 * @example
 * ```ts
 * import { createAbortScope } from "ttunlov:async/abort";
 *
 * const parentController = new AbortController();
 * using scope = createAbortScope({
 *   signal: parentController.signal,
 *   timeoutMilliseconds: 5_000,
 * });
 *
 * const result = await scope.race(Promise.resolve("ready"));
 * console.log(result);
 * ```
 */
export function createAbortScope(options?: AbortScopeOptions | undefined): AbortScope {
  return buildAbortScope(options, undefined);
}
