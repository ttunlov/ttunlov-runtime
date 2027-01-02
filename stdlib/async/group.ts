/**
 * `ttunlov:async/group`: Structured concurrency task group with `AbortScope`
 * cancellation, optional fail-fast sibling abort, and `AsyncDisposable` drain.
 *
 * @module
 */
import type { AbortOptions, AbortScope } from "ttunlov:async/abort";
import type { AsyncDisposable } from "ttunlov:shared/types";
import { removeItem } from "ttunlov:async/_internal/validation";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";

/**
 * Error raised when `run()` or `track()` is called on a `TaskGroup` that has
 * already been disposed.
 *
 * @example
 * ```ts
 * import { TaskGroupClosedError } from "ttunlov:async/group";
 *
 * const error = new TaskGroupClosedError();
 * console.log(error.name);
 * ```
 */
export class TaskGroupClosedError extends Error {
  public constructor(message = "TaskGroup is closed", options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "TaskGroupClosedError";
  }
}

/**
 * Configuration options for `createTaskGroup()`.
 *
 * @example
 * ```ts
 * import type { TaskGroupOptions } from "ttunlov:async/group";
 *
 * const options: TaskGroupOptions = {
 *   failFast: true,
 *   onError(error) {
 *     console.error(error);
 *   },
 * };
 * ```
 */
export interface TaskGroupOptions {
  /** Optional parent `AbortSignal` linked to this group's `signal`. */
  readonly signal?: AbortSignal | undefined;
  /**
   * When `true`, the first task rejection aborts `group.signal`.
   *
   * @default `false`
   */
  readonly failFast?: boolean | undefined;
  /** Optional error hook receiving task rejections instead of rejecting `drain()`. */
  readonly onError?: ((error: unknown) => void) | undefined;
}

/**
 * Cancellation options for `TaskGroup.drain()`.
 *
 * @example
 * ```ts
 * import type { TaskGroupDrainOptions } from "ttunlov:async/group";
 *
 * const controller = new AbortController();
 * const options: TaskGroupDrainOptions = { signal: controller.signal };
 * ```
 */
export type TaskGroupDrainOptions = AbortOptions;

/**
 * Tracks a dynamic set of in-flight asynchronous tasks with structured
 * cancellation and `AsyncDisposable` draining.
 *
 * @example
 * ```ts
 * import { createTaskGroup } from "ttunlov:async/group";
 *
 * await using group = createTaskGroup();
 * await group.run(async (signal) => {
 *   signal.throwIfAborted();
 * });
 * ```
 */
export interface TaskGroup extends AsyncDisposable {
  /** Number of currently in-flight tracked tasks. */
  readonly size: number;
  /** Group-scoped `AbortSignal` passed to `run()` callbacks. */
  readonly signal: AbortSignal;
  /**
   * Starts `work(group.signal)` and tracks it until settled.
   *
   * @param work Task callback receiving the group's `AbortSignal`.
   * @returns Promise resolving with the task result.
   * @throws `TaskGroupClosedError` when the group has already been disposed.
   */
  run<ValueType>(work: (signal: AbortSignal) => Promise<ValueType> | ValueType): Promise<ValueType>;
  /**
   * Tracks an existing promise until settled and returns it.
   *
   * @param promise Existing promise to observe until settlement.
   * @returns The same `promise` instance.
   * @throws `TaskGroupClosedError` when the group has already been disposed.
   */
  track<ValueType>(promise: Readonly<Promise<ValueType>>): Promise<ValueType>;
  /**
   * Aborts `group.signal` with `reason`.
   *
   * @param reason Optional abort reason.
   */
  abort(reason?: unknown): void;
  /**
   * Waits until all tracked tasks settle and rethrows the first error unless `onError` is set.
   *
   * @param options Optional cancellation signal for the wait.
   * @returns Promise resolving once all tracked tasks have settled.
   */
  drain(options?: TaskGroupDrainOptions): Promise<void>;
}

interface TaskGroupState {
  readonly abortScope: AbortScope;
  readonly failFast: boolean;
  readonly onError: ((error: unknown) => void) | undefined;
  readonly idleWaiters: (() => void)[];
  activeCount: number;
  isClosed: boolean;
  hasFailure: boolean;
  firstError: unknown;
}

interface TaskGroupTracker {
  readonly getActiveCount: () => number;
  readonly isClosed: () => boolean;
  readonly markClosed: () => boolean;
  readonly trackPromise: <ValueType>(promise: Readonly<Promise<ValueType>>) => Promise<ValueType>;
  readonly addIdleWaiter: (resolve: () => void) => void;
  readonly removeIdleWaiter: (resolve: () => void) => void;
  readonly consumeRecordedFailure: () => void;
}

