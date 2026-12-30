/**
 * `ttunlov:async/deduplicate`: Keyed in-flight asynchronous deduplication with
 * reference-counted `AbortSignal` cancellation.
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";

/**
 * Configuration options for `createDeduplicatingRunner()`.
 */
export type DeduplicatingRunnerOptions = AbortOptions;

/**
 * Options for `DeduplicatingRunner.run()`.
 */
export type DeduplicatingRunnerRunOptions = AbortOptions;

/**
 * Deduplicates concurrent asynchronous calls keyed by `KeyType` so only one
 * `work` invocation runs per active key at a time.
 */
export interface DeduplicatingRunner<KeyType, ValueType> extends Disposable {
  /** Number of keys with currently active in-flight work. */
  readonly size: number;
  /** Returns `true` when `key` currently has an in-flight execution. */
  has(key: KeyType): boolean;
  /** Starts or joins an in-flight execution for `key` with reference-counted cancellation. */
  run(
    key: KeyType,
    work: (signal: AbortSignal) => Promise<ValueType>,
    options?: DeduplicatingRunnerRunOptions | undefined,
  ): Promise<ValueType>;
}

interface InFlightEntry<ValueType> {
  readonly controller: AbortController;
  readonly promise: Promise<ValueType>;
  waiterCount: number;
}

function getOrCreateEntry<KeyType, ValueType>(
  inFlightEntries: Map<KeyType, InFlightEntry<ValueType>>,
  key: KeyType,
  work: (signal: AbortSignal) => Promise<ValueType>,
): InFlightEntry<ValueType> {
  const existingEntry = inFlightEntries.get(key);
  if (existingEntry !== undefined) {
    return existingEntry;
  }

  const controller = new AbortController();
  const entry: InFlightEntry<ValueType> = {
    controller,
    promise: Promise.resolve()
      .then((): Promise<ValueType> => work(controller.signal))
      .finally((): void => {
        if (inFlightEntries.get(key) === entry) {
          inFlightEntries.delete(key);
        }
      }),
    waiterCount: 0,
  };
  inFlightEntries.set(key, entry);
  return entry;
}

async function runDeduplicated<KeyType, ValueType>(
  abortScope: AbortScope,
  inFlightEntries: Map<KeyType, InFlightEntry<ValueType>>,
  key: KeyType,
  work: (signal: AbortSignal) => Promise<ValueType>,
  options: DeduplicatingRunnerRunOptions | undefined,
): Promise<ValueType> {
  abortScope.throwIfAborted();
  const signal = options?.signal;
  if (signal?.aborted) {
    throw getAbortReason(signal);
  }

  const activeEntry = getOrCreateEntry(inFlightEntries, key, work);
  activeEntry.waiterCount += 1;

  using callerScope = abortScope.fork({ signal });
  return await callerScope.race(activeEntry.promise, {
    onAbort(abortReason) {
      activeEntry.waiterCount -= 1;
      if (activeEntry.waiterCount <= 0 && !activeEntry.controller.signal.aborted) {
        activeEntry.controller.abort(abortReason);
      }
    },
  });
}

/**
 * Creates a `DeduplicatingRunner` that merges concurrent calls for the same
 * key into one shared execution with reference-counted cancellation.
 *
 * @returns A new `DeduplicatingRunner` instance.
 *
 * @example
 * ```ts
 * import { createDeduplicatingRunner } from "ttunlov:async/deduplicate";
 *
 * const runner = createDeduplicatingRunner<string, string>();
 * const firstCaller = new AbortController();
 * const secondCaller = new AbortController();
 *
 * const firstPromise = runner.run(
 *   "config",
 *   async (signal) => {
 *     signal.throwIfAborted();
 *     return "loaded";
 *   },
 *   { signal: firstCaller.signal },
 * );
 * const secondPromise = runner.run(
 *   "config",
 *   async (signal) => {
 *     signal.throwIfAborted();
 *     return "loaded";
 *   },
 *   { signal: secondCaller.signal },
 * );
 *
 * firstCaller.abort(new Error("Caller one cancelled"));
 * console.log(await secondPromise);
 * await firstPromise.catch((error: unknown) => {
 *   console.log(error instanceof Error ? error.message : String(error));
 * });
 * ```
 */
export function createDeduplicatingRunner<KeyType = string, ValueType = unknown>(
  options?: DeduplicatingRunnerOptions | undefined,
): DeduplicatingRunner<KeyType, ValueType> {
  const abortScope = createAbortScope({ signal: options?.signal });
  const inFlightEntries = new Map<KeyType, InFlightEntry<ValueType>>();
  let isDisposed = false;

  const cancelAllEntries = (reason: unknown): void => {
    for (const entry of inFlightEntries.values()) {
      if (!entry.controller.signal.aborted) {
        entry.controller.abort(reason);
      }
    }
    inFlightEntries.clear();
  };

  abortScope.onAbort(cancelAllEntries);

  return {
    get size(): number {
      return inFlightEntries.size;
    },
    get disposed(): boolean {
      return isDisposed;
    },
    has(key: KeyType): boolean {
      return inFlightEntries.has(key);
    },
    run(
      key: KeyType,
      work: (signal: AbortSignal) => Promise<ValueType>,
      runOptions?: DeduplicatingRunnerRunOptions | undefined,
    ): Promise<ValueType> {
      return runDeduplicated(abortScope, inFlightEntries, key, work, runOptions);
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      abortScope.abort(getAbortReason());
      abortScope[Symbol.dispose]();
    },
  };
}
