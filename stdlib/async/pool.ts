/**
 * `ttunlov:async/pool`: Bounded-concurrency task pools (`createTaskPool`) with
 * `AbortScope` cancellation.
 *
 * @module
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { Semaphore } from "ttunlov:async/semaphore";
import type { Disposable } from "ttunlov:shared/types";
import { validatePositiveInteger } from "ttunlov:async/_internal";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";
import { createSemaphore } from "ttunlov:async/semaphore";

/**
 * Per-operation cancellation options for `TaskPool.run()` and
 * `TaskPool.mapAll()`.
 *
 * @example
 * ```ts
 * import type { TaskPoolRunOptions } from "ttunlov:async/pool";
 *
 * const controller = new AbortController();
 * const options: TaskPoolRunOptions = { signal: controller.signal };
 * ```
 */
export type TaskPoolRunOptions = AbortOptions;

/**
 * Configuration options for `createTaskPool()`.
 *
 * @example
 * ```ts
 * import type { TaskPoolOptions } from "ttunlov:async/pool";
 *
 * const options: TaskPoolOptions = { concurrency: 4 };
 * console.log(options.concurrency);
 * ```
 */
export interface TaskPoolOptions {
  /** Maximum number of tasks allowed to execute concurrently. */
  readonly concurrency: number;
  /** Optional pool-wide `AbortSignal` cancelling queued and active tasks. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Bounded-concurrency task pool supporting dynamic `run()` submissions and
 * order-preserving `mapAll()` fan-outs.
 *
 * @example
 * ```ts
 * import { createTaskPool } from "ttunlov:async/pool";
 *
 * using pool = createTaskPool({ concurrency: 2 });
 * const value = await pool.run(async (signal) => {
 *   signal.throwIfAborted();
 *   return 42;
 * });
 * console.log(value);
 * ```
 */
export interface TaskPool extends Disposable {
  /** Configured concurrency limit. */
  readonly concurrency: number;
  /** Number of tasks currently executing. */
  readonly activeCount: number;
  /** Number of tasks waiting for an execution slot. */
  readonly pendingCount: number;
  /**
   * Executes `work(signal)` once a concurrency slot is available.
   *
   * @param work Async or sync callback receiving the task's `AbortSignal`.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with the callback result.
   */
  run<ValueType>(
    work: (signal: AbortSignal) => Promise<ValueType> | ValueType,
    options?: TaskPoolRunOptions | undefined,
  ): Promise<ValueType>;
  /**
   * Maps `items` through `work(item, index, signal)` with bounded concurrency in input order.
   *
   * @param items Input iterable to process.
   * @param work Async or sync mapping callback.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with mapped outputs in input order.
   */
  mapAll<Input, Output>(
    items: Iterable<Input>,
    work: (item: Input, index: number, signal: AbortSignal) => Promise<Output> | Output,
    options?: TaskPoolRunOptions | undefined,
  ): Promise<Output[]>;
}

interface PoolState {
  readonly concurrency: number;
  readonly semaphore: Semaphore;
  readonly abortScope: AbortScope;
  activeCount: number;
  isDisposed: boolean;
}

async function runPooledTask<ValueType>(
  state: PoolState,
  work: (signal: AbortSignal) => Promise<ValueType> | ValueType,
  options: TaskPoolRunOptions | undefined,
): Promise<ValueType> {
  state.abortScope.throwIfAborted();

  using taskScope = state.abortScope.fork({ signal: options?.signal });
  taskScope.throwIfAborted();

  using permit = await state.semaphore.acquire({ signal: taskScope.signal });
  void permit;
  taskScope.throwIfAborted();

  state.activeCount += 1;
  try {
    return await work(taskScope.signal);
  } finally {
    state.activeCount -= 1;
  }
}

async function mapPooledItems<Input, Output>(
  state: PoolState,
  items: Iterable<Input>,
  work: (item: Input, index: number, signal: AbortSignal) => Promise<Output> | Output,
  options: TaskPoolRunOptions | undefined,
): Promise<Output[]> {
  state.abortScope.throwIfAborted();

  const itemList = Array.from(items);
  if (itemList.length === 0) {
    return [];
  }

  using batchScope = state.abortScope.fork({ signal: options?.signal });
  batchScope.throwIfAborted();

  const results = Array.from<Output>({ length: itemList.length });
  const workerCount = Math.min(state.concurrency, itemList.length);
  let nextIndex = 0;
  let firstError: unknown;
  let hasFailed = false;

  await new Promise<void>((resolve) => {
    let remainingWorkers = workerCount;

    function finishWorker(): void {
      remainingWorkers -= 1;
      if (remainingWorkers === 0) {
        resolve();
      }
    }

    function runNextItem(): void {
      if (hasFailed || batchScope.aborted || nextIndex >= itemList.length) {
        finishWorker();
        return;
      }
      const index = nextIndex;
      nextIndex += 1;
      const item = itemList[index] as Input;
      const handleFulfill = (value: Output): void => {
        results[index] = value;
        runNextItem();
      };
      const handleReject = (error: unknown): void => {
        if (!hasFailed) {
          hasFailed = true;
          firstError = error;
          batchScope.abort(error);
        }
        finishWorker();
      };
      void runPooledTask(state, (taskSignal) => work(item, index, taskSignal), {
        signal: batchScope.signal,
      }).then(handleFulfill, handleReject);
    }

    for (let workerIndex = 0; workerIndex < workerCount; workerIndex += 1) {
      runNextItem();
    }
  });

  if (hasFailed) {
    throw firstError;
  }
  return results;
}

/**
 * Creates a `TaskPool` limiting concurrent executions to
 * `options.concurrency`.
 *
 * @param options Concurrency limit and optional pool-wide `AbortSignal`.
 * @returns A new `TaskPool` instance.
 * @throws `RangeError` when `options.concurrency` is not a positive integer.
 *
 * @example
 * ```ts
 * import { createTaskPool } from "ttunlov:async/pool";
 *
 * using pool = createTaskPool({ concurrency: 4 });
 * const results = await pool.mapAll([1, 2, 3], async (value) => value * 10);
 * console.log(results); // [10, 20, 30]
 * ```
 */
export function createTaskPool(options: TaskPoolOptions): TaskPool {
  validatePositiveInteger("concurrency", options.concurrency);

  const state: PoolState = {
    concurrency: options.concurrency,
    semaphore: createSemaphore(options.concurrency),
    abortScope: createAbortScope({ signal: options.signal }),
    activeCount: 0,
    isDisposed: false,
  };

  return {
    get concurrency(): number {
      return state.concurrency;
    },
    get activeCount(): number {
      return state.activeCount;
    },
    get pendingCount(): number {
      return state.semaphore.pendingCount;
    },
    get disposed(): boolean {
      return state.isDisposed;
    },
    run<ValueType>(
      work: (signal: AbortSignal) => Promise<ValueType> | ValueType,
      runOptions?: TaskPoolRunOptions | undefined,
    ): Promise<ValueType> {
      return runPooledTask(state, work, runOptions);
    },
    mapAll<Input, Output>(
      items: Iterable<Input>,
      work: (item: Input, index: number, signal: AbortSignal) => Promise<Output> | Output,
      runOptions?: TaskPoolRunOptions | undefined,
    ): Promise<Output[]> {
      return mapPooledItems(state, items, work, runOptions);
    },
    [Symbol.dispose](): void {
      if (state.isDisposed) {
        return;
      }
      state.isDisposed = true;
      state.abortScope.abort(getAbortReason());
      state.abortScope[Symbol.dispose]();
    },
  };
}
