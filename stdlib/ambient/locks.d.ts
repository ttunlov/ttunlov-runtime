/**
 * Async named exclusive and shared lock coordination on `navigator.locks`.
 *
 * @module globalThis/locks
 * @category Globals
 */

/**
 * Exclusivity mode for a Web Lock.
 *
 * @example
 * ```ts
 * const mode: LockMode = "shared";
 * await navigator.locks.request("read-index", { mode }, () => {});
 * ```
 */
type LockMode = "exclusive" | "shared";

/**
 * Callback invoked by `navigator.locks.request()` while a Web Lock is held.
 *
 * @param lock Acquired `Lock`, or `null` if `ifAvailable: true` and the lock is busy.
 * @returns Value or promise whose settlement releases the lock.
 * @example
 * ```ts
 * function onLock(lock: Lock | null): number {
 *   return lock !== null ? 1 : 0;
 * }
 *
 * const callback: LockGrantedCallback<number> = onLock;
 * console.log(await navigator.locks.request("counter", callback));
 * ```
 */
type LockGrantedCallback<T = unknown> = (lock: Lock | null) => Promise<T> | T;

/**
 * Acquired lock passed to a `LockManager.request()` callback.
 *
 * @example
 * ```ts
 * await navigator.locks.request("sync-state", (lock: Lock | null) => {
 *   if (lock !== null) {
 *     console.log(`Acquired ${lock.mode} lock "${lock.name}"`);
 *   }
 * });
 * ```
 */
interface Lock {
  /** `"exclusive"` or `"shared"`. */
  readonly mode: LockMode;
  /** Resource identifier requested for the lock. */
  readonly name: string;
}

/**
 * Held or pending lock entry in a `LockManagerSnapshot`.
 *
 * @example
 * ```ts
 * const snapshot = await navigator.locks.query();
 * const firstHeld: LockInfo | undefined = snapshot.held?.[0];
 * console.log(`First held lock: ${firstHeld?.name ?? "none"}`);
 * ```
 */
interface LockInfo {
  /** Identifier of the runtime holding or waiting on the lock. */
  readonly clientId?: string;
  /** `"exclusive"` or `"shared"`. */
  readonly mode?: LockMode;
  /** Lock resource name. */
  readonly name?: string;
}

/**
 * Snapshot returned by `navigator.locks.query()`.
 *
 * @example
 * ```ts
 * const snapshot = await navigator.locks.query();
 * console.log(`Held: ${snapshot.held?.length ?? 0}, Pending: ${snapshot.pending?.length ?? 0}`);
 * ```
 */
interface LockManagerSnapshot {
  /** Locks currently held. */
  readonly held?: readonly LockInfo[];
  /** Lock requests currently waiting. */
  readonly pending?: readonly LockInfo[];
}

/**
 * Options for `navigator.locks.request()`.
 *
 * @example
 * ```ts
 * const controller = new AbortController();
 * await navigator.locks.request(
 *   "cache-compaction",
 *   { mode: "shared", ifAvailable: true, signal: controller.signal },
 *   (lock: Lock | null) => {
 *     console.log(lock !== null ? `Granted: ${lock.mode}` : "Lock busy");
 *   },
 * );
 * ```
 */
interface LockOptions {
  /** When `true`, invokes `callback(null)` immediately if the lock cannot be granted without waiting. */
  readonly ifAvailable?: boolean;
  /** `"exclusive"` (default) or `"shared"`. */
  readonly mode?: LockMode;
  /** Aborts the pending lock request if triggered before the lock is granted. */
  readonly signal?: AbortSignal;
  /** When `true`, breaks any currently held locks with the same name and grants the lock immediately. */
  readonly steal?: boolean;
}

/**
 * Coordinates async named locks across workers and child processes sharing a Project ID.
 */
interface LockManager {
  /**
   * Returns a snapshot of held and pending locks.
   *
   * @returns Promise resolving to a `LockManagerSnapshot`.
   */
  query(): Promise<LockManagerSnapshot>;
  /**
   * Requests exclusive lock `name`, runs `callback` once granted, and releases when its
   * return value or `Promise` settles.
   *
   * @param name Lock identifier string.
   * @param callback Function receiving the granted `Lock`.
   * @returns Promise resolving to the return value of `callback`.
   * @example
   * ```ts
   * const result = await navigator.locks.request(
   *   "db-write",
   *   { mode: "exclusive" },
   *   async (lock: Lock | null): Promise<string> => {
   *     if (lock === null) {
   *       return "skipped";
   *     }
   *     return `wrote under ${lock.name}`;
   *   },
   * );
   *
   * console.log(result);
   * ```
   */
  request<T>(name: string, callback: LockGrantedCallback<T>): Promise<T>;
  /**
   * Requests lock `name` with `options`, runs `callback` once granted, and releases when its
   * return value or `Promise` settles.
   *
   * @param name Lock identifier string.
   * @param options `LockOptions` (`mode`, `ifAvailable`, `steal`, `signal`).
   * @param callback Function receiving `Lock` (or `null` if `ifAvailable: true` and the lock is busy).
   * @returns Promise resolving to the return value of `callback`.
   * @throws `DOMException` When `options.signal` aborts before the lock is granted (`"AbortError"`), or for invalid option combinations such as `steal: true` with `mode: "shared"` or `ifAvailable: true` (`"NotSupportedError"`).
   */
  request<T>(name: string, options: LockOptions, callback: LockGrantedCallback<T>): Promise<T>;
}

interface Navigator {
  /** Web Locks coordinator. */
  readonly locks: LockManager;
}
