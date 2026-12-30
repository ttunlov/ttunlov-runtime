/**
 * `ttunlov:async/coalesce`: Trailing-rerun coalescing async runner that ensures
 * at most one execution runs at a time while collapsing overlapping triggers
 * into a single follow-up execution.
 */
import type { AbortOptions } from "ttunlov:async/abort";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";

/**
 * Configuration options for `createCoalescingRunner()`.
 */
export interface CoalescingRunnerOptions {
  /** Optional error hook invoked when a run rejects instead of rejecting caller promises. */
  readonly onError?: ((error: unknown) => void) | undefined;
  /** Optional runner-wide cancellation signal suppressing queued trailing re-runs. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Per-call options for `CoalescingRunner.run()`.
 */
export type CoalescingRunnerRunOptions = AbortOptions;

/**
 * Coordinates overlapping asynchronous triggers so at most one `work`
 * invocation runs at a time, and any triggers arriving while busy coalesce
 * into a single trailing re-run.
 */
export interface CoalescingRunner {
  /** `true` when a trailing re-run is queued to execute after the active run finishes. */
  readonly hasQueuedRun: boolean;
  /** `true` while `work` is actively executing. */
  readonly isRunning: boolean;
  /** Starts `work` immediately if idle, or coalesces into a single trailing re-run if busy. */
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

  async function drainLoop(): Promise<void> {
    if (activeWaiters.length === 0) {
      isRunning = false;
      hasQueuedRun = false;
      return;
    }

    isRunning = true;
    const currentBatch = activeWaiters;
    activeWaiters = [];

    let batchError: unknown;
    let batchFailed = false;
    {
      using runScope = createAbortScope({ signal: runnerSignal });
      if (runScope.aborted) {
        isRunning = false;
        hasQueuedRun = false;
        settleWaiters(currentBatch, runScope.reason, true);
        return;
      }
      try {
        await work(runScope.signal);
      } catch (error: unknown) {
        if (onError === undefined) {
          batchError = error;
          batchFailed = true;
        } else {
          onError(error);
        }
      }
    }

    if (hasQueuedRun) {
      hasQueuedRun = false;
      activeWaiters = queuedWaiters;
      queuedWaiters = [];
      settleWaiters(currentBatch, batchError, batchFailed);
      await drainLoop();
      return;
    }

    isRunning = false;
    settleWaiters(currentBatch, batchError, batchFailed);
  }

  return {
    get isRunning(): boolean {
      return isRunning;
    },
    get hasQueuedRun(): boolean {
      return hasQueuedRun;
    },
    async run(runOptions?: CoalescingRunnerRunOptions | undefined): Promise<void> {
      const callerSignal = runOptions?.signal;
      if (callerSignal?.aborted) {
        throw getAbortReason(callerSignal);
      }
      if (runnerSignal?.aborted) {
        throw getAbortReason(runnerSignal);
      }

      const completionPromise = new Promise<void>((resolve, reject) => {
        const waiter: PendingWaiter = { resolve, reject };
        if (isRunning) {
          hasQueuedRun = true;
          queuedWaiters.push(waiter);
        } else {
          activeWaiters.push(waiter);
          void drainLoop();
        }
      });

      if (callerSignal === undefined) {
        await completionPromise;
        return;
      }
      using callerScope = createAbortScope({ signal: callerSignal });
      await callerScope.race(completionPromise);
    },
  };
}
