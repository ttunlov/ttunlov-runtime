/**
 * Cooperative lock acquisition, symbol name serialization, waiter lifecycle, and lock snapshot queries.
 *
 * @module
 * @internal
 */

import type { WebLocksHostBridge } from "ttunlov:async/_locks/local-bridge";
import type {
  AcquireLockOptions,
  LockHandle,
  LockInfo,
  LockMode,
  LockName,
  LockSnapshot,
  NativeLockInfo,
  NativeLockResponse,
  NativeLockSnapshot,
} from "ttunlov:async/_locks/types";
import { createLocalLocksBridge } from "ttunlov:async/_locks/local-bridge";
import { LOCK_MODES } from "ttunlov:async/_locks/types";

interface LocksHostChannel {
  call(operation: string, payload?: Readonly<Record<string, unknown>>): unknown;
  callAsync<Response>(
    operation: string,
    payload?: Readonly<Record<string, unknown>>,
  ): Promise<Response>;
}

declare const $ttunlov_async_locks_bridge: WebLocksHostBridge;

const GLOBAL_SYMBOL_PREFIX = "\0symbol:for:";
const LOCAL_SYMBOL_PREFIX = "\0symbol:local:";

let nextLocalSymbolId = 1;
const localSymbolToKey = new Map<symbol, string>();
const keyToLocalSymbol = new Map<string, symbol>();
const pendingWaitersByBridge = new WeakMap<WebLocksHostBridge, Map<number, () => void>>();
let cachedLocksChannel: LocksHostChannel | undefined;
let cachedLocalLocksBridge: WebLocksHostBridge | undefined;

function resolveLocksBridge(): WebLocksHostBridge {
  if (typeof $ttunlov_async_locks_bridge !== "undefined") {
    return $ttunlov_async_locks_bridge;
  }
  cachedLocalLocksBridge ??= createLocalLocksBridge();
  return cachedLocalLocksBridge;
}

function getPendingWaiters(): Map<number, () => void> {
  const locksBridge = resolveLocksBridge();
  let waiters = pendingWaitersByBridge.get(locksBridge);
  if (waiters === undefined) {
    waiters = new Map<number, () => void>();
    pendingWaitersByBridge.set(locksBridge, waiters);
  }
  return waiters;
}

function getLocksChannel(): LocksHostChannel {
  if (cachedLocksChannel === undefined) {
    const locksBridge = resolveLocksBridge();
    const waiters = getPendingWaiters();
    locksBridge.setWake((requestId: number): void => {
      const wakeup = waiters.get(requestId);
      if (wakeup !== undefined) {
        wakeup();
      }
    });
    cachedLocksChannel = $ttunlov_create_host_channel(locksBridge, {
      defaultErrorName: "OperationError",
    });
  }
  return cachedLocksChannel;
}

function serializeLockName(name: LockName): string {
  if (typeof name === "string") {
    return name;
  }
  const registeredKey = Symbol.keyFor(name);
  if (registeredKey !== undefined) {
    return `${GLOBAL_SYMBOL_PREFIX}${registeredKey}`;
  }
  const existingKey = localSymbolToKey.get(name);
  if (existingKey !== undefined) {
    return existingKey;
  }
  const allocatedKey = `${LOCAL_SYMBOL_PREFIX}${nextLocalSymbolId}`;
  nextLocalSymbolId += 1;
  localSymbolToKey.set(name, allocatedKey);
  keyToLocalSymbol.set(allocatedKey, name);
  return allocatedKey;
}

function deserializeLockName(rawName: string): LockName {
  if (rawName.startsWith(GLOBAL_SYMBOL_PREFIX)) {
    return Symbol.for(rawName.slice(GLOBAL_SYMBOL_PREFIX.length));
  }
  if (rawName.startsWith(LOCAL_SYMBOL_PREFIX)) {
    return keyToLocalSymbol.get(rawName) ?? rawName;
  }
  return rawName;
}

function mapNativeLockInfo(entry: NativeLockInfo): LockInfo {
  return {
    name: deserializeLockName(entry.name),
    mode: entry.mode,
    clientId: entry.clientId,
  };
}

function parseNativeLockResponse(raw: unknown): NativeLockResponse {
  if (typeof raw !== "object" || raw === null) {
    throw new DOMException("Invalid native lock response", "OperationError");
  }
  const status: unknown = Reflect.get(raw, "status");
  if (
    status !== "granted" &&
    status !== "unavailable" &&
    status !== "pending" &&
    status !== "aborted"
  ) {
    throw new DOMException("Invalid native lock response status", "OperationError");
  }
  const rawLockId: unknown = Reflect.get(raw, "lockId");
  const rawMode: unknown = Reflect.get(raw, "mode");
  const rawName: unknown = Reflect.get(raw, "name");
  const rawRequestId: unknown = Reflect.get(raw, "requestId");
  const mode: LockMode | undefined =
    rawMode === LOCK_MODES.exclusive || rawMode === LOCK_MODES.shared ? rawMode : undefined;
  return {
    status,
    ...(typeof rawLockId === "number" ? { lockId: rawLockId } : {}),
    ...(mode === undefined ? {} : { mode }),
    ...(typeof rawName === "string" ? { name: rawName } : {}),
    ...(typeof rawRequestId === "number" ? { requestId: rawRequestId } : {}),
  };
}

