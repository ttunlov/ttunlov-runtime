/**
 * Persistent `localStorage` and ephemeral in-memory `sessionStorage` implementing `Storage`.
 *
 * @module globalThis/storage
 * @category Globals
 */

/** Key/value store mapping string keys to string values. */
declare class Storage {
  /** Number of stored key/value pairs. */
  readonly length: number;
  [key: string]: unknown;

  /** Removes all keys from the storage area. */
  clear(): void;
  /**
   * Returns the value associated with `key`, or `null` if the key does not exist.
   *
   * @param key Key name to look up.
   * @returns Stored value, or `null` if absent.
   */
  getItem(key: string): string | null;
  /**
   * Returns the key name at zero-based `index`, or `null` if `index` is out of bounds.
   *
   * @param index Zero-based key index.
   * @returns Key name, or `null` if out of bounds.
   */
  key(index: number): string | null;
  /**
   * Removes `key` and its value if present.
   *
   * @param key Key name to remove.
   */
  removeItem(key: string): void;
  /**
   * Stores `value` under `key`, replacing any existing value.
   *
   * @param key Key name to store.
   * @param value String value to associate with `key`.
   * @throws `DOMException` When the storage quota is exceeded or disk persistence fails (`"QuotaExceededError"`).
   */
  setItem(key: string, value: string): void;
}

/**
 * Persistent `Storage` backed atomically on disk inside the project's `data` directory.
 * Data survives application restarts, and updates propagate across worker threads and
 * child processes via `"storage"` events on `globalThis`.
 *
 * @example
 * ```ts
 * globalThis.addEventListener("storage", (event: Event) => {
 *   const storageEvent = event as StorageEvent;
 *   console.log(
 *     `Storage updated: key=${storageEvent.key ?? "(cleared)"} old=${storageEvent.oldValue ?? "null"} new=${storageEvent.newValue ?? "null"}`,
 *   );
 * });
 *
 * localStorage.setItem("theme", "dark");
 * localStorage.setItem("sidebarWidth", "280");
 *
 * for (let i = 0; i < localStorage.length; i += 1) {
 *   const k = localStorage.key(i);
 *   if (k !== null) {
 *     console.log(`${k} = ${localStorage.getItem(k) ?? ""}`);
 *   }
 * }
 *
 * localStorage.removeItem("sidebarWidth");
 * ```
 */
declare const localStorage: Storage;

/**
 * Ephemeral in-memory `Storage` scoped to the lifetime of the current process.
 * Cleared automatically when the process exits.
 *
 * @example
 * ```ts
 * sessionStorage.setItem("sessionToken", crypto.randomUUID());
 * console.log(`Active session entries: ${sessionStorage.length}`);
 * sessionStorage.clear();
 * ```
 */
declare const sessionStorage: Storage;
