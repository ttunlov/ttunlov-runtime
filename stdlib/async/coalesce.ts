/**
 * `ttunlov:async/coalesce`: Trailing-rerun coalescing async runner that ensures
 * at most one execution runs at a time while collapsing overlapping triggers
 * into a single follow-up execution.
 */

/**
 * Configuration options for `createCoalescingRunner()`.
 *
 * @example
 * ```ts
 * import type { CoalescingRunnerOptions } from "ttunlov:async/coalesce";
 * import { createCoalescingRunner } from "ttunlov:async/coalesce";
 *
 * const controller = new AbortController();
 * const options: CoalescingRunnerOptions = {
 *   signal: controller.signal,
 *   onError(error: unknown) {
 *     console.error(error);
 *   },
 * };
 * const runner = createCoalescingRunner(async () => {}, options);
 * await runner.run();
 * ```
 */
export interface CoalescingRunnerOptions {
  /**
   * Optional error hook invoked when a run rejects. When provided, errors are
   * routed to `onError` instead of rejecting caller promises.
   */
  readonly onError?: ((error: unknown) => void) | undefined;
  /**
   * Optional runner-wide cancellation signal. When aborted, active work is
   * signalled and any queued trailing re-run is suppressed.
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Per-call options for `CoalescingRunner.run()`.
 *
 * @example
 * ```ts
 * import type { CoalescingRunnerRunOptions } from "ttunlov:async/coalesce";
 * import { createCoalescingRunner } from "ttunlov:async/coalesce";
 *
 * const runner = createCoalescingRunner(async () => {});
 * const options: CoalescingRunnerRunOptions = {
 *   signal: AbortSignal.timeout(5000),
 * };
 * await runner.run(options);
 * ```
 */
export interface CoalescingRunnerRunOptions {
  /**
   * Optional per-call cancellation signal. Rejects this caller's promise if
   * aborted before its covered execution completes.
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Coordinates overlapping asynchronous triggers so at most one `work`
 * invocation runs at a time, and any triggers arriving while busy coalesce
 * into a single trailing re-run.
 *
 * @example
 * ```ts
 * import type { CoalescingRunner } from "ttunlov:async/coalesce";
 * import { createCoalescingRunner } from "ttunlov:async/coalesce";
 *
 * let executions = 0;
 * const runner: CoalescingRunner = createCoalescingRunner(async () => {
 *   executions += 1;
 * });
 * await Promise.all([runner.run(), runner.run(), runner.run()]);
 * console.log(executions); // 2 (initial run + 1 coalesced trailing run)
 * ```
 */
export interface CoalescingRunner {
  /** `true` when a trailing re-run is queued to execute after the active run finishes. */
  readonly hasQueuedRun: boolean;
  /** `true` while `work` is actively executing. */
  readonly isRunning: boolean;
  /**
   * Starts `work` immediately if idle, or coalesces into a single trailing
   * re-run if busy. Resolves once the execution covering this call completes.
   *
   * @param options Optional per-caller abort signal.
   * @returns Promise settling when the covered execution completes.
   */
  run(options?: CoalescingRunnerRunOptions | undefined): Promise<void>;
}

interface PendingWaiter {
  reject(reason: unknown): void;
  resolve(): void;
}

function settleWaiters(waiters: readonly PendingWaiter[], error: unknown, failed: boolean): void {
  for (let index = 0; index < waiters.length; index += 1) {
    const waiter = waiters[index];
    if (waiter === undefined) {
      continue;
    }
    if (failed) {
      waiter.reject(error);
    } else {
      waiter.resolve();
    }
  }
}

/**
 * Creates a `CoalescingRunner` that executes `work` at most once concurrently
 * and collapses any triggers arriving mid-flight into a single trailing re-run.
 *
 * @param work Asynchronous task to execute.
 * @param options Optional error handler and runner-wide cancellation signal.
 * @returns A new `CoalescingRunner` instance.
 *
 * @example
 * ```ts
 * import { createCoalescingRunner } from "ttunlov:async/coalesce";
 *
 * let buildCount = 0;
 * const rebuilder = createCoalescingRunner(async (signal) => {
 *   signal.throwIfAborted();
 *   buildCount += 1;
 * });
 *
 * await rebuilder.run();
 * console.log(buildCount); // 1
 * ```
 */
export function createCoalescingRunner(
  work: (signal: AbortSignal) => Promise<void>,
  options?: CoalescingRunnerOptions | undefined,
): CoalescingRunner {
  const runnerSignal = options?.signal;
  const onError = options?.onError;

  let isRunning = false;
  let hasQueuedRun = false;
  let activeWaiters: PendingWaiter[] = [];
  let queuedWaiters: PendingWaiter[] = [];

  async function drainNextBatch(): Promise<void> {
    if (activeWaiters.length === 0) {
      return;
    }

    const currentBatch = activeWaiters;
    activeWaiters = [];

    if (runnerSignal !== undefined && runnerSignal.aborted) {
      settleWaiters(currentBatch, $ttunlov_read_abort_reason(runnerSignal), true);
      return;
    }

    const runController = new AbortController();
    const forwardAbort = (): void => {
      if (runnerSignal !== undefined && !runController.signal.aborted) {
        runController.abort($ttunlov_read_abort_reason(runnerSignal));
      }
    };
    if (runnerSignal !== undefined) {
      runnerSignal.addEventListener("abort", forwardAbort, { once: true });
    }

    let batchError: unknown;
    let batchFailed = false;
    try {
      await work(runController.signal);
    } catch (error: unknown) {
      if (onError === undefined) {
        batchError = error;
        batchFailed = true;
      } else {
        onError(error);
      }
    } finally {
      if (runnerSignal !== undefined) {
        runnerSignal.removeEventListener("abort", forwardAbort);
      }
    }

    if (hasQueuedRun) {
      hasQueuedRun = false;
      activeWaiters = queuedWaiters;
      queuedWaiters = [];
      settleWaiters(currentBatch, batchError, batchFailed);
      await drainNextBatch();
      return;
    }

    isRunning = false;
    settleWaiters(currentBatch, batchError, batchFailed);
  }

  async function drainLoop(): Promise<void> {
    isRunning = true;
    try {
      await drainNextBatch();
    } finally {
      isRunning = false;
      hasQueuedRun = false;
      if (queuedWaiters.length > 0 && runnerSignal !== undefined && runnerSignal.aborted) {
        const remaining = queuedWaiters;
        queuedWaiters = [];
        settleWaiters(remaining, $ttunlov_read_abort_reason(runnerSignal), true);
      }
    }
  }

  return {
    get isRunning(): boolean {
      return isRunning;
    },
    get hasQueuedRun(): boolean {
      return hasQueuedRun;
    },
    run(runOptions?: CoalescingRunnerRunOptions | undefined): Promise<void> {
      const callerSignal = runOptions?.signal;
      if (callerSignal !== undefined && callerSignal.aborted) {
        return Promise.reject($ttunlov_read_abort_reason(callerSignal));
      }
      if (runnerSignal !== undefined && runnerSignal.aborted) {
        return Promise.reject($ttunlov_read_abort_reason(runnerSignal));
      }

      const completionPromise = new Promise<void>((resolve, reject): void => {
        const waiter: PendingWaiter = { resolve, reject };
        if (isRunning) {
          hasQueuedRun = true;
          queuedWaiters.push(waiter);
        } else {
          activeWaiters.push(waiter);
          void drainLoop();
        }
      });

      return $ttunlov_race_with_abort(completionPromise, callerSignal);
    },
  };
}
