/**
 * `ttunlov:async/deduplicate`: Keyed in-flight asynchronous deduplication with
 * reference-counted `AbortSignal` cancellation.
 */

/**
 * Options for `DeduplicatingRunner.run()`.
 *
 * @example
 * ```ts
 * import type { DeduplicatingRunnerRunOptions } from "ttunlov:async/deduplicate";
 * import { createDeduplicatingRunner } from "ttunlov:async/deduplicate";
 *
 * const requests = createDeduplicatingRunner<string, string>();
 * const options: DeduplicatingRunnerRunOptions = {
 *   signal: AbortSignal.timeout(5000),
 * };
 *
 * const body = await requests.run(
 *   "profile",
 *   async (signal) => {
 *     signal.throwIfAborted();
 *     return "ok";
 *   },
 *   options,
 * );
 * console.log(body);
 * ```
 */
export interface DeduplicatingRunnerRunOptions {
  /**
   * Optional cancellation signal for this caller. If every active caller for
   * the key aborts, the shared `AbortSignal` passed to `work` is aborted.
   */
  readonly signal?: AbortSignal | undefined;
}

/**
 * Deduplicates concurrent asynchronous calls keyed by `KeyType` so only one
 * `work` invocation runs per active key at a time.
 *
 * @example
 * ```ts
 * import type { DeduplicatingRunner } from "ttunlov:async/deduplicate";
 * import { createDeduplicatingRunner } from "ttunlov:async/deduplicate";
 *
 * const loader: DeduplicatingRunner<string, number> = createDeduplicatingRunner();
 * const [first, second] = await Promise.all([
 *   loader.run("answer", async () => 42),
 *   loader.run("answer", async () => 99),
 * ]);
 * console.log(`${first}, ${second}, active=${loader.size}`);
 * ```
 */
export interface DeduplicatingRunner<KeyType, ValueType> {
  /** Number of keys with currently active in-flight work. */
  readonly size: number;
  /**
   * Returns `true` when `key` currently has an in-flight execution.
   *
   * @param key Key to inspect.
   * @returns Whether an execution for `key` is currently running.
   */
  has(key: KeyType): boolean;
  /**
   * Starts or joins an in-flight execution for `key`.
   *
   * Concurrent callers for the same `key` receive the settled outcome of the
   * single `work(sharedSignal)` invocation. If `options.signal` is already
   * aborted, the returned promise rejects immediately without starting or
   * joining work. If a caller aborts mid-flight, only that caller's promise
   * rejects. The shared signal passed to `work` aborts only when all active
   * waiters for `key` have aborted.
   *
   * @param key Deduplication key.
   * @param work Async factory invoked at most once per active key.
   * @param options Optional per-caller abort signal.
   * @returns Promise resolving or rejecting with the caller's outcome.
   */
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

function runDeduplicated<KeyType, ValueType>(
  inFlightEntries: Map<KeyType, InFlightEntry<ValueType>>,
  key: KeyType,
  work: (signal: AbortSignal) => Promise<ValueType>,
  options: DeduplicatingRunnerRunOptions | undefined,
): Promise<ValueType> {
  const callerSignal = options?.signal;
  if (callerSignal !== undefined && callerSignal.aborted) {
    return Promise.reject(__ttunlov_read_abort_reason(callerSignal));
  }

  const activeEntry = getOrCreateEntry(inFlightEntries, key, work);
  activeEntry.waiterCount += 1;

  return __ttunlov_race_with_abort(activeEntry.promise, callerSignal, (abortReason) => {
    activeEntry.waiterCount -= 1;
    if (activeEntry.waiterCount <= 0 && !activeEntry.controller.signal.aborted) {
      activeEntry.controller.abort(abortReason);
    }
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
export function createDeduplicatingRunner<
  KeyType = string,
  ValueType = unknown,
>(): DeduplicatingRunner<KeyType, ValueType> {
  const inFlightEntries = new Map<KeyType, InFlightEntry<ValueType>>();

  return {
    get size(): number {
      return inFlightEntries.size;
    },
    has(key: KeyType): boolean {
      return inFlightEntries.has(key);
    },
    run(
      key: KeyType,
      work: (signal: AbortSignal) => Promise<ValueType>,
      options?: DeduplicatingRunnerRunOptions | undefined,
    ): Promise<ValueType> {
      return runDeduplicated(inFlightEntries, key, work, options);
    },
  };
}
