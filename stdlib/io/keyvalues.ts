/**
 * `ttunlov:io/keyvalues`: String key-value storage backed by either the
 * persistent host storage bridge or an isolated in-memory `Map`.
 */
import type { Disposable } from "ttunlov:shared/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_web_storage_bridge: __TtunlovHostChannelBridge;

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
 * `$ttunlov_web_storage_bridge`.
 *
 * @param options Optional namespace prefix isolating keys in the shared backing store.
 * @returns Persistent key-value store handle.
 * @supports native
 */
interface KeyValueStoreContext {
  readonly listeners: ReturnType<typeof createListenerRegistry<(change: KeyValueChange) => void>>;
  readonly namespacePrefix: string;
  storageChannel: __TtunlovHostChannel | null;
}

function requireStoreChannel(context: KeyValueStoreContext): __TtunlovHostChannel {
  if (context.storageChannel === null) {
    context.storageChannel = $ttunlov_create_host_channel($ttunlov_web_storage_bridge);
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
    onChange(listener: (change: KeyValueChange) => void): Disposable {
      return context.listeners.add(listener);
    },
  };
}
