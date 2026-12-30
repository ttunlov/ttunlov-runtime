/**
 * `ttunlov:async/locks`: Coordinates cross-context cooperative locking with
 * `string` and `symbol` lock names.
 *
 * @module
 *
 * @example
 * ```ts
 * import { queryLocks, withLock } from "ttunlov:async/locks";
 *
 * await withLock("cache-sync", async (lock) => {
 *   const snapshot = await queryLocks();
 *   console.log(lock?.mode, snapshot.held.length);
 * });
 * ```
 */

export { queryLocks, withLock } from "ttunlov:async/_locks/operations";
export { LOCK_MODES } from "ttunlov:async/_locks/types";
export type {
  AcquireLockOptions,
  LockHandle,
  LockInfo,
  LockMode,
  LockName,
  LockSnapshot,
} from "ttunlov:async/_locks/types";
