/**
 * `ttunlov:async/batch`: Microtask and timed-window asynchronous batcher with
 * `maximumBatchSize` flushing, reference-counted per-caller `AbortSignal`
 * cancellation, and `Disposable` teardown.
 *
 * @module
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import {
  removeItem,
  validateNonNegativeMilliseconds,
  validateOptionalPositiveInteger,
} from "ttunlov:async/_internal";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";

/**
 * Error raised when `execute` resolves with a different number of results than
 * the number of inputs dispatched in the batch.
 *
 * @example
 * ```ts
 * import { BatchSizeMismatchError } from "ttunlov:async/batch";
 *
 * const error = new BatchSizeMismatchError(3, 2);
 * console.log(error.name);
 * ```
 */
export class BatchSizeMismatchError extends Error {
  public constructor(expectedCount: number, actualCount: number) {
    super(`Batch executor returned ${actualCount} result(s) for ${expectedCount} input(s)`);
    this.name = "BatchSizeMismatchError";
  }
}

/**
 * Configuration options for `createBatcher()`.
 *
 * @example
 * ```ts
 * import type { BatcherOptions } from "ttunlov:async/batch";
 *
 * const options: BatcherOptions = {
 *   maximumBatchSize: 16,
 *   windowMilliseconds: 10,
 * };
 * ```
 */
