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
} from "ttunlov:async/_internal/validation";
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
  run(input: Input, options?: BatcherRunOptions): Promise<Output>;
  /** Immediately dispatches any currently queued inputs. */
  flush(): void;
}

interface QueuedBatchEntry<Input, Output> {
  readonly input: Input;
  readonly isActive: () => boolean;
  readonly setDispatchedAbortHandler: (handler: (reason: unknown) => void) => void;
  readonly settleResolve: (value: Output) => boolean;
  readonly settleReject: (reason: unknown) => boolean;
}

interface BatchFlushScheduler {
  readonly clear: () => void;
  readonly schedule: () => void;
}

function createBatchFlushScheduler(
  windowMilliseconds: number | undefined,
  onFlush: () => void,
): BatchFlushScheduler {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let isMicrotaskScheduled = false;

  return {
    clear(): void {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      isMicrotaskScheduled = false;
    },
    schedule(): void {
      if (windowMilliseconds !== undefined) {
        timerId ??= setTimeout(() => {
          timerId = undefined;
          onFlush();
        }, windowMilliseconds);
        return;
      }

      if (!isMicrotaskScheduled) {
        isMicrotaskScheduled = true;
        queueMicrotask(() => {
          isMicrotaskScheduled = false;
          onFlush();
        });
      }
    },
  };
}

function createBatchEntry<Input, Output>(
  input: Input,
  signal: AbortSignal | undefined,
  onBeforeDispatchAbort: (entry: QueuedBatchEntry<Input, Output>) => void,
): {
  readonly entry: QueuedBatchEntry<Input, Output>;
  readonly promise: Promise<Output>;
} {
  const deferred = Promise.withResolvers<Output>();
  let isSettled = false;
  let detachAbortListener: (() => void) | undefined;
  let onAbortDispatched: ((reason: unknown) => void) | undefined;

  function settle(action: () => void): boolean {
    if (isSettled) {
      return false;
    }
    isSettled = true;
    detachAbortListener?.();
    detachAbortListener = undefined;
    action();
    return true;
  }

  const entry: QueuedBatchEntry<Input, Output> = {
    input,
    isActive(): boolean {
      return !isSettled && signal?.aborted !== true;
    },
    setDispatchedAbortHandler(handler: (reason: unknown) => void): void {
      onAbortDispatched = handler;
    },
    settleResolve(value: Output): boolean {
      return settle(() => {
        deferred.resolve(value);
      });
    },
    settleReject(reason: unknown): boolean {
      return settle(() => {
        deferred.reject(reason);
      });
    },
  };

  if (signal !== undefined) {
    const onAbort = (): void => {
      const reason = getAbortReason(signal);
      if (entry.settleReject(reason)) {
        if (onAbortDispatched === undefined) {
          onBeforeDispatchAbort(entry);
        } else {
          onAbortDispatched(reason);
        }
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    detachAbortListener = () => {
      signal.removeEventListener("abort", onAbort);
    };
  }

  return { entry, promise: deferred.promise };
}

async function dispatchBatchEntries<Input, Output>(
  execute: (inputs: readonly Input[], signal: AbortSignal) => Promise<readonly Output[]>,
  abortScope: Readonly<AbortScope>,
  entries: readonly QueuedBatchEntry<Input, Output>[],
): Promise<void> {
  const activeEntries = entries.filter((entry) => entry.isActive());
  if (activeEntries.length === 0) {
    return;
  }

  using batchScope = abortScope.fork();
  const tracker = { remaining: activeEntries.length };

  for (const entry of activeEntries) {
    entry.setDispatchedAbortHandler((reason) => {
      tracker.remaining -= 1;
      if (tracker.remaining <= 0 && !batchScope.aborted) {
        batchScope.abort(reason);
      }
    });
  }

  try {
    const inputs = activeEntries.map((entry) => entry.input);
    const results = await execute(inputs, batchScope.signal);
    if (results.length !== activeEntries.length) {
      throw new BatchSizeMismatchError(activeEntries.length, results.length);
    }
    results.forEach((result, index) => {
      activeEntries[index]?.settleResolve(result);
    });
  } catch (error: unknown) {
    for (const entry of activeEntries) {
      entry.settleReject(error);
    }
  }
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
  options?: BatcherOptions,
): Batcher<Input, Output> {
  const maximumBatchSize = validateOptionalPositiveInteger(
    "maximumBatchSize",
    options?.maximumBatchSize,
  );
  const windowMilliseconds = options?.windowMilliseconds;
  validateNonNegativeMilliseconds("windowMilliseconds", windowMilliseconds);
  const abortScope = createAbortScope({ signal: options?.signal });
  const pending: QueuedBatchEntry<Input, Output>[] = [];
  let isDisposed = false;

  const flushScheduler = createBatchFlushScheduler(windowMilliseconds, () => {
    flushBatcher();
  });

  function flushBatcher(): void {
    flushScheduler.clear();
    if (pending.length === 0) {
      return;
    }
    const entries = pending.splice(0, maximumBatchSize);
    void dispatchBatchEntries(execute, abortScope, entries);
    if (pending.length > 0) {
      flushScheduler.schedule();
    }
  }

  function dispose(): void {
    if (isDisposed) {
      return;
    }
    isDisposed = true;
    flushScheduler.clear();
    abortScope.abort(getAbortReason());
    const reason = abortScope.reason;
    const remaining = pending.splice(0);
    for (const entry of remaining) {
      entry.settleReject(reason);
    }
    abortScope[Symbol.dispose]();
  }

  abortScope.onAbort(() => {
    dispose();
  });

  return {
    get size(): number {
      return pending.length;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    run(input: Input, runOptions?: BatcherRunOptions): Promise<Output> {
      if (abortScope.aborted) {
        const reason = abortScope.reason;
        return Promise.reject(
          reason instanceof Error
            ? reason
            : new Error("The operation was aborted", { cause: reason }),
        );
      }
      const signal = runOptions?.signal;
      if (signal?.aborted === true) {
        const reason = getAbortReason(signal);
        return Promise.reject(
          reason instanceof Error
            ? reason
            : new Error("The operation was aborted", { cause: reason }),
        );
      }
      const { entry, promise } = createBatchEntry<Input, Output>(input, signal, (abortedEntry) => {
        removeItem(pending, abortedEntry);
      });
      pending.push(entry);
      if (pending.length >= maximumBatchSize) {
        flushBatcher();
      } else {
        flushScheduler.schedule();
      }
      return promise;
    },
    flush(): void {
      if (!isDisposed) {
        flushBatcher();
      }
    },
    [Symbol.dispose](): void {
      dispose();
    },
  };
}