function createTaskGroupTracker(
  abortScope: Readonly<AbortScope>,
  failFast: boolean,
  onError: ((error: unknown) => void) | undefined,
): TaskGroupTracker {
  const state: TaskGroupState = {
    abortScope,
    failFast,
    onError,
    idleWaiters: [],
    activeCount: 0,
    isClosed: false,
    hasFailure: false,
    firstError: undefined,
  };

  function notifyIdleWaiters(): void {
    if (state.activeCount > 0 || state.idleWaiters.length === 0) {
      return;
    }
    const waiters = state.idleWaiters.splice(0);
    for (const resolve of waiters) {
      resolve();
    }
  }

  function recordTaskFailure(error: unknown): void {
    if (state.failFast && !state.abortScope.aborted) {
      state.abortScope.abort(error);
    }
    if (state.onError !== undefined) {
      state.onError(error);
      return;
    }
    if (!state.hasFailure) {
      state.hasFailure = true;
      state.firstError = error;
    }
  }

  async function observeTrackedPromise(promise: Readonly<Promise<unknown>>): Promise<void> {
    try {
      await promise;
    } catch (error: unknown) {
      recordTaskFailure(error);
    } finally {
      state.activeCount -= 1;
      notifyIdleWaiters();
    }
  }

  return {
    getActiveCount: () => state.activeCount,
    isClosed: () => state.isClosed,
    markClosed(): boolean {
      if (state.isClosed) {
        return false;
      }
      state.isClosed = true;
      return true;
    },
    trackPromise<ValueType>(promise: Readonly<Promise<ValueType>>): Promise<ValueType> {
      if (state.isClosed) {
        throw new TaskGroupClosedError();
      }
      state.activeCount += 1;
      void observeTrackedPromise(promise);
      return promise;
    },
    addIdleWaiter(resolve: () => void): void {
      state.idleWaiters.push(resolve);
    },
    removeIdleWaiter(resolve: () => void): void {
      removeItem(state.idleWaiters, resolve);
    },
    consumeRecordedFailure(): void {
      if (!state.hasFailure) {
        return;
      }
      const error = state.firstError;
      state.hasFailure = false;
      state.firstError = undefined;
      throw error;
    },
  };
}

async function drainTaskGroup(
  tracker: TaskGroupTracker,
  drainOptions: TaskGroupDrainOptions | undefined,
): Promise<void> {
  const signal = drainOptions?.signal;
  if (signal?.aborted === true) {
    throw getAbortReason(signal);
  }

  if (tracker.getActiveCount() > 0) {
    const deferred = Promise.withResolvers<void>();
    tracker.addIdleWaiter(deferred.resolve);
    if (signal === undefined) {
      await deferred.promise;
    } else {
      using drainScope = createAbortScope({ signal });
      await drainScope.race(deferred.promise, {
        onAbort() {
          tracker.removeIdleWaiter(deferred.resolve);
        },
      });
    }
  }

  tracker.consumeRecordedFailure();
}

/**
 * Creates a `TaskGroup` for tracking and draining concurrent asynchronous
 * tasks with optional `failFast` sibling cancellation and `AsyncDisposable`
 * cleanup.
 *
 * @param options Optional parent `AbortSignal`, `failFast` flag, and `onError` handler.
 * @returns A new `TaskGroup` instance.
 *
 * @example
 * ```ts
 * import { createTaskGroup } from "ttunlov:async/group";
 *
 * await using group = createTaskGroup({ failFast: true });
 * group.run(async (signal) => {
 *   signal.throwIfAborted();
 *   await Promise.resolve();
 * });
 * ```
 */
export function createTaskGroup(options?: TaskGroupOptions): TaskGroup {
  const abortScope = createAbortScope({ signal: options?.signal });
  const tracker = createTaskGroupTracker(abortScope, options?.failFast ?? false, options?.onError);

  return {
    get size(): number {
      return tracker.getActiveCount();
    },
    get disposed(): boolean {
      return tracker.isClosed();
    },
    get signal(): AbortSignal {
      return abortScope.signal;
    },
    run<ValueType>(
      work: (signal: AbortSignal) => Promise<ValueType> | ValueType,
    ): Promise<ValueType> {
      if (tracker.isClosed()) {
        throw new TaskGroupClosedError();
      }
      const taskPromise = Promise.resolve().then(() => work(abortScope.signal));
      return tracker.trackPromise(taskPromise);
    },
    track<ValueType>(promise: Readonly<Promise<ValueType>>): Promise<ValueType> {
      return tracker.trackPromise(promise);
    },
    abort(reason?: unknown): void {
      abortScope.abort(reason);
    },
    drain(drainOptions?: TaskGroupDrainOptions): Promise<void> {
      return drainTaskGroup(tracker, drainOptions);
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (!tracker.markClosed()) {
        return;
      }
      try {
        await drainTaskGroup(tracker, undefined);
      } finally {
        abortScope[Symbol.dispose]();
      }
    },
  };
}
