/**
 * `ttunlov:async/semaphore`: Counting semaphores (`createSemaphore`) issuing
 * `Disposable` permits with FIFO queueing and `AbortSignal` cancellation.
 *
 * @module
 */
import type { AbortOptions } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import { removeItem, validatePositiveInteger } from "ttunlov:async/_internal";
import { createAbortScope, getAbortReason } from "ttunlov:async/abort";

/**
 * Per-operation cancellation options for `Semaphore.acquire()`.
 *
 * @example
 * ```ts
 * import type { SemaphoreAcquireOptions } from "ttunlov:async/semaphore";
 *
 * const controller = new AbortController();
 * const options: SemaphoreAcquireOptions = { signal: controller.signal };
 * ```
 */
export type SemaphoreAcquireOptions = AbortOptions;

/**
 * Counting semaphore issuing `Disposable` permits for bounded resource access.
 *
 * @example
 * ```ts
 * import { createSemaphore } from "ttunlov:async/semaphore";
 *
 * const semaphore = createSemaphore(2);
 * using permit = semaphore.tryAcquire();
 * console.log(permit !== null);
 * ```
 */
export interface Semaphore {
  /** Maximum number of permits configured for this semaphore. */
  readonly capacity: number;
  /** Number of permits currently available for immediate acquisition. */
  readonly available: number;
  /** Number of callers currently waiting in `acquire()`. */
  readonly pendingCount: number;
  /**
   * Acquires one permit in FIFO order and releases it when the returned handle is disposed.
   *
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with a `Disposable` permit handle.
   */
  acquire(options?: SemaphoreAcquireOptions | undefined): Promise<Disposable>;
  /**
   * Synchronously acquires a permit if available.
   *
   * @returns A `Disposable` permit handle, or `null` when no permit is available.
   */
  tryAcquire(): Disposable | null;
}

interface SemaphoreState {
  readonly capacity: number;
  readonly waiters: ((permit: Disposable) => void)[];
  available: number;
}

function createPermit(state: SemaphoreState): Disposable {
  let isDisposed = false;

  return {
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      const nextWaiter = state.waiters.shift();
      if (nextWaiter !== undefined) {
        nextWaiter(createPermit(state));
        return;
      }
      state.available += 1;
    },
  };
}

/**
 * Creates a counting `Semaphore` with `capacity` permits.
 *
 * @param capacity Positive integer number of permits.
 * @returns A new `Semaphore` instance.
 * @throws `RangeError` when `capacity` is not a positive integer.
 *
 * @example
 * ```ts
 * import { createSemaphore } from "ttunlov:async/semaphore";
 *
 * const semaphore = createSemaphore(4);
 * using permit = await semaphore.acquire();
 * console.log(permit.disposed);
 * ```
 */
export function createSemaphore(capacity: number): Semaphore {
  validatePositiveInteger("capacity", capacity);

  const state: SemaphoreState = {
    capacity,
    waiters: [],
    available: capacity,
  };

  return {
    get capacity(): number {
      return state.capacity;
    },
    get available(): number {
      return state.available;
    },
    get pendingCount(): number {
      return state.waiters.length;
    },
    tryAcquire(): Disposable | null {
      if (state.available <= 0) {
        return null;
      }
      state.available -= 1;
      return createPermit(state);
    },
    async acquire(options?: SemaphoreAcquireOptions | undefined): Promise<Disposable> {
      const signal = options?.signal;
      if (signal?.aborted) {
        throw getAbortReason(signal);
      }

      if (state.available > 0) {
        state.available -= 1;
        return createPermit(state);
      }

      const deferred = Promise.withResolvers<Disposable>();
      state.waiters.push(deferred.resolve);

      if (signal === undefined) {
        return await deferred.promise;
      }

      using acquireScope = createAbortScope({ signal });
      return await acquireScope.race(deferred.promise, {
        onAbort() {
          removeItem(state.waiters, deferred.resolve);
        },
        onLateResolve(permit) {
          permit[Symbol.dispose]();
        },
      });
    },
  };
}