function waitForLockGrant(
  locksHostChannel: Readonly<LocksHostChannel>,
  requestId: number,
  signal: AbortSignal | undefined,
): Promise<NativeLockResponse> {
  return new Promise<NativeLockResponse>((resolve, reject) => {
    let isSettled = false;
    const waiters = getPendingWaiters();

    const cleanup = (): void => {
      waiters.delete(requestId);
      if (signal !== undefined) {
        signal.removeEventListener("abort", handleAbort);
      }
    };

    const settleAbort = (shouldCancel: boolean): void => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      cleanup();
      if (shouldCancel) {
        locksHostChannel.call("cancel", { requestId });
      }
      reject(new DOMException("The lock request is aborted", "AbortError"));
    };

    function handleAbort(): void {
      settleAbort(true);
    }

    const checkGrantStatus = (): void => {
      if (isSettled) {
        return;
      }
      const pollResponse = parseNativeLockResponse(locksHostChannel.call("poll", { requestId }));
      if (pollResponse.status === "granted") {
        isSettled = true;
        cleanup();
        resolve(pollResponse);
      } else if (pollResponse.status === "aborted") {
        settleAbort(false);
      }
    };

    waiters.set(requestId, checkGrantStatus);
    if (signal !== undefined) {
      if (signal.aborted) {
        settleAbort(true);
        return;
      }
      signal.addEventListener("abort", handleAbort, { once: true });
    }
    if (!isSettled) {
      checkGrantStatus();
    }
  });
}

/**
 * Acquires the named lock, invokes `callback`, and releases the lock once the
 * callback settles.
 *
 * String lock names share the same lock namespace as `navigator.locks`. Both
 * registered symbols (`Symbol.for(...)`) and unique local symbols (`Symbol(...)`)
 * are preserved on the granted `LockHandle` and in `queryLocks()` snapshots.
 *
 * @param name String or symbol identifying the lock to acquire.
 * @param callback Function invoked with the granted `LockHandle`, or `null` when `ifAvailable` is `true` and the lock is busy.
 * @param options Optional mode, availability, steal, and abort configuration.
 * @returns Promise resolving to the value returned by `callback`.
 * @throws `DOMException` (`"AbortError"`) when `signal` is already aborted or aborts while waiting.
 * @throws `DOMException` (`"NotSupportedError"`) when both `ifAvailable` and `steal` are `true`.
 * @throws `DOMException` (`"OperationError"`) when a pending lock request omits its request identifier.
 * @throws `TypeError` when `callback` is not a function.
 * @supports native
 *
 * @example
 * ```ts
 * import { withLock } from "ttunlov:async/locks";
 *
 * const result = await withLock("settings", async (lock) => {
 *   return lock === null ? "busy" : "updated";
 * });
 * console.log(result);
 * ```
 */
export async function withLock<Result>(
  name: LockName,
  callback: (lock: LockHandle | null) => Result | Promise<Result>,
  options?: AcquireLockOptions,
): Promise<Result> {
  if (typeof callback !== "function") {
    throw new TypeError("A callback function is required for withLock");
  }

  const mode: LockMode = options?.mode ?? LOCK_MODES.exclusive;
  const ifAvailable = Boolean(options?.ifAvailable);
  const steal = Boolean(options?.steal);
  const signal = options?.signal;

  if (ifAvailable && steal) {
    throw new DOMException(
      "The 'steal' and 'ifAvailable' options cannot both be true",
      "NotSupportedError",
    );
  }
  if (signal !== undefined && signal.aborted) {
    throw new DOMException("The lock request is aborted", "AbortError");
  }

  const locksHostChannel = getLocksChannel();
  const serializedName = serializeLockName(name);
  let outcome = parseNativeLockResponse(
    locksHostChannel.call("request", {
      name: serializedName,
      mode,
      ifAvailable,
      steal,
    }),
  );

  if (outcome.status === "unavailable") {
    return callback(null);
  }

  if (outcome.status === "pending") {
    const requestId = outcome.requestId;
    if (requestId === undefined) {
      throw new DOMException("Missing pending lock requestId", "OperationError");
    }
    outcome = await waitForLockGrant(locksHostChannel, requestId, signal);
  }

  const lockId = outcome.lockId;
  const resolvedName = outcome.name === undefined ? name : deserializeLockName(outcome.name);
  const lockHandle: LockHandle = {
    name: resolvedName,
    mode: outcome.mode ?? mode,
  };

  try {
    return await callback(lockHandle);
  } finally {
    if (lockId !== undefined) {
      locksHostChannel.call("release", { lockId });
    }
  }
}

/**
 * Returns a point-in-time snapshot of all currently held and pending locks.
 *
 * @returns Promise resolving to the current `LockSnapshot`.
 * @supports native
 *
 * @example
 * ```ts
 * import { queryLocks } from "ttunlov:async/locks";
 *
 * const snapshot = await queryLocks();
 * console.log(snapshot.held.length, snapshot.pending.length);
 * ```
 */
export function queryLocks(): Promise<LockSnapshot> {
  const locksHostChannel = getLocksChannel();
  return locksHostChannel.callAsync<NativeLockSnapshot>("query", {}).then((snapshot) => ({
    held: snapshot.held.map(mapNativeLockInfo),
    pending: snapshot.pending.map(mapNativeLockInfo),
  }));
}
