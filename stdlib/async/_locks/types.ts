/**
 * Shared internal lock mode constants, handle/option/snapshot types for `navigator.locks`, and native response shapes.
 *
 * @module ttunlov:async/_locks/types
 * @internal
 */

/**
 * Valid lock acquisition mode constants.
 */
export const LOCK_MODES: {
  /** Exclusive lock mode allowing a single holder at a time. */
  readonly exclusive: "exclusive";
  /** Shared lock mode allowing multiple concurrent shared holders. */
  readonly shared: "shared";
} = {
  exclusive: "exclusive",
  shared: "shared",
} as const;

/**
 * Lock acquisition mode (`"exclusive"` or `"shared"`).
 */
export type LockMode = (typeof LOCK_MODES)[keyof typeof LOCK_MODES];

/**
 * Identifier for a lock. Plain strings share the same namespace as
 * `navigator.locks`, while symbols do not collide with ordinary string names.
 */
export type LockName = string | symbol;

/**
 * Immutable handle describing a granted lock.
 */
export interface LockHandle {
  /** Granted acquisition mode. */
  readonly mode: LockMode;
  /** Original lock name (`string` or `symbol`). */
  readonly name: LockName;
}

/**
 * Optional configuration controlling how `withLock()` acquires a lock.
 */
export interface AcquireLockOptions {
  /**
   * When `true`, invokes the callback immediately with `null` if the lock
   * cannot be granted right away. Cannot be combined with `steal`.
   */
  readonly ifAvailable?: boolean;
  /**
   * Acquisition mode (`"exclusive"` or `"shared"`).
   *
   * @default `LOCK_MODES.exclusive`
   */
  readonly mode?: LockMode;
  /**
   * Optional `AbortSignal` that aborts the request before the lock is granted.
   */
  readonly signal?: AbortSignal;
  /**
   * When `true`, breaks any existing locks with the same name and grants the
   * lock to this request immediately. Cannot be combined with `ifAvailable`.
   */
  readonly steal?: boolean;
}

/**
 * Metadata describing a single held or pending lock request.
 */
export interface LockInfo {
  /** Identifier of the runtime client holding or requesting the lock. */
  readonly clientId: string;
  /** Requested or granted lock mode. */
  readonly mode: LockMode;
  /** Original lock name (`string` or `symbol`). */
  readonly name: LockName;
}

/**
 * Point-in-time snapshot of held and pending locks returned by `queryLocks()`.
 */
export interface LockSnapshot {
  /** Locks currently held by any client. */
  readonly held: readonly LockInfo[];
  /** Lock requests currently waiting to be granted. */
  readonly pending: readonly LockInfo[];
}

/**
 * Native bridge response for lock request and poll operations.
 */
export interface NativeLockResponse {
  readonly lockId?: number;
  readonly mode?: LockMode;
  readonly name?: string;
  readonly requestId?: number;
  readonly status: "granted" | "unavailable" | "pending" | "aborted";
}

/**
 * Native bridge metadata entry describing a single held or pending lock.
 */
export interface NativeLockInfo {
  readonly clientId: string;
  readonly mode: LockMode;
  readonly name: string;
}

/**
 * Native bridge response for lock snapshot queries.
 */
export interface NativeLockSnapshot {
  readonly held: readonly NativeLockInfo[];
  readonly pending: readonly NativeLockInfo[];
}
