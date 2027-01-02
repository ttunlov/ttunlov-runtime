/**
 * Provides persistent and in-memory string key-value storage.
 *
 * @module ttunlov:io/keyvalues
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
  const normalizedIndex = Math.trunc(index);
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
      const storedValue = entriesMap.get(key);
      return storedValue ?? null;
    },
    set(key: string, value: string): void {
      const previousValue = entriesMap.get(key);
      const oldValue = previousValue ?? null;
      entriesMap.set(key, value);
      if (oldValue !== value && listeners.size() > 0) {
        listeners.notify({ key, oldValue, newValue: value });
      }
    },
    delete(key: string): boolean {
      const previousValue = entriesMap.get(key);
      if (previousValue === undefined) {
        return false;
      }
      entriesMap.delete(key);
      if (listeners.size() > 0) {
        listeners.notify({ key, oldValue: previousValue, newValue: null });
      }
      return true;
    },
    has(key: string): boolean {
      return entriesMap.has(key);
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
    onChange: (listener) => listeners.add(listener),
  };
}

interface KeyValueStoreContext {
  readonly collectEntries: () => [string, string][];
  readonly listScopedKeys: () => string[];
  readonly listeners: ReturnType<typeof createListenerRegistry<(change: KeyValueChange) => void>>;
  readonly namespacePrefix: string;
  readonly qualifyKey: (key: string) => string;
  readonly readQualifiedValue: (qualifiedKey: string) => string | null;
  readonly requireChannel: () => __TtunlovHostChannel;
}

function createPersistentStoreContext(namespacePrefix: string): KeyValueStoreContext {
  let storageChannel: __TtunlovHostChannel | null = null;

  const requireChannel = (): __TtunlovHostChannel => {
    storageChannel ??= $ttunlov_create_host_channel($ttunlov_io_keyvalues_bridge);
    return storageChannel;
  };

  const qualifyKey = (key: string): string => `${namespacePrefix}${key}`;

  const listScopedKeys = (): string[] => {
    const allKeys = requireChannel().call<{ readonly keys: string[] }>("keys", {}).keys;
    if (namespacePrefix.length === 0) {
      return allKeys.slice();
    }
    const scopedKeys: string[] = [];
    for (const storedKey of allKeys) {
      if (storedKey.startsWith(namespacePrefix)) {
        scopedKeys.push(storedKey.slice(namespacePrefix.length));
      }
    }
    return scopedKeys;
  };

  const readQualifiedValue = (qualifiedKey: string): string | null =>
    requireChannel().call<{ readonly value: string | null }>("get_item", {
      key: qualifiedKey,
    }).value;

  const collectEntries = (): [string, string][] => {
    const pairs: [string, string][] = [];
    for (const entryKey of listScopedKeys()) {
      const storedValue = readQualifiedValue(qualifyKey(entryKey));
      if (storedValue !== null) {
        pairs.push([entryKey, storedValue]);
      }
    }
    return pairs;
  };

  return {
    collectEntries,
    listScopedKeys,
    listeners: createListenerRegistry<(change: KeyValueChange) => void>(),
    namespacePrefix,
    qualifyKey,
    readQualifiedValue,
    requireChannel,
  };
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
  const namespacePrefix =
    options?.namespace !== undefined && options.namespace.length > 0 ? `${options.namespace}:` : "";
  const context = createPersistentStoreContext(namespacePrefix);

  return {
    get size(): number {
      if (context.namespacePrefix.length === 0) {
        return context.requireChannel().call<{ readonly length: number }>("length", {}).length;
      }
      return context.listScopedKeys().length;
    },
    get(key: string): string | null {
      return context.readQualifiedValue(context.qualifyKey(key));
    },
    set(key: string, value: string): void {
      const qualifiedKey = context.qualifyKey(key);
      const shouldNotify = context.listeners.size() > 0;
      const oldValue = shouldNotify ? context.readQualifiedValue(qualifiedKey) : null;
      context.requireChannel().call("set_item", {
        key: qualifiedKey,
        value,
      });
      if (shouldNotify && oldValue !== value) {
        context.listeners.notify({ key, oldValue, newValue: value });
      }
    },
    delete(key: string): boolean {
      const qualifiedKey = context.qualifyKey(key);
      const oldValue = context.readQualifiedValue(qualifiedKey);
      if (oldValue === null) {
        return false;
      }
      context.requireChannel().call("remove_item", {
        key: qualifiedKey,
      });
      if (context.listeners.size() > 0) {
        context.listeners.notify({ key, oldValue, newValue: null });
      }
      return true;
    },
    has(key: string): boolean {
      return context.readQualifiedValue(context.qualifyKey(key)) !== null;
    },
    clear(): void {
      if (context.namespacePrefix.length === 0) {
        context.requireChannel().call("clear", {});
      } else {
        for (const entryKey of context.listScopedKeys()) {
          context.requireChannel().call("remove_item", {
            key: context.qualifyKey(entryKey),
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
        return context.requireChannel().call<{ readonly key: string | null }>("key", {
          index: normalizedIndex,
        }).key;
      }
      const entryKey = context.listScopedKeys()[normalizedIndex];
      return entryKey ?? null;
    },
    keys(): string[] {
      return context.listScopedKeys();
    },
    entries(): [string, string][] {
      return context.collectEntries();
    },
    [Symbol.iterator](): IterableIterator<[string, string]> {
      return context.collectEntries()[Symbol.iterator]();
    },
    onChange: (listener) => context.listeners.add(listener),
  };
}
