/* oxlint-disable max-classes-per-file */
/**
 * Installs `Storage`, `localStorage`, and `sessionStorage` as a thin Web Storage
 * veneer over `ttunlov:io/keyvalues`.
 *
 * @module
 * @internal
 */
import type { KeyValueStore } from "ttunlov:io/keyvalues";
import { createMemoryKeyValueStore, openKeyValueStore } from "ttunlov:io/keyvalues";

/** Native host bridge contract for Web Storage RPC calls. */
export interface WebStorageNativeBridge {
  __ttunlov_storage_event_wake?: (subscriberId: number) => void;
  web_storage_call(operation: string, payloadJSON: string): string;
}

interface StorageGlobalTarget {
  localStorage: unknown;
  sessionStorage: unknown;
  Storage: unknown;
  addEventListener?: (type: string, listener: unknown, options?: unknown) => void;
  dispatchEvent?: (event: Event) => boolean;
  removeEventListener?: (type: string, listener: unknown, options?: unknown) => void;
}

interface StorageEventRPCRecord {
  readonly key: string | null;
  readonly newValue: string | null;
  readonly oldValue: string | null;
  readonly storageArea: string;
  readonly url: string;
}

const RESERVED_STORAGE_PROPERTIES = new Set<string>([
  "length",
  "clear",
  "getItem",
  "key",
  "removeItem",
  "setItem",
  "toString",
  "valueOf",
  "constructor",
]);

const STORAGE_LISTENER_COUNT_SYMBOL = Symbol.for("ttunlov.eventTarget.listenerCount");

interface StorageEventRuntimeState {
  readonly storageHostChannel: __TtunlovHostChannel;
  storageSubscriberId: number | null;
}

class StorageImplementation {
  readonly #store: KeyValueStore;

  constructor(store: KeyValueStore) {
    this.#store = store;
  }

  clear(): void {
    this.#store.clear();
  }

  getItem(key: string): string | null {
    return this.#store.get(String(key));
  }

  key(index: number): string | null {
    return this.#store.key(index);
  }

  get length(): number {
    return this.#store.size;
  }

  ownKeys(): string[] {
    return this.#store.keys();
  }

  removeItem(key: string): void {
    this.#store.delete(String(key));
  }

  setItem(key: string, value: string): void {
    this.#store.set(String(key), String(value));
  }
}

function isDynamicStorageKey(property: string | symbol): property is string {
  return typeof property === "string" && !RESERVED_STORAGE_PROPERTIES.has(property);
}

function createStorageProxy(backingStore: StorageImplementation): Storage {
  return new Proxy(backingStore, {
    get(target, property): unknown {
      if (isDynamicStorageKey(property)) {
        const storedValue = target.getItem(property);
        return storedValue === null ? undefined : storedValue;
      }
      const member = Reflect.get(target, property, target) as unknown;
      return typeof member === "function" ? member.bind(target) : member;
    },
    set(target, property, value): boolean {
      if (!isDynamicStorageKey(property)) {
        return false;
      }
      target.setItem(property, String(value));
      return true;
    },
    deleteProperty(target, property): boolean {
      if (!isDynamicStorageKey(property)) {
        return false;
      }
      target.removeItem(property);
      return true;
    },
    has(target, property): boolean {
      if (isDynamicStorageKey(property)) {
        return target.getItem(property) !== null;
      }
      return Reflect.has(target, property);
    },
    ownKeys(target): string[] {
      return target.ownKeys();
    },
    getOwnPropertyDescriptor(target, property): PropertyDescriptor | undefined {
      if (!isDynamicStorageKey(property)) {
        return Reflect.getOwnPropertyDescriptor(target, property);
      }
      const storedValue = target.getItem(property);
      if (storedValue === null) {
        return undefined;
      }
      return { value: storedValue, writable: true, enumerable: true, configurable: true };
    },
  }) as unknown as Storage;
}

