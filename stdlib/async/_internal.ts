/**
 * `ttunlov:async/_internal`: Shared validation, array removal, error construction,
 * and scheduled-runner helpers for `ttunlov:async/*` modules.
 *
 * @module
 * @internal
 */
import { createAbortScope } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";

/**
 * Controls provided to a scheduled runner policy for storing pending arguments
 * and invoking work with error routing.
 */
export interface ScheduledRunnerControls<Arguments extends readonly unknown[]> {
  /** Stores the latest arguments for a future trailing invocation. */
  readonly setPendingArguments: (argumentsList: Arguments) => void;
  /** Returns and clears stored pending arguments, if any. */
  readonly takePendingArguments: () => Arguments | undefined;
  /** Invokes the runner callback, forwarding errors to `onError` when configured. */
  readonly invokeWork: (argumentsList: Arguments) => void;
}

/**
 * Shared cancellation and error-routing options for scheduled runners.
 */
export interface ScheduledRunnerOptions {
  /** Optional `AbortSignal` that cancels pending work and disposes the runner. */
  readonly signal?: AbortSignal | undefined;
  /** Optional error hook invoked when work throws synchronously or rejects. */
  readonly onError?: ((error: unknown) => void) | undefined;
}

/**
 * Timer-window scheduling policy supplied by debouncers and throttlers.
 */
export interface ScheduledRunnerPolicy<Arguments extends readonly unknown[]> {
  /** Handles a new `run()` call while the runner is active. */
  readonly onTrigger: (
    argumentsList: Arguments,
    controls: ScheduledRunnerControls<Arguments>,
  ) => void;
  /** Clears policy-owned timers and window state during cancel or dispose. */
  readonly onCancel: () => void;
}

/**
 * Handle returned by `createScheduledRunner()` implementing `Disposable`
 * pending-work coordination.
 */
export interface ScheduledRunner<Arguments extends readonly unknown[]> extends Disposable {
  /** `true` while a trailing invocation is queued. */
  readonly isPending: boolean;
  /** Triggers the scheduling policy with `argumentsList`. */
  run(...argumentsList: Arguments): void;
  /** Cancels pending work and clears timer state without disposing the runner. */
  cancel(): void;
  /** Immediately invokes any queued pending work with the latest arguments. */
  flush(): void;
}

/**
 * Validates that an optional duration in milliseconds is a finite non-negative number.
 *
 * @param name Parameter name included in the thrown `RangeError` message.
 * @param value Optional duration value in milliseconds.
 * @throws `RangeError` when `value` is defined and not a finite non-negative number.
 */
export function validateNonNegativeMilliseconds(name: string, value: number | undefined): void {
  if (value === undefined) {
    return;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number`);
  }
}

/**
 * Validates that `value` is a finite integer greater than or equal to `1`.
 *
 * @param name Parameter name included in the thrown `RangeError` message.
 * @param value Numeric value to validate.
 * @returns The validated positive integer.
 * @throws `RangeError` when `value` is not a positive integer.
 */
export function validatePositiveInteger(name: string, value: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
  return value;
}

/**
 * Validates an optional positive integer, defaulting to `Number.POSITIVE_INFINITY`
 * when omitted.
 *
 * @param name Parameter name included in the thrown `RangeError` message.
 * @param value Optional positive integer limit.
 * @returns The validated positive integer, or `Number.POSITIVE_INFINITY` when `value` is `undefined`.
 * @throws `RangeError` when `value` is defined and not a positive integer.
 */
export function validateOptionalPositiveInteger(name: string, value: number | undefined): number {
  if (value === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  return validatePositiveInteger(name, value);
}

/**
 * Removes the first occurrence of `target` from `items` in place.
 *
 * @param items Mutable array to modify.
 * @param target Element reference to remove.
 * @returns `true` if `target` was removed, or `false` when it was not present.
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes target from caller-owned array in place without allocation
export function removeItem<Item>(items: Item[], target: Item): boolean {
  const itemIndex = items.indexOf(target);
  if (itemIndex === -1) {
    return false;
  }
  items.splice(itemIndex, 1);
  return true;
}

/**
 * Constructs a `DOMException` with `name`, falling back to a named `Error`
 * when `DOMException` is unavailable.
 *
 * @param message Human-readable error message.
 * @param name Error name such as `"AbortError"` or `"TimeoutError"`.
 * @returns A `DOMException` or named `Error` instance.
 */
export function createNamedDOMError(message: string, name: string): Error {
  if (typeof DOMException === "function") {
    return new DOMException(message, name);
  }
  const error = new Error(message);
  error.name = name;
  return error;
}

/**
 * Creates a `Disposable` runner kernel shared by debouncers and throttlers,
 * owning abort lifecycle, disposal state, pending arguments, and error forwarding.
 *
 * @param work Callback invoked when the scheduling policy fires or flushes.
 * @param options Optional abort signal and error handler.
 * @param policy Timer-window trigger and cancel policy.
 * @returns A new `ScheduledRunner` handle.
 */
export function createScheduledRunner<Arguments extends readonly unknown[]>(
  work: (...argumentsList: Arguments) => Promise<void> | void,
  options: ScheduledRunnerOptions | undefined,
  policy: ScheduledRunnerPolicy<Arguments>,
): ScheduledRunner<Arguments> {
  const abortScope = createAbortScope({ signal: options?.signal });
  const onError = options?.onError;
  let pendingArguments: Arguments | undefined;
  let isDisposed = false;

  const controls: ScheduledRunnerControls<Arguments> = {
    setPendingArguments(argumentsList: Arguments): void {
      pendingArguments = argumentsList;
    },
    takePendingArguments(): Arguments | undefined {
      const capturedArguments = pendingArguments;
      pendingArguments = undefined;
      return capturedArguments;
    },
    invokeWork(argumentsList: Arguments): void {
      try {
        const outcome = work(...argumentsList);
        if (outcome !== undefined && typeof outcome.then === "function" && onError !== undefined) {
          void outcome.catch((error: unknown) => {
            onError(error);
          });
        }
      } catch (error: unknown) {
        if (onError !== undefined) {
          onError(error);
          return;
        }
        throw error;
      }
    },
  };

  function cancel(): void {
    policy.onCancel();
    pendingArguments = undefined;
  }

  function dispose(): void {
    if (isDisposed) {
      return;
    }
    isDisposed = true;
    cancel();
    abortScope[Symbol.dispose]();
  }

  abortScope.onAbort(() => {
    dispose();
  });

  return {
    get isPending(): boolean {
      return pendingArguments !== undefined;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    run(...argumentsList: Arguments): void {
      if (isDisposed || abortScope.aborted) {
        return;
      }
      policy.onTrigger(argumentsList, controls);
    },
    cancel(): void {
      cancel();
    },
    flush(): void {
      if (isDisposed || pendingArguments === undefined) {
        return;
      }
      const capturedArguments = pendingArguments;
      cancel();
      controls.invokeWork(capturedArguments);
    },
    [Symbol.dispose](): void {
      dispose();
    },
  };
}
