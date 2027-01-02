/**
 * Trailing-rerun coalescing async runner that ensures
 * at most one execution runs at a time while collapsing overlapping triggers
 * into a single follow-up execution.
 *
 * @module ttunlov:async/coalesce
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";

/**
 * Configuration options for `createCoalescingRunner()`.
 *
 * @example
 * ```ts
 * import type { CoalescingRunnerOptions } from "ttunlov:async/coalesce";
 *
 * const options: CoalescingRunnerOptions = {
 *   onError(error) {
 *     console.error(error);
 *   },
 * };
 * ```
 */
export interface CoalescingRunnerOptions {
  /** Optional error hook invoked when a run rejects instead of rejecting caller promises. */
  readonly onError?: ((error: unknown) => void) | undefined;
  /** Optional runner-wide cancellation signal suppressing queued trailing re-runs. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Per-call options for `CoalescingRunner.run()`.
 *
 * @example
 * ```ts
 * import type { CoalescingRunnerRunOptions } from "ttunlov:async/coalesce";
 *
 * const controller = new AbortController();
 * const options: CoalescingRunnerRunOptions = { signal: controller.signal };
 * ```
 */
export type CoalescingRunnerRunOptions = AbortOptions;

/**
 * Coordinates overlapping asynchronous triggers so at most one `work`
 * invocation runs at a time, and any triggers arriving while busy coalesce
 * into a single trailing re-run.
 *
 * @example
 * ```ts
 * import { createCoalescingRunner } from "ttunlov:async/coalesce";
 *
 * using runner = createCoalescingRunner(async (signal) => {
 *   signal.throwIfAborted();
 * });
 * await runner.run();
 * ```
 */
export interface CoalescingRunner extends Disposable {
  /** `true` when a trailing re-run is queued to execute after the active run finishes. */
  readonly hasQueuedRun: boolean;
  /** `true` while `work` is actively executing. */
  readonly isRunning: boolean;
  /**
   * Starts `work` immediately if idle, or coalesces into a single trailing re-run if busy.
   *
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving when the scheduled execution finishes.
   */
  run(options?: CoalescingRunnerRunOptions): Promise<void>;
}

interface PendingWaiter {
  readonly reject: (reason: unknown) => void;
  readonly resolve: () => void;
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

interface CoalescingController {
  readonly isRunning: () => boolean;
  readonly hasQueuedRun: () => boolean;
  readonly isDisposed: () => boolean;
  readonly enqueueAndRun: (waiter: PendingWaiter) => void;
  readonly throwIfAborted: () => void;
  readonly dispose: () => void;
}

function createCoalescingController(
  work: (signal: AbortSignal) => Promise<void>,
  options?: CoalescingRunnerOptions,
): CoalescingController {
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

  async function drainCoalescingLoop(): Promise<void> {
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
      await drainCoalescingLoop();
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

  return {
    isRunning: () => state.isRunning,
    hasQueuedRun: () => state.hasQueuedRun,
    isDisposed: () => state.isDisposed,
    throwIfAborted(): void {
      state.abortScope.throwIfAborted();
    },
    enqueueAndRun(waiter: PendingWaiter): void {
      if (state.isRunning) {
        state.hasQueuedRun = true;
        state.queuedWaiters.push(waiter);
        return;
      }
      state.activeWaiters.push(waiter);
      void drainCoalescingLoop();
    },
    dispose(): void {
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
 * using rebuilder = createCoalescingRunner(async (signal) => {
 *   signal.throwIfAborted();
 *   buildCount += 1;
 * });
 *
 * await rebuilder.run();
 * console.log(buildCount);
 * ```
 */
export function createCoalescingRunner(
  work: (signal: AbortSignal) => Promise<void>,
  options?: CoalescingRunnerOptions,
): CoalescingRunner {
  const controller = createCoalescingController(work, options);

  return {
    get isRunning(): boolean {
      return controller.isRunning();
    },
    get hasQueuedRun(): boolean {
      return controller.hasQueuedRun();
    },
    get disposed(): boolean {
      return controller.isDisposed();
    },
    async run(runOptions?: CoalescingRunnerRunOptions): Promise<void> {
      const callerSignal = runOptions?.signal;
      if (callerSignal?.aborted === true) {
        throw getAbortReason(callerSignal);
      }
      controller.throwIfAborted();

      const completionPromise = new Promise<void>((resolve, reject) => {
        controller.enqueueAndRun({ resolve, reject });
      });

      if (callerSignal === undefined) {
        await completionPromise;
        return;
      }
      using callerScope = createAbortScope({ signal: callerSignal });
      await callerScope.race(completionPromise);
    },
    [Symbol.dispose](): void {
      controller.dispose();
    },
  };
}
