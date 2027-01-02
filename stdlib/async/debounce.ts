/**
 * `ttunlov:async/debounce`: Event-driven `Disposable` debouncer with leading/trailing
 * edge control, optional maximum-wait ceiling, `AbortSignal`, and error routing.
 *
 * @module
 */
import type { ScheduledRunnerControls } from "ttunlov:async/_internal/scheduled-runner";
import type { Disposable } from "ttunlov:shared/types";
import { createScheduledRunner } from "ttunlov:async/_internal/scheduled-runner";
import { validateNonNegativeMilliseconds } from "ttunlov:async/_internal/validation";

/**
 * Configuration options for `createDebouncer()`.
 *
 * @example
 * ```ts
 * import type { DebouncerOptions } from "ttunlov:async/debounce";
 *
 * const options: DebouncerOptions = {
 *   leading: true,
 *   trailing: true,
 *   maximumWaitMilliseconds: 1_000,
 * };
 * ```
 */
export interface DebouncerOptions {
  /**
   * Invokes immediately on the leading edge of a burst.
   *
   * @default `false`
   */
  readonly leading?: boolean | undefined;
  /**
   * Invokes on the trailing edge after the quiet period elapses.
   *
   * @default `true`
   */
  readonly trailing?: boolean | undefined;
  /** Maximum milliseconds a continuous burst may be delayed before forcing an invocation. */
  readonly maximumWaitMilliseconds?: number | undefined;
  /** Optional `AbortSignal` that cancels pending work and disposes the debouncer. */
  readonly signal?: AbortSignal | undefined;
  /** Optional error hook invoked when `work` throws synchronously or rejects. */
  readonly onError?: ((error: unknown) => void) | undefined;
}

/**
 * Coordinates bursts of calls so `work` executes only after `delayMilliseconds`
 * of inactivity (or when `maximumWaitMilliseconds` elapses).
 *
 * @example
 * ```ts
 * import { createDebouncer } from "ttunlov:async/debounce";
 *
 * using debouncer = createDebouncer((query: string) => {
 *   console.log(query);
 * }, 150);
 * debouncer.run("draft");
 * debouncer.flush();
 * ```
 */
export interface Debouncer<Arguments extends readonly unknown[]> extends Disposable {
  /** `true` while a trailing invocation is scheduled. */
  readonly isPending: boolean;
  /**
   * Schedules `work(...argumentsList)` after `delayMilliseconds` of inactivity.
   *
   * @param argumentsList Arguments forwarded to `work`.
   */
  run(...argumentsList: Arguments): void;
  /** Cancels any pending scheduled invocation without disposing the debouncer. */
  cancel(): void;
  /** Immediately invokes any pending scheduled call with the latest arguments. */
  flush(): void;
}

/**
 * Creates a `Debouncer` that delays invoking `work` until `delayMilliseconds`
 * have elapsed since the last `run()` call.
 *
 * @param work Callback to invoke when the debounce window fires.
 * @param delayMilliseconds Quiet period in milliseconds before invoking `work`.
 * @param options Optional leading/trailing flags, max wait, `signal`, and `onError`.
 * @returns A new `Debouncer` instance.
 * @throws `RangeError` when `delayMilliseconds` or `maximumWaitMilliseconds` is negative or non-finite.
 *
 * @example
 * ```ts
 * import { createDebouncer } from "ttunlov:async/debounce";
 *
 * using debouncer = createDebouncer((query: string) => {
 *   console.log(`Searching: ${query}`);
 * }, 200);
 *
 * debouncer.run("t");
 * debouncer.run("ttunlov");
 * ```
 */
export function createDebouncer<Arguments extends readonly unknown[]>(
  work: (...argumentsList: Arguments) => Promise<void> | void,
  delayMilliseconds: number,
  options?: DebouncerOptions,
): Debouncer<Arguments> {
  validateNonNegativeMilliseconds("delayMilliseconds", delayMilliseconds);
  validateNonNegativeMilliseconds("maximumWaitMilliseconds", options?.maximumWaitMilliseconds);

  const leading = options?.leading ?? false;
  const trailing = options?.trailing ?? true;
  const maximumWaitMilliseconds = options?.maximumWaitMilliseconds;

  let timerId: ReturnType<typeof setTimeout> | undefined;
  let maximumWaitTimerId: ReturnType<typeof setTimeout> | undefined;
  let isWindowActive = false;

  function clearTimers(): void {
    if (timerId !== undefined) {
      clearTimeout(timerId);
      timerId = undefined;
    }
    if (maximumWaitTimerId !== undefined) {
      clearTimeout(maximumWaitTimerId);
      maximumWaitTimerId = undefined;
    }
  }

  function scheduleQuietTimer(controls: Readonly<ScheduledRunnerControls<Arguments>>): void {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
    timerId = setTimeout(() => {
      clearTimers();
      isWindowActive = false;
      if (!trailing) {
        return;
      }
      const argumentsList = controls.takePendingArguments();
      if (argumentsList !== undefined) {
        controls.invokeWork(argumentsList);
      }
    }, delayMilliseconds);
  }

  function scheduleMaximumWaitTimer(controls: Readonly<ScheduledRunnerControls<Arguments>>): void {
    if (maximumWaitMilliseconds === undefined || maximumWaitTimerId !== undefined || !trailing) {
      return;
    }
    maximumWaitTimerId = setTimeout(() => {
      maximumWaitTimerId = undefined;
      const argumentsList = controls.takePendingArguments();
      if (argumentsList === undefined) {
        return;
      }
      scheduleQuietTimer(controls);
      controls.invokeWork(argumentsList);
    }, maximumWaitMilliseconds);
  }

  return createScheduledRunner(work, options, {
    onCancel() {
      clearTimers();
      isWindowActive = false;
    },
    onTrigger(argumentsList, controls) {
      if (!leading && !trailing) {
        return;
      }
      if (leading && !isWindowActive) {
        isWindowActive = true;
        scheduleQuietTimer(controls);
        controls.invokeWork(argumentsList);
        return;
      }
      isWindowActive = true;
      if (trailing) {
        controls.setPendingArguments(argumentsList);
      }
      scheduleQuietTimer(controls);
      scheduleMaximumWaitTimer(controls);
    },
  });
}
