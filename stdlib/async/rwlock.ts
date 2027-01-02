/**
 * `ttunlov:async/rwlock`: Cooperative reader-writer locks (`createRWLock`)
 * allowing concurrent readers or a single exclusive writer, issuing
 * `Disposable` guards with FIFO queueing, `AbortSignal` cancellation, and
 * optional cross-context coordination by `string` or `symbol` name.
 *
 * @module
 */
import type { AbortOptions } from "ttunlov:async/abort";
import type { Disposable } from "ttunlov:shared/types";
import { acquireLockGuard, tryAcquireLockGuard } from "ttunlov:async/_locks/operations";
import { LOCK_MODES } from "ttunlov:async/_locks/types";

/**
 * Per-operation cancellation options for `RWLock.read()`.
 *
 * @example
 * ```ts
 * import type { RWLockReadOptions } from "ttunlov:async/rwlock";
 *
 * const controller = new AbortController();
 * const options: RWLockReadOptions = { signal: controller.signal };
 * console.log(options.signal?.aborted);
 * ```
 */
export type RWLockReadOptions = AbortOptions;

/**
 * Per-operation cancellation options for `RWLock.write()`.
 *
 * @example
 * ```ts
 * import type { RWLockWriteOptions } from "ttunlov:async/rwlock";
 *
 * const controller = new AbortController();
 * const options: RWLockWriteOptions = { signal: controller.signal };
 * console.log(options.signal?.aborted);
 * ```
 */
export type RWLockWriteOptions = AbortOptions;

/**
 * Cooperative reader-writer lock issuing shared read guards and exclusive write guards.
 *
 * @example
 * ```ts
 * import { createRWLock } from "ttunlov:async/rwlock";
 *
 * const rwlock = createRWLock();
 * using readGuard = await rwlock.read();
 * console.log(readGuard.disposed);
 * ```
 */
export interface RWLock {
  /** Lock identifier (`string` or `symbol`), auto-generated as a unique `Symbol()` when omitted. */
  readonly name: string | symbol;
  /**
   * Acquires shared read access in FIFO order and releases it when the returned guard is disposed.
   *
   * Multiple readers may hold the lock concurrently while no writer holds or waits ahead of them.
   *
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with a `Disposable` read guard.
   * @throws `DOMException` (`"AbortError"`) or the signal's abort reason when `options.signal` is already aborted or aborts while waiting.
   */
  read(options?: RWLockReadOptions): Promise<Disposable>;
  /**
   * Synchronously acquires shared read access if no writer holds the lock or is queued ahead.
   *
   * @returns A `Disposable` read guard, or `null` when a writer holds or is waiting for the lock.
   */
  tryRead(): Disposable | null;
  /**
   * Acquires exclusive write access in FIFO order and releases it when the returned guard is disposed.
   *
   * @param options Optional per-call cancellation signal.
   * @returns Promise resolving with a `Disposable` write guard.
   * @throws `DOMException` (`"AbortError"`) or the signal's abort reason when `options.signal` is already aborted or aborts while waiting.
   */
  write(options?: RWLockWriteOptions): Promise<Disposable>;
  /**
   * Synchronously acquires exclusive write access if no reader or writer holds the lock.
   *
   * @returns A `Disposable` write guard, or `null` when the lock is currently held.
   */
  tryWrite(): Disposable | null;
}

/**
 * Creates a cooperative `RWLock` allowing concurrent shared readers or a single
 * exclusive writer.
 *
 * When `name` is omitted, a unique local `Symbol()` is generated for in-process
 * coordination. Passing a `string` or registered `Symbol.for(...)` coordinates
 * across worker threads and child processes. Plain string names also share the
 * same lock namespace as `navigator.locks`.
 *
 * @param name Optional `string` or `symbol` lock identifier.
 * @returns A new `RWLock` instance.
 * @supports native
 *
 * @example
 * ```ts
 * import { createRWLock } from "ttunlov:async/rwlock";
 *
 * const indexLock = createRWLock("search-index");
 * using writeGuard = await indexLock.write();
 * console.log(indexLock.name, writeGuard.disposed);
 * ```
 */
export function createRWLock(name?: string | symbol): RWLock {
  const resolvedName: string | symbol = name ?? Symbol("ttunlov.async.rwlock");

  return {
    get name(): string | symbol {
      return resolvedName;
    },
    read(options?: RWLockReadOptions): Promise<Disposable> {
      return acquireLockGuard(resolvedName, LOCK_MODES.shared, options);
    },
    tryRead(): Disposable | null {
      return tryAcquireLockGuard(resolvedName, LOCK_MODES.shared);
    },
    write(options?: RWLockWriteOptions): Promise<Disposable> {
      return acquireLockGuard(resolvedName, LOCK_MODES.exclusive, options);
    },
    tryWrite(): Disposable | null {
      return tryAcquireLockGuard(resolvedName, LOCK_MODES.exclusive);
    },
  };
}
