/**
 * `ttunlov:io/keyvalues`: Provides persistent and in-memory string key-value storage.
 */
import type { Disposable } from "ttunlov:shared/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_io_keyvalues_bridge: __TtunlovHostChannelBridge;

/**
 * Change notification payload emitted by `KeyValueStore.onChange()`.
 *
 * @example
 * ```ts
 * import type { KeyValueChange } from "ttunlov:io/keyvalues";
 * import { createMemoryKeyValueStore } from "ttunlov:io/keyvalues";
 *
 * const store = createMemoryKeyValueStore();
 * using subscription = store.onChange((change: KeyValueChange) => {
 *   console.log(change.key, change.oldValue, change.newValue);
 * });
 * store.set("theme", "dark");
 * console.log(`Active: ${!subscription.disposed}`);
 * ```
 */
export interface KeyValueChange {
  /** Modified key name, or `null` when the entire store was cleared. */
  readonly key: string | null;
  /** Newly written value, or `null` for deletions and clears. */
  readonly newValue: string | null;
  /** Previous value before the mutation, or `null` for insertions and clears. */
  readonly oldValue: string | null;
}

/**
 * Configuration options accepted by `openKeyValueStore()`.
 *
 * @example
 * ```ts
 * import type { KeyValueStoreOptions } from "ttunlov:io/keyvalues";
 * import { openKeyValueStore } from "ttunlov:io/keyvalues";
 *
 * const options: KeyValueStoreOptions = { namespace: "preferences" };
 * const store = openKeyValueStore(options);
 * store.set("locale", "en");
 * ```
 */
export interface KeyValueStoreOptions {
  /**
   * Optional prefix namespace isolating keys inside the persistent store.
   *
   * @default `undefined`
   */
  readonly namespace?: string;
}

/**
 * Synchronous string key-value store with iteration and change subscriptions.
 *
 * @example
 * ```ts
 * import type { KeyValueStore } from "ttunlov:io/keyvalues";
 * import { createMemoryKeyValueStore } from "ttunlov:io/keyvalues";
 *
 * const store: KeyValueStore = createMemoryKeyValueStore();
 * store.set("mode", "compact");
 * console.log(store.get("mode"), store.size);
 * ```
 */
export interface KeyValueStore {
  /** Number of entries currently stored in this store or namespace. */
  readonly size: number;
  /** Removes all entries from this store or namespace. */
  clear(): void;
  /**
   * Removes `key` if present.
   *
   * @param key Entry key to remove.
   * @returns `true` when an entry was deleted, otherwise `false`.
   */
  delete(key: string): boolean;
  /**
   * Lists all stored key-value pairs.
   *
   * @returns Array of `[key, value]` pairs currently stored.
   */
  entries(): [string, string][];
  /**
   * Reads the string value stored under `key`.
   *
   * @param key Entry key to look up.
   * @returns Stored string value, or `null` when absent.
   */
  get(key: string): string | null;
  /**
   * Checks whether an entry exists for `key`.
   *
   * @param key Entry key to check.
   * @returns `true` when an entry exists for `key`.
   */
  has(key: string): boolean;
  /**
   * Looks up the key at a zero-based index.
   *
   * @param index Zero-based key index.
   * @returns Key at `index`, or `null` when out of range.
   */
  key(index: number): string | null;
  /**
   * Lists all keys in this store or namespace.
   *
   * @returns Array of stored key names.
   */
  keys(): string[];
  /**
   * Subscribes `listener` to mutations performed on this store instance.
   *
   * @param listener Callback invoked with each mutation payload.
   * @returns `Disposable` subscription handle.
   */
  onChange(listener: (change: KeyValueChange) => void): Disposable;
  /**
   * Writes `value` under `key`, overwriting any existing entry.
   *
   * @param key Entry key to write.
   * @param value String value to store.
   */
  set(key: string, value: string): void;
  /**
   * Iterates over all `[key, value]` entries in the store.
   *
   * @returns Iterator yielding `[key, value]` pairs.
   */
  [Symbol.iterator](): IterableIterator<[string, string]>;
}

