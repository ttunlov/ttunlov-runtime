/**
 * `ttunlov:async/mutex`: Cooperative mutual exclusion locks (`createMutex`)
 * issuing `Disposable` guards with FIFO queueing, `AbortSignal` cancellation,
 * and optional cross-context coordination by `string` or `symbol` name.
 *
 * @module
 */
import type { AbortOptions } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import { acquireLockGuard, tryAcquireLockGuard } from "ttunlov:async/_locks/operations";
import { LOCK_MODES } from "ttunlov:async/_locks/types";

/**
 * Per-operation cancellation options for `Mutex.lock()`.
 *
 * @example
 * ```ts
 * import type { MutexLockOptions } from "ttunlov:async/mutex";
 *
 * const controller = new AbortController();
 * const options: MutexLockOptions = { signal: controller.signal };
 * console.log(options.signal?.aborted);
 * ```
 */
export type MutexLockOptions = AbortOptions;

/**
 * Cooperative mutual exclusion lock issuing `Disposable` exclusive guards.
 *
 * @example
 * ```ts
 * import { createMutex } from "ttunlov:async/mutex";
 *
 * const mutex = createMutex();
 * using guard = await mutex.lock();
 * console.log(guard.disposed);
 * ```
 */
export interface Mutex {
  /** Lock identifier (`string` or `symbol`), auto-generated as a unique `Symbol()` when omitted. */
  readonly name: string | symbol;
  /**
   * Acquires exclusive access in FIFO order and releases it when the returned guard is disposed.
   *
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with a `Disposable` lock guard.
   * @throws `DOMException` (`"AbortError"`) or the signal's abort reason when `options.signal` is already aborted or aborts while waiting.
   */
  lock(options?: MutexLockOptions): Promise<Disposable>;
  /**
   * Synchronously acquires exclusive access if uncontended.
   *
   * @returns A `Disposable` lock guard, or `null` when the mutex is currently held.
   */
  tryLock(): Disposable | null;
}

/**
 * Creates a cooperative `Mutex` for exclusive critical sections.
 *
 * When `name` is omitted, a unique local `Symbol()` is generated for in-process
 * coordination. Passing a `string` or registered `Symbol.for(...)` coordinates
 * across worker threads and child processes. Plain string names also share the
 * same lock namespace as `navigator.locks`.
 *
 * @param name Optional `string` or `symbol` lock identifier.
 * @returns A new `Mutex` instance.
 * @supports native
 *
 * @example
 * ```ts
 * import { createMutex } from "ttunlov:async/mutex";
 *
 * const cacheMutex = createMutex("cache-sync");
 * using guard = await cacheMutex.lock();
 * console.log(cacheMutex.name, guard.disposed);
 * ```
 */
export function createMutex(name?: string | symbol): Mutex {
  const resolvedName: string | symbol = name ?? Symbol("ttunlov.async.mutex");

  return {
    get name(): string | symbol {
      return resolvedName;
    },
    lock(options?: MutexLockOptions): Promise<Disposable> {
      return acquireLockGuard(resolvedName, LOCK_MODES.exclusive, options);
    },
    tryLock(): Disposable | null {
      return tryAcquireLockGuard(resolvedName, LOCK_MODES.exclusive);
    },
  };
}
