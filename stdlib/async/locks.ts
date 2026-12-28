/**
 * `ttunlov:async/locks`: Cross-context cooperative locking supporting both
 * `string` and `symbol` lock names, backed by the native Web Locks bridge.
 *
 * @module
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
