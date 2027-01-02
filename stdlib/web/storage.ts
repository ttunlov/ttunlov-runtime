/**
 * Installs `Storage`, `localStorage`, and `sessionStorage` as a thin Web Storage
 * veneer over `ttunlov:io/keyvalues`.
 *
 * @module ttunlov:web/storage
 * @internal
 */
import type { KeyValueStore } from "ttunlov:io/keyvalues";
import { createMemoryKeyValueStore, openKeyValueStore } from "ttunlov:io/keyvalues";

/** Native host bridge contract for key-value storage RPC calls. */
export interface WebStorageNativeBridge {
  __ttunlov_storage_event_wake?: (subscriberId: number) => void;
  io_keyvalues_call(operation: string, payloadJSON: string): string;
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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- KeyValueStore is a stateful backing store
  constructor(store: KeyValueStore) {
    this.#store = store;
  }

  clear(): void {
    this.#store.clear();
  }

  getItem(key: string): string | null {
    return this.#store.get(key);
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
    this.#store.delete(key);
  }

  setItem(key: string, value: string): void {
    this.#store.set(key, value);
  }
}

function isDynamicStorageKey(property: string | symbol): property is string {
  return typeof property === "string" && !RESERVED_STORAGE_PROPERTIES.has(property);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Proxy delegates mutating Storage operations to backingStore
function createStorageProxy(backingStore: StorageImplementation): Storage {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Storage proxy implements the ambient Storage interface dynamically
  return new Proxy(backingStore, {
    get(target, property): unknown {
      if (isDynamicStorageKey(property)) {
        const storedValue = target.getItem(property);
        return storedValue ?? undefined;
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- caches storageSubscriberId on state
function ensureStorageSubscriberId(state: StorageEventRuntimeState): number {
  state.storageSubscriberId ??= state.storageHostChannel.call<{ readonly subscriberId: number }>(
    "subscribe_events",
    {},
  ).subscriberId;
  return state.storageSubscriberId;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes globalTarget as receiver to EventTarget listenerCount hook
function getActiveStorageListenerCount(globalTarget: StorageGlobalTarget): number {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- reads internal listenerCount symbol installed on EventTarget.prototype
  const eventTargetPrototype = EventTarget.prototype as unknown as Record<
    symbol,
    ((this: unknown, type: string) => number) | undefined
  >;
  const listenerCountMethod = eventTargetPrototype[STORAGE_LISTENER_COUNT_SYMBOL];
  return typeof listenerCountMethod === "function"
    ? listenerCountMethod.call(globalTarget, "storage")
    : 0;
}

function drainStorageEvents(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- dispatches StorageEvent on globalTarget
  globalTarget: StorageGlobalTarget,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- reads storageSubscriberId and polls host channel
  state: StorageEventRuntimeState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- ambient Storage instance passed as storageArea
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- attaches __ttunlov_storage_event_wake onto native bridge
  __native: WebStorageNativeBridge,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- wraps addEventListener on globalTarget
  globalTarget: StorageGlobalTarget,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates subscriber id state when listeners attach
  state: StorageEventRuntimeState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- ambient Storage instance passed as storageArea
  localStorageProxy: Storage,
): void {
  Reflect.set(__native, "__ttunlov_storage_event_wake", (subscriberId: number): void => {
    drainStorageEvents(globalTarget, state, localStorageProxy, subscriberId);
  });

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
        options !== null && options !== undefined && typeof options === "object"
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
 * @param __native Native host bridge implementing `io_keyvalues_call`
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- attaches storage event wake callback onto native bridge
export function installStorage(__native: WebStorageNativeBridge): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs Storage globals onto globalThis
  const globalTarget = globalThis as unknown as StorageGlobalTarget;
  const storageHostChannel = $ttunlov_bind_host_channel(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- bridges typed WebStorageNativeBridge to generic host channel binding
    __native as unknown as Readonly<Record<string, unknown>>,
    "io_keyvalues",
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