function normalizeKeyIndex(index: number): number | null {
  const normalizedIndex = Math.trunc(Number(index));
  if (normalizedIndex < 0 || Number.isNaN(normalizedIndex)) {
    return null;
  }
  return normalizedIndex;
}

/**
 * Creates an isolated in-memory `KeyValueStore`.
 *
 * @returns Newly created in-memory key-value store.
 *
 * @example
 * ```ts
 * import { createMemoryKeyValueStore } from "ttunlov:io/keyvalues";
 *
 * const store = createMemoryKeyValueStore();
 * store.set("draft", "hello");
 * console.log(store.get("draft"));
 * ```
 */
export function createMemoryKeyValueStore(): KeyValueStore {
  const entriesMap = new Map<string, string>();
  const listeners = createListenerRegistry<(change: KeyValueChange) => void>();

  return {
    get size(): number {
      return entriesMap.size;
    },
    get(key: string): string | null {
      const storedValue = entriesMap.get(String(key));
      return storedValue === undefined ? null : storedValue;
    },
    set(key: string, value: string): void {
      const normalizedKey = String(key);
      const normalizedValue = String(value);
      const previousValue = entriesMap.get(normalizedKey);
      const oldValue = previousValue === undefined ? null : previousValue;
      entriesMap.set(normalizedKey, normalizedValue);
      if (oldValue !== normalizedValue && listeners.size() > 0) {
        listeners.notify({ key: normalizedKey, oldValue, newValue: normalizedValue });
      }
    },
    delete(key: string): boolean {
      const normalizedKey = String(key);
      const previousValue = entriesMap.get(normalizedKey);
      if (previousValue === undefined) {
        return false;
      }
      entriesMap.delete(normalizedKey);
      if (listeners.size() > 0) {
        listeners.notify({ key: normalizedKey, oldValue: previousValue, newValue: null });
      }
      return true;
    },
    has(key: string): boolean {
      return entriesMap.has(String(key));
    },
    clear(): void {
      if (entriesMap.size === 0) {
        return;
      }
      entriesMap.clear();
      if (listeners.size() > 0) {
        listeners.notify({ key: null, oldValue: null, newValue: null });
      }
    },
    key(index: number): string | null {
      const normalizedIndex = normalizeKeyIndex(index);
      if (normalizedIndex === null) {
        return null;
      }
      let currentIndex = 0;
      for (const entryKey of entriesMap.keys()) {
        if (currentIndex === normalizedIndex) {
          return entryKey;
        }
        currentIndex += 1;
      }
      return null;
    },
    keys(): string[] {
      return Array.from(entriesMap.keys());
    },
    entries(): [string, string][] {
      return Array.from(entriesMap.entries());
    },
    [Symbol.iterator](): IterableIterator<[string, string]> {
      return entriesMap.entries();
    },
    onChange: listeners.add,
  };
}

interface KeyValueStoreContext {
  readonly listeners: ReturnType<typeof createListenerRegistry<(change: KeyValueChange) => void>>;
  readonly namespacePrefix: string;
  storageChannel: __TtunlovHostChannel | null;
}

function requireStoreChannel(context: KeyValueStoreContext): __TtunlovHostChannel {
  if (context.storageChannel === null) {
    context.storageChannel = $ttunlov_create_host_channel($ttunlov_io_keyvalues_bridge);
  }
  return context.storageChannel;
}

function qualifyStoreKey(context: KeyValueStoreContext, key: string): string {
  return `${context.namespacePrefix}${String(key)}`;
}

function listScopedStoreKeys(context: KeyValueStoreContext): string[] {
  const allKeys = requireStoreChannel(context).call<{ readonly keys: string[] }>("keys", {}).keys;
  if (context.namespacePrefix.length === 0) {
    return allKeys.slice();
  }
  const scopedKeys: string[] = [];
  for (const storedKey of allKeys) {
    if (storedKey.startsWith(context.namespacePrefix)) {
      scopedKeys.push(storedKey.slice(context.namespacePrefix.length));
    }
  }
  return scopedKeys;
}

function readQualifiedStoreValue(
  context: KeyValueStoreContext,
  qualifiedKey: string,
): string | null {
  return requireStoreChannel(context).call<{ readonly value: string | null }>("get_item", {
    key: qualifiedKey,
  }).value;
}

