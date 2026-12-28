/**
 * `ttunlov:io/keyvalues`: String key-value storage backed by either the
 * persistent host storage bridge or an isolated in-memory `Map`.
 */
import type { Disposable } from "ttunlov:shared/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_web_storage_bridge: __TtunlovHostChannelBridge;

/**
 * Change notification payload emitted by `KeyValueStore.onChange()`.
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
 */
export interface KeyValueStoreOptions {
  /** Optional prefix namespace isolating keys inside the persistent backing store. */
  readonly namespace?: string;
}

/**
 * Synchronous string key-value store with iteration and change subscriptions.
 */
export interface KeyValueStore {
  /** Number of entries currently stored in this store or namespace. */
  readonly size: number;
  /** Removes all entries from this store or namespace. */
  clear(): void;
  /** Removes `key` if present and returns `true` when an entry was deleted. */
  delete(key: string): boolean;
  /** Returns all `[key, value]` pairs currently stored. */
  entries(): [string, string][];
  /** Returns the string value stored under `key`, or `null` when absent. */
  get(key: string): string | null;
  /** Returns `true` when an entry exists for `key`. */
  has(key: string): boolean;
  /** Returns the key at `index`, or `null` when out of range. */
  key(index: number): string | null;
  /** Returns all keys currently stored in this store or namespace. */
  keys(): string[];
  /** Subscribes `listener` to mutations performed on this store instance. */
  onChange(listener: (change: KeyValueChange) => void): Disposable;
  /** Writes `value` under `key`, overwriting any existing entry. */
  set(key: string, value: string): void;
  /** Iterates over all `[key, value]` entries in the store. */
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
 * Creates a pure-TypeScript, browser-portable in-memory `KeyValueStore`.
 *
 * @returns Newly created in-memory key-value store.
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
    onChange(listener: (change: KeyValueChange) => void): Disposable {
      return listeners.add(listener);
    },
  };
}

/**
 * Opens a persistent native-backed `KeyValueStore` lazily bound to
 * `__ttunlov_web_storage_bridge`.
 *
 * @param options Optional namespace prefix isolating keys in the shared backing store.
 * @returns Persistent key-value store handle.
 * @supports native
 */
export function openKeyValueStore(options?: KeyValueStoreOptions): KeyValueStore {
  const namespacePrefix =
    options?.namespace !== undefined && options.namespace.length > 0 ? `${options.namespace}:` : "";
  const listeners = createListenerRegistry<(change: KeyValueChange) => void>();
  let storageChannel: __TtunlovHostChannel | null = null;

  function requireStorageChannel(): __TtunlovHostChannel {
    if (storageChannel === null) {
      // oxlint-disable-next-line no-underscore-dangle
      storageChannel = __ttunlov_create_host_channel(__ttunlov_web_storage_bridge);
    }
    return storageChannel;
  }

  function qualifyKey(key: string): string {
    return `${namespacePrefix}${String(key)}`;
  }

  function listScopedKeys(): string[] {
    const allKeys = requireStorageChannel().call<{ readonly keys: string[] }>("keys", {}).keys;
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
  }

  function readQualifiedValue(qualifiedKey: string): string | null {
    return requireStorageChannel().call<{ readonly value: string | null }>("get_item", {
      key: qualifiedKey,
    }).value;
  }

  function collectEntries(): [string, string][] {
    const pairs: [string, string][] = [];
    for (const entryKey of listScopedKeys()) {
      const storedValue = readQualifiedValue(qualifyKey(entryKey));
      if (storedValue !== null) {
        pairs.push([entryKey, storedValue]);
      }
    }
    return pairs;
  }

  return {
    get size(): number {
      if (namespacePrefix.length === 0) {
        return requireStorageChannel().call<{ readonly length: number }>("length", {}).length;
      }
      return listScopedKeys().length;
    },
    get(key: string): string | null {
      return readQualifiedValue(qualifyKey(key));
    },
    set(key: string, value: string): void {
      const normalizedKey = String(key);
      const normalizedValue = String(value);
      const qualifiedKey = qualifyKey(normalizedKey);
      const shouldNotify = listeners.size() > 0;
      const oldValue = shouldNotify ? readQualifiedValue(qualifiedKey) : null;
      requireStorageChannel().call<unknown>("set_item", {
        key: qualifiedKey,
        value: normalizedValue,
      });
      if (shouldNotify && oldValue !== normalizedValue) {
        listeners.notify({ key: normalizedKey, oldValue, newValue: normalizedValue });
      }
    },
    delete(key: string): boolean {
      const normalizedKey = String(key);
      const qualifiedKey = qualifyKey(normalizedKey);
      const oldValue = readQualifiedValue(qualifiedKey);
      if (oldValue === null) {
        return false;
      }
      requireStorageChannel().call<unknown>("remove_item", {
        key: qualifiedKey,
      });
      if (listeners.size() > 0) {
        listeners.notify({ key: normalizedKey, oldValue, newValue: null });
      }
      return true;
    },
    has(key: string): boolean {
      return readQualifiedValue(qualifyKey(key)) !== null;
    },
    clear(): void {
      if (namespacePrefix.length === 0) {
        requireStorageChannel().call<unknown>("clear", {});
      } else {
        for (const entryKey of listScopedKeys()) {
          requireStorageChannel().call<unknown>("remove_item", {
            key: qualifyKey(entryKey),
          });
        }
      }
      if (listeners.size() > 0) {
        listeners.notify({ key: null, oldValue: null, newValue: null });
      }
    },
    key(index: number): string | null {
      const normalizedIndex = normalizeKeyIndex(index);
      if (normalizedIndex === null) {
        return null;
      }
      if (namespacePrefix.length === 0) {
        return requireStorageChannel().call<{ readonly key: string | null }>("key", {
          index: normalizedIndex,
        }).key;
      }
      const entryKey = listScopedKeys()[normalizedIndex];
      return entryKey === undefined ? null : entryKey;
    },
    keys(): string[] {
      return listScopedKeys();
    },
    entries(): [string, string][] {
      return collectEntries();
    },
    [Symbol.iterator](): IterableIterator<[string, string]> {
      return collectEntries()[Symbol.iterator]();
    },
    onChange(listener: (change: KeyValueChange) => void): Disposable {
      return listeners.add(listener);
    },
  };
}