function ensureStorageSubscriberId(state: StorageEventRuntimeState): number {
  if (state.storageSubscriberId === null) {
    state.storageSubscriberId = state.storageHostChannel.call<{ readonly subscriberId: number }>(
      "subscribe_events",
      {},
    ).subscriberId;
  }
  return state.storageSubscriberId;
}

function getActiveStorageListenerCount(globalTarget: StorageGlobalTarget): number {
  const listenerCountMethod = (
    EventTarget.prototype as unknown as Record<
      symbol,
      ((this: unknown, type: string) => number) | undefined
    >
  )[STORAGE_LISTENER_COUNT_SYMBOL];
  return typeof listenerCountMethod === "function"
    ? listenerCountMethod.call(globalTarget, "storage")
    : 0;
}

function drainStorageEvents(
  globalTarget: StorageGlobalTarget,
  state: StorageEventRuntimeState,
  localStorageProxy: Storage,
  subscriberId: number,
): void {
  if (
    getActiveStorageListenerCount(globalTarget) === 0 ||
    state.storageSubscriberId !== subscriberId
  ) {
    return;
  }
  const response = state.storageHostChannel.call<{
    readonly events: readonly StorageEventRPCRecord[];
  }>("poll_events", { subscriberId });
  for (let eventIndex = 0; eventIndex < response.events.length; eventIndex += 1) {
    const record = response.events[eventIndex];
    if (record !== undefined && typeof globalTarget.dispatchEvent === "function") {
      globalTarget.dispatchEvent(
        new StorageEvent("storage", {
          key: record.key,
          oldValue: record.oldValue,
          newValue: record.newValue,
          url: record.url,
          storageArea: localStorageProxy,
        }),
      );
    }
  }
}

function installStorageEventHooks(
  __native: WebStorageNativeBridge,
  globalTarget: StorageGlobalTarget,
  state: StorageEventRuntimeState,
  localStorageProxy: Storage,
): void {
  // oxlint-disable-next-line no-underscore-dangle
  __native.__ttunlov_storage_event_wake = (subscriberId: number): void => {
    drainStorageEvents(globalTarget, state, localStorageProxy, subscriberId);
  };

  if (typeof globalTarget.addEventListener === "function") {
    const originalAddEventListener = globalTarget.addEventListener.bind(globalTarget);
    globalTarget.addEventListener = function addEventListener(
      type: string,
      listener: unknown,
      options?: unknown,
    ): void {
      originalAddEventListener(type, listener, options);
      if (
        type !== "storage" ||
        listener === null ||
        listener === undefined ||
        (typeof listener !== "function" && typeof listener !== "object")
      ) {
        return;
      }
      const abortSignal =
        options && typeof options === "object"
          ? (options as { readonly signal?: AbortSignal }).signal
          : undefined;
      if (abortSignal && abortSignal.aborted) {
        return;
      }
      drainStorageEvents(globalTarget, state, localStorageProxy, ensureStorageSubscriberId(state));
    };
  }
}

/**
 * Installs `Storage`, `localStorage`, and `sessionStorage` onto `globalThis`.
 *
 * @param __native Native host bridge implementing `web_storage_call`
 */
export function installStorage(__native: WebStorageNativeBridge): void {
  const globalTarget = globalThis as unknown as StorageGlobalTarget;
  const storageHostChannel = __ttunlov_bind_host_channel(
    __native as unknown as Readonly<Record<string, unknown>>,
    "web_storage",
    { defaultErrorName: "QuotaExceededError" },
  );
  const state: StorageEventRuntimeState = {
    storageHostChannel,
    storageSubscriberId: null,
  };

  const localStorageBacking = new StorageImplementation(openKeyValueStore());
  const localStorageProxy = createStorageProxy(localStorageBacking);
  const sessionStorageBacking = new StorageImplementation(createMemoryKeyValueStore());
  const sessionStorageProxy = createStorageProxy(sessionStorageBacking);

  globalTarget.Storage = StorageImplementation;
  globalTarget.localStorage = localStorageProxy;
  globalTarget.sessionStorage = sessionStorageProxy;

  installStorageEventHooks(__native, globalTarget, state, localStorageProxy);
}
