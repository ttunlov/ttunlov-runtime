/**
 * `ttunlov:async/throttle`: Event-driven `Disposable` throttler with
 * leading/trailing edge control, `AbortSignal`, and error routing.
 *
 * @module
 */
import type { ScheduledRunnerControls } from "ttunlov:async/_internal/scheduled-runner";
import type { Disposable } from "ttunlov:shared/types";
import { createScheduledRunner } from "ttunlov:async/_internal/scheduled-runner";
import { validateNonNegativeMilliseconds } from "ttunlov:async/_internal/validation";

/**
 * Configuration options for `createThrottler()`.
 *
 * @example
 * ```ts
 * import type { ThrottlerOptions } from "ttunlov:async/throttle";
 *
 * const options: ThrottlerOptions = {
 *   leading: true,
 *   trailing: false,
 * };
 * ```
 */
export interface ThrottlerOptions {
  /**
   * Invokes immediately on the leading edge of each window.
   *
   * @default `true`
   */
  readonly leading?: boolean | undefined;
  /**
   * Invokes once at the end of the window if calls arrived while throttled.
   *
   * @default `true`
   */
  readonly trailing?: boolean | undefined;
  /** Optional `AbortSignal` that cancels pending work and disposes the throttler. */
  readonly signal?: AbortSignal | undefined;
  /** Optional error hook invoked when `work` throws synchronously or rejects. */
  readonly onError?: ((error: unknown) => void) | undefined;
}

/**
 * Limits `work` to at most one invocation per `intervalMilliseconds` window.
 *
 * @example
 * ```ts
 * import { createThrottler } from "ttunlov:async/throttle";
 *
 * using throttler = createThrottler((value: number) => {
 *   console.log(value);
 * }, 100);
 * throttler.run(1);
 * throttler.run(2);
 * ```
 */
export interface Throttler<Arguments extends readonly unknown[]> extends Disposable {
  /** `true` while a trailing invocation is scheduled for the end of the window. */
  readonly isPending: boolean;
  /**
   * Invokes `work(...argumentsList)` at most once per `intervalMilliseconds`.
   *
   * @param argumentsList Arguments forwarded to `work`.
   */
  run(...argumentsList: Arguments): void;
  /** Cancels any pending trailing invocation and resets the cooldown window. */
  cancel(): void;
  /** Immediately invokes any pending trailing call with the latest arguments. */
  flush(): void;
}

/**
 * Creates a `Throttler` that invokes `work` at most once per
 * `intervalMilliseconds` window.
 *
 * @param work Callback to invoke when the throttle window permits execution.
 * @param intervalMilliseconds Minimum interval in milliseconds between invocations.
 * @param options Optional leading/trailing flags, `signal`, and `onError`.
 * @returns A new `Throttler` instance.
 * @throws `RangeError` when `intervalMilliseconds` is negative or non-finite.
 *
 * @example
 * ```ts
 * import { createThrottler } from "ttunlov:async/throttle";
 *
 * using throttler = createThrottler((percent: number) => {
 *   console.log(`Progress: ${percent}%`);
 * }, 100);
 *
 * throttler.run(10);
 * throttler.run(50);
 * throttler.run(100);
 * ```
 */
export function createThrottler<Arguments extends readonly unknown[]>(
  work: (...argumentsList: Arguments) => Promise<void> | void,
  intervalMilliseconds: number,
  options?: ThrottlerOptions,
): Throttler<Arguments> {
  validateNonNegativeMilliseconds("intervalMilliseconds", intervalMilliseconds);

  const leading = options?.leading ?? true;
  const trailing = options?.trailing ?? true;

  let timerId: ReturnType<typeof setTimeout> | undefined;
  let isCoolingDown = false;

  function startCooldownWindow(controls: Readonly<ScheduledRunnerControls<Arguments>>): void {
    isCoolingDown = true;
    timerId = setTimeout(() => {
      timerId = undefined;
      if (trailing) {
        const argumentsList = controls.takePendingArguments();
        if (argumentsList !== undefined) {
          startCooldownWindow(controls);
          controls.invokeWork(argumentsList);
          return;
        }
      }
      isCoolingDown = false;
    }, intervalMilliseconds);
  }

  return createScheduledRunner(work, options, {
    onCancel() {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      isCoolingDown = false;
    },
    onTrigger(argumentsList, controls) {
      if (!isCoolingDown) {
        if (leading) {
          startCooldownWindow(controls);
          controls.invokeWork(argumentsList);
          return;
        }
        if (trailing) {
          controls.setPendingArguments(argumentsList);
          startCooldownWindow(controls);
        }
        return;
      }
      if (trailing) {
        controls.setPendingArguments(argumentsList);
      }
    },
  });
}
