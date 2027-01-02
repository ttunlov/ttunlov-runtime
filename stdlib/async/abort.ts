/**
 * `ttunlov:async/abort`: Structured, `Disposable` abort scoping, promise racing,
 * and normalized abort-error inspection built on ambient `AbortSignal`.
 *
 * @module
 */
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { Disposable } from "ttunlov:shared/types";
import {
  createNamedDOMError,
  validateNonNegativeMilliseconds,
} from "ttunlov:async/_internal/validation";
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
  readonly onAbort?: (reason: unknown) => void;
  /** Invoked if the raced promise fulfills after an abort rejection. */
  readonly onLateResolve?: (value: ValueType) => void;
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
    promise: Readonly<Promise<ValueType>>,
    options?: RaceWithAbortOptions<ValueType>,
  ): Promise<ValueType>;
  /**
   * Creates a child `AbortScope` linked to this scope plus any extra signals or timeout.
   *
   * @param options Optional extra parent signals and timeout deadline.
   * @returns A new child `AbortScope`.
   */
  fork(options?: AbortScopeOptions): AbortScope;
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
  if (typeof signalOption === "object" && "aborted" in signalOption) {
    return [signalOption];
  }
  return [];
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
export function getAbortReason(signal?: AbortSignal): unknown {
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

interface AbortScopeCore {
  readonly isAborted: () => boolean;
  readonly getReason: () => unknown;
  readonly isDisposed: () => boolean;
  readonly getSignal: () => AbortSignal;
  readonly triggerAbort: (reason?: unknown) => void;
  readonly registerAbortListener: (listener: (reason: unknown) => void) => Disposable;
  readonly dispose: () => void;
}

function ignoreLateRejection(): void {
  // Suppress unhandled rejection on ignored promise after pre-abort.
}

function attachExternalScopeLinks(
  parentSignals: readonly AbortSignal[],
  timeoutDurationMilliseconds: number | undefined,
  triggerAbort: (reason?: unknown) => void,
  registerCleanup: (cleanup: () => void) => void,
): { readonly aborted: boolean; readonly reason: unknown } | undefined {
  for (const parentSignal of parentSignals) {
    if (parentSignal.aborted) {
      return { aborted: true, reason: getAbortReason(parentSignal) };
    }
  }

  for (const parentSignal of parentSignals) {
    const handleParentAbort = (): void => {
      triggerAbort(getAbortReason(parentSignal));
    };
    parentSignal.addEventListener("abort", handleParentAbort, { once: true });
    registerCleanup(() => {
      parentSignal.removeEventListener("abort", handleParentAbort);
    });
  }

  if (timeoutDurationMilliseconds !== undefined) {
    const timerId = setTimeout(() => {
      triggerAbort(createNamedDOMError("The operation timed out", "TimeoutError"));
    }, timeoutDurationMilliseconds);
    registerCleanup(() => {
      clearTimeout(timerId);
    });
  }

  return undefined;
}

function createAbortScopeCore(
  options: AbortScopeOptions | undefined,
  parentScope: Readonly<AbortScope> | undefined,
): AbortScopeCore {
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

  function detachExternalHandles(): void {
    for (const cleanup of state.cleanups) {
      cleanup();
    }
    state.cleanups.length = 0;
  }

  function triggerScopeAbort(reason?: unknown): void {
    if (state.isAborted || state.isDisposed) {
      return;
    }
    state.isAborted = true;
    state.abortReason =
      reason === undefined
        ? createNamedDOMError("The operation was aborted", "AbortError")
        : reason;
    detachExternalHandles();
    if (state.controller !== undefined && !state.controller.signal.aborted) {
      state.controller.abort(state.abortReason);
    }
    state.listeners.notify(state.abortReason);
    state.listeners.clear();
  }

  function registerScopeAbortListener(listener: (reason: unknown) => void): Disposable {
    if (state.isAborted) {
      listener(state.abortReason);
      return DISPOSED_SUBSCRIPTION;
    }
    if (state.isDisposed) {
      return DISPOSED_SUBSCRIPTION;
    }
    return state.listeners.add(listener);
  }

  if (parentScope !== undefined && parentScope.aborted) {
    state.isAborted = true;
    state.abortReason = parentScope.reason;
  } else {
    const immediateAbort = attachExternalScopeLinks(
      normalizeParentSignals(options?.signal),
      timeoutMilliseconds,
      triggerScopeAbort,
      (cleanup) => {
        state.cleanups.push(cleanup);
      },
    );
    if (immediateAbort !== undefined) {
      state.isAborted = true;
      state.abortReason = immediateAbort.reason;
    } else if (parentScope !== undefined) {
      const parentSubscription = parentScope.onAbort((reason) => {
        triggerScopeAbort(reason);
      });
      if (!parentSubscription.disposed) {
        state.cleanups.push(() => {
          parentSubscription[Symbol.dispose]();
        });
      }
    }
  }

  return {
    isAborted: () => state.isAborted,
    getReason: () => state.abortReason,
    isDisposed: () => state.isDisposed,
    getSignal(): AbortSignal {
      if (state.controller === undefined) {
        state.controller = new AbortController();
        if (state.isAborted) {
          state.controller.abort(state.abortReason);
        }
      }
      return state.controller.signal;
    },
    triggerAbort: triggerScopeAbort,
    registerAbortListener: registerScopeAbortListener,
    dispose(): void {
      if (state.isDisposed) {
        return;
      }
      state.isDisposed = true;
      detachExternalHandles();
      state.listeners.clear();
    },
  };
}

function racePromiseWithScope<ValueType>(
  core: AbortScopeCore,
  promise: Readonly<Promise<ValueType>>,
  raceOptions: RaceWithAbortOptions<ValueType> | undefined,
): Promise<ValueType> {
  if (core.isAborted()) {
    const abortReason = core.getReason();
    raceOptions?.onAbort?.(abortReason);
    const onLateResolve = raceOptions?.onLateResolve;
    if (onLateResolve !== undefined) {
      const handleLateResolve = (lateValue: ValueType): void => {
        onLateResolve(lateValue);
      };
      void promise.then(handleLateResolve, ignoreLateRejection);
    }
    return Promise.reject(
      abortReason instanceof Error
        ? abortReason
        : new Error("The operation was aborted", { cause: abortReason }),
    );
  }

  if (core.isDisposed()) {
    return promise;
  }

  return new Promise<ValueType>((resolve, reject) => {
    let isSettled = false;

    const subscription = core.registerAbortListener((reason) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      raceOptions?.onAbort?.(reason);
      reject(
        reason instanceof Error
          ? reason
          : new Error("The operation was aborted", { cause: reason }),
      );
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
      reject(
        error instanceof Error ? error : new Error("The operation was rejected", { cause: error }),
      );
    };

    void promise.then(handleFulfill, handleReject);
  });
}

function buildAbortScope(
  options: AbortScopeOptions | undefined,
  parentScope: Readonly<AbortScope> | undefined,
): AbortScope {
  const core = createAbortScopeCore(options, parentScope);

  const scope: AbortScope = {
    get signal(): AbortSignal {
      return core.getSignal();
    },
    get aborted(): boolean {
      return core.isAborted();
    },
    get reason(): unknown {
      return core.getReason();
    },
    get disposed(): boolean {
      return core.isDisposed();
    },
    abort(reason?: unknown): void {
      core.triggerAbort(reason);
    },
    throwIfAborted(): void {
      if (core.isAborted()) {
        throw core.getReason();
      }
    },
    onAbort(listener: (reason: unknown) => void): Disposable {
      return core.registerAbortListener(listener);
    },
    race<ValueType>(
      promise: Readonly<Promise<ValueType>>,
      raceOptions?: RaceWithAbortOptions<ValueType>,
    ): Promise<ValueType> {
      return racePromiseWithScope(core, promise, raceOptions);
    },
    fork(forkOptions?: AbortScopeOptions): AbortScope {
      return buildAbortScope(forkOptions, scope);
    },
    [Symbol.dispose](): void {
      core.dispose();
    },
  };

  return scope;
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
export function createAbortScope(options?: AbortScopeOptions): AbortScope {
  return buildAbortScope(options, undefined);
}