export interface BatcherOptions {
  /** Maximum inputs per batch before flushing immediately. */
  readonly maximumBatchSize?: number | undefined;
  /** Optional batching window in milliseconds, defaulting to microtask flushing. */
  readonly windowMilliseconds?: number | undefined;
  /** Optional batcher-wide `AbortSignal` cancelling pending work and disposing the batcher. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Per-call options for `Batcher.run()`.
 *
 * @example
 * ```ts
 * import type { BatcherRunOptions } from "ttunlov:async/batch";
 *
 * const controller = new AbortController();
 * const options: BatcherRunOptions = { signal: controller.signal };
 * ```
 */
export type BatcherRunOptions = AbortOptions;

/**
 * Batches concurrent `run(input)` calls into a single `execute(inputs, signal)`
 * invocation and demultiplexes each positional `Output` back to its caller.
 *
 * @example
 * ```ts
 * import { createBatcher } from "ttunlov:async/batch";
 *
 * using batcher = createBatcher<number, number>(async (numbers) =>
 *   numbers.map((number) => number * 2),
 * );
 * const results = await Promise.all([batcher.run(1), batcher.run(2)]);
 * console.log(results);
 * ```
 */
export interface Batcher<Input, Output> extends Disposable {
  /** Number of inputs currently queued awaiting the next flush. */
  readonly size: number;
  /**
   * Enqueues `input` into the active batch and resolves with its matching `Output`.
   *
   * @param input Input value to enqueue.
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with the output at the matching batch index.
   */
  run(input: Input, options?: BatcherRunOptions | undefined): Promise<Output>;
  /** Immediately dispatches any currently queued inputs. */
  flush(): void;
}

interface QueuedBatchEntry<Input, Output> {
  readonly input: Input;
  readonly signal: AbortSignal | undefined;
  readonly resolve: (value: Output) => void;
  readonly reject: (reason: unknown) => void;
  detachAbortListener: (() => void) | undefined;
  onAbortDispatched: ((reason: unknown) => void) | undefined;
  isSettled: boolean;
}

interface BatcherState<Input, Output> {
  readonly execute: (inputs: readonly Input[], signal: AbortSignal) => Promise<readonly Output[]>;
  readonly maximumBatchSize: number;
  readonly windowMilliseconds: number | undefined;
  readonly abortScope: AbortScope;
  readonly pending: QueuedBatchEntry<Input, Output>[];
  timerId: ReturnType<typeof setTimeout> | undefined;
  isMicrotaskScheduled: boolean;
  isDisposed: boolean;
}

function settleBatchEntry<Input, Output>(
  entry: QueuedBatchEntry<Input, Output>,
  settle: () => void,
): boolean {
  if (entry.isSettled) {
    return false;
  }
  entry.isSettled = true;
  entry.detachAbortListener?.();
  entry.detachAbortListener = undefined;
  settle();
  return true;
}

function clearScheduledFlush<Input, Output>(state: BatcherState<Input, Output>): void {
  if (state.timerId !== undefined) {
    clearTimeout(state.timerId);
    state.timerId = undefined;
  }
  state.isMicrotaskScheduled = false;
}

async function dispatchBatchEntries<Input, Output>(
  state: BatcherState<Input, Output>,
  entries: readonly QueuedBatchEntry<Input, Output>[],
): Promise<void> {
  const activeEntries = entries.filter(
    (entry) => !entry.isSettled && entry.signal?.aborted !== true,
  );
  if (activeEntries.length === 0) {
    return;
  }

  using batchScope = state.abortScope.fork();
  const tracker = { remaining: activeEntries.length };

  for (const entry of activeEntries) {
    entry.onAbortDispatched = (reason) => {
      tracker.remaining -= 1;
      if (tracker.remaining <= 0 && !batchScope.aborted) {
        batchScope.abort(reason);
      }
    };
  }

  try {
    const inputs = activeEntries.map((entry) => entry.input);
    const results = await state.execute(inputs, batchScope.signal);
    if (results.length !== activeEntries.length) {
      throw new BatchSizeMismatchError(activeEntries.length, results.length);
    }
    for (let index = 0; index < activeEntries.length; index += 1) {
      const entry = activeEntries[index];
      if (entry !== undefined) {
        settleBatchEntry(entry, () => {
          entry.resolve(results[index] as Output);
        });
      }
    }
  } catch (error: unknown) {
    for (const entry of activeEntries) {
      settleBatchEntry(entry, () => {
        entry.reject(error);
      });
    }
  }
}

function flushBatcher<Input, Output>(state: BatcherState<Input, Output>): void {
  clearScheduledFlush(state);
  if (state.pending.length === 0) {
    return;
  }
  const entries = state.pending.splice(0, state.maximumBatchSize);
  void dispatchBatchEntries(state, entries);
  if (state.pending.length > 0) {
    scheduleBatchFlush(state);
  }
}

function scheduleBatchFlush<Input, Output>(state: BatcherState<Input, Output>): void {
  if (state.windowMilliseconds !== undefined) {
    if (state.timerId === undefined) {
      state.timerId = setTimeout(() => {
        state.timerId = undefined;
        flushBatcher(state);
      }, state.windowMilliseconds);
    }
    return;
  }

  if (!state.isMicrotaskScheduled) {
    state.isMicrotaskScheduled = true;
    queueMicrotask(() => {
      state.isMicrotaskScheduled = false;
      flushBatcher(state);
    });
  }
}

function enqueueBatchInput<Input, Output>(
  state: BatcherState<Input, Output>,
  input: Input,
  options: BatcherRunOptions | undefined,
): Promise<Output> {
  if (state.abortScope.aborted) {
    return Promise.reject(state.abortScope.reason);
  }

  const signal = options?.signal;
  if (signal?.aborted) {
    return Promise.reject(getAbortReason(signal));
  }

  const deferred = Promise.withResolvers<Output>();
  const entry: QueuedBatchEntry<Input, Output> = {
    input,
    signal,
    resolve: deferred.resolve,
    reject: deferred.reject,
    detachAbortListener: undefined,
    onAbortDispatched: undefined,
    isSettled: false,
  };

  if (signal !== undefined) {
    const onAbort = (): void => {
      const reason = getAbortReason(signal);
      const didSettle = settleBatchEntry(entry, () => {
        entry.reject(reason);
      });
      if (didSettle) {
        if (entry.onAbortDispatched === undefined) {
          removeItem(state.pending, entry);
        } else {
          entry.onAbortDispatched(reason);
        }
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    entry.detachAbortListener = () => {
      signal.removeEventListener("abort", onAbort);
    };
  }

  state.pending.push(entry);
  if (state.pending.length >= state.maximumBatchSize) {
    flushBatcher(state);
  } else {
    scheduleBatchFlush(state);
  }

  return deferred.promise;
}

/**
 * Creates a `Batcher` that collects concurrent `run(input)` calls into batches
 * and dispatches them through `execute(inputs, signal)`.
 *
 * @param execute Async function receiving a batch of inputs and a shared `AbortSignal`.
 * @param options Optional `maximumBatchSize`, `windowMilliseconds`, and `signal`.
 * @returns A new `Batcher` instance.
 * @throws `RangeError` when `maximumBatchSize` is not a positive integer or `windowMilliseconds` is negative or non-finite.
 *
 * @example
 * ```ts
 * import { createBatcher } from "ttunlov:async/batch";
 *
 * using batcher = createBatcher<string, string>(async (keys) =>
 *   keys.map((key) => key.toUpperCase()),
 * );
 * const [first, second] = await Promise.all([batcher.run("a"), batcher.run("b")]);
 * console.log(`${first}, ${second}`);
 * ```
 */
export function createBatcher<Input, Output>(
  execute: (inputs: readonly Input[], signal: AbortSignal) => Promise<readonly Output[]>,
  options?: BatcherOptions | undefined,
): Batcher<Input, Output> {
  const maximumBatchSize = validateOptionalPositiveInteger(
    "maximumBatchSize",
    options?.maximumBatchSize,
  );
  const windowMilliseconds = options?.windowMilliseconds;
  validateNonNegativeMilliseconds("windowMilliseconds", windowMilliseconds);
  const abortScope = createAbortScope({ signal: options?.signal });

  const state: BatcherState<Input, Output> = {
    execute,
    maximumBatchSize,
    windowMilliseconds,
    abortScope,
    pending: [],
    timerId: undefined,
    isMicrotaskScheduled: false,
    isDisposed: false,
  };

  function dispose(): void {
    if (state.isDisposed) {
      return;
    }
    state.isDisposed = true;
    clearScheduledFlush(state);
    state.abortScope.abort(getAbortReason());
    const reason = state.abortScope.reason;
    const remaining = state.pending.splice(0);
    for (const entry of remaining) {
      settleBatchEntry(entry, () => {
        entry.reject(reason);
      });
    }
    state.abortScope[Symbol.dispose]();
  }

  abortScope.onAbort(() => {
    dispose();
  });

  return {
    get size(): number {
      return state.pending.length;
    },
    get disposed(): boolean {
      return state.isDisposed;
    },
    run(input: Input, runOptions?: BatcherRunOptions | undefined): Promise<Output> {
      return enqueueBatchInput(state, input, runOptions);
    },
    flush(): void {
      if (!state.isDisposed) {
        flushBatcher(state);
      }
    },
    [Symbol.dispose](): void {
      dispose();
    },
  };
}