function collectStoreEntries(context: KeyValueStoreContext): [string, string][] {
  const pairs: [string, string][] = [];
  for (const entryKey of listScopedStoreKeys(context)) {
    const storedValue = readQualifiedStoreValue(context, qualifyStoreKey(context, entryKey));
    if (storedValue !== null) {
      pairs.push([entryKey, storedValue]);
    }
  }
  return pairs;
}

/**
 * Opens a persistent `KeyValueStore` for reading and writing string entries.
 *
 * @param options Optional namespace prefix isolating keys in the shared store.
 * @returns Persistent key-value store handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { openKeyValueStore } from "ttunlov:io/keyvalues";
 *
 * const preferences = openKeyValueStore({ namespace: "preferences" });
 * preferences.set("theme", "dark");
 * console.log(preferences.get("theme"));
 * ```
 */
export function openKeyValueStore(options?: KeyValueStoreOptions): KeyValueStore {
  const context: KeyValueStoreContext = {
    listeners: createListenerRegistry<(change: KeyValueChange) => void>(),
    namespacePrefix:
      options?.namespace !== undefined && options.namespace.length > 0
        ? `${options.namespace}:`
        : "",
    storageChannel: null,
  };

  return {
    get size(): number {
      if (context.namespacePrefix.length === 0) {
        return requireStoreChannel(context).call<{ readonly length: number }>("length", {}).length;
      }
      return listScopedStoreKeys(context).length;
    },
    get(key: string): string | null {
      return readQualifiedStoreValue(context, qualifyStoreKey(context, key));
    },
    set(key: string, value: string): void {
      const normalizedKey = String(key);
      const normalizedValue = String(value);
      const qualifiedKey = qualifyStoreKey(context, normalizedKey);
      const shouldNotify = context.listeners.size() > 0;
      const oldValue = shouldNotify ? readQualifiedStoreValue(context, qualifiedKey) : null;
      requireStoreChannel(context).call<unknown>("set_item", {
        key: qualifiedKey,
        value: normalizedValue,
      });
      if (shouldNotify && oldValue !== normalizedValue) {
        context.listeners.notify({ key: normalizedKey, oldValue, newValue: normalizedValue });
      }
    },
    delete(key: string): boolean {
      const normalizedKey = String(key);
      const qualifiedKey = qualifyStoreKey(context, normalizedKey);
      const oldValue = readQualifiedStoreValue(context, qualifiedKey);
      if (oldValue === null) {
        return false;
      }
      requireStoreChannel(context).call<unknown>("remove_item", {
        key: qualifiedKey,
      });
      if (context.listeners.size() > 0) {
        context.listeners.notify({ key: normalizedKey, oldValue, newValue: null });
      }
      return true;
    },
    has(key: string): boolean {
      return readQualifiedStoreValue(context, qualifyStoreKey(context, key)) !== null;
    },
    clear(): void {
      if (context.namespacePrefix.length === 0) {
        requireStoreChannel(context).call<unknown>("clear", {});
      } else {
        for (const entryKey of listScopedStoreKeys(context)) {
          requireStoreChannel(context).call<unknown>("remove_item", {
            key: qualifyStoreKey(context, entryKey),
          });
        }
      }
      if (context.listeners.size() > 0) {
        context.listeners.notify({ key: null, oldValue: null, newValue: null });
      }
    },
    key(index: number): string | null {
      const normalizedIndex = normalizeKeyIndex(index);
      if (normalizedIndex === null) {
        return null;
      }
      if (context.namespacePrefix.length === 0) {
        return requireStoreChannel(context).call<{ readonly key: string | null }>("key", {
          index: normalizedIndex,
        }).key;
      }
      const entryKey = listScopedStoreKeys(context)[normalizedIndex];
      return entryKey === undefined ? null : entryKey;
    },
    keys(): string[] {
      return listScopedStoreKeys(context);
    },
    entries(): [string, string][] {
      return collectStoreEntries(context);
    },
    [Symbol.iterator](): IterableIterator<[string, string]> {
      return collectStoreEntries(context)[Symbol.iterator]();
    },
    onChange: context.listeners.add,
  };
}
