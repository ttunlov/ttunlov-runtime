/**
 * `ttunlov:async/coalesce`: Trailing-rerun coalescing async runner that ensures
 * at most one execution runs at a time while collapsing overlapping triggers
 * into a single follow-up execution.
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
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
export interface CoalescingRunner extends Disposable {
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

interface CoalescingRunnerState {
  readonly work: (signal: AbortSignal) => Promise<void>;
  readonly abortScope: AbortScope;
  readonly onError: ((error: unknown) => void) | undefined;
  isRunning: boolean;
  hasQueuedRun: boolean;
  isDisposed: boolean;
  activeWaiters: PendingWaiter[];
  queuedWaiters: PendingWaiter[];
}

async function drainCoalescingLoop(state: CoalescingRunnerState): Promise<void> {
  if (state.activeWaiters.length === 0) {
    state.isRunning = false;
    state.hasQueuedRun = false;
    return;
  }

  state.isRunning = true;
  const currentBatch = state.activeWaiters;
  state.activeWaiters = [];

  let batchError: unknown;
  let batchFailed = false;
  {
    using runScope = state.abortScope.fork();
    if (runScope.aborted) {
      state.isRunning = false;
      state.hasQueuedRun = false;
      settleWaiters(currentBatch, runScope.reason, true);
      return;
    }
    try {
      await state.work(runScope.signal);
    } catch (error: unknown) {
      if (state.onError === undefined) {
        batchError = error;
        batchFailed = true;
      } else {
        state.onError(error);
      }
    }
  }

  if (state.hasQueuedRun && !state.abortScope.aborted) {
    state.hasQueuedRun = false;
    state.activeWaiters = state.queuedWaiters;
    state.queuedWaiters = [];
    settleWaiters(currentBatch, batchError, batchFailed);
    await drainCoalescingLoop(state);
    return;
  }

  if (state.hasQueuedRun) {
    state.hasQueuedRun = false;
    const cancelledWaiters = state.queuedWaiters;
    state.queuedWaiters = [];
    settleWaiters(cancelledWaiters, state.abortScope.reason, true);
  }

  state.isRunning = false;
  settleWaiters(currentBatch, batchError, batchFailed);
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
  const state: CoalescingRunnerState = {
    work,
    abortScope: createAbortScope({ signal: options?.signal }),
    onError: options?.onError,
    isRunning: false,
    hasQueuedRun: false,
    isDisposed: false,
    activeWaiters: [],
    queuedWaiters: [],
  };

  return {
    get isRunning(): boolean {
      return state.isRunning;
    },
    get hasQueuedRun(): boolean {
      return state.hasQueuedRun;
    },
    get disposed(): boolean {
      return state.isDisposed;
    },
    async run(runOptions?: CoalescingRunnerRunOptions | undefined): Promise<void> {
      const callerSignal = runOptions?.signal;
      if (callerSignal?.aborted) {
        throw getAbortReason(callerSignal);
      }
      state.abortScope.throwIfAborted();

      const completionPromise = new Promise<void>((resolve, reject) => {
        const waiter: PendingWaiter = { resolve, reject };
        if (state.isRunning) {
          state.hasQueuedRun = true;
          state.queuedWaiters.push(waiter);
        } else {
          state.activeWaiters.push(waiter);
          void drainCoalescingLoop(state);
        }
      });

      if (callerSignal === undefined) {
        await completionPromise;
        return;
      }
      using callerScope = createAbortScope({ signal: callerSignal });
      await callerScope.race(completionPromise);
    },
    [Symbol.dispose](): void {
      if (state.isDisposed) {
        return;
      }
      state.isDisposed = true;
      const abortReason = getAbortReason();
      state.abortScope.abort(abortReason);
      if (state.hasQueuedRun) {
        state.hasQueuedRun = false;
        const cancelledWaiters = state.queuedWaiters;
        state.queuedWaiters = [];
        settleWaiters(cancelledWaiters, abortReason, true);
      }
      state.abortScope[Symbol.dispose]();
    },
  };
}
