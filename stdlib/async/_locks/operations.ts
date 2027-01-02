/**
 * Cooperative lock acquisition, symbol name serialization, waiter lifecycle, and lock snapshot queries.
 *
 * @module ttunlov:async/_locks/operations
 * @internal
 */

import type { AbortOptions } from "ttunlov:async/abort";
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
import type { Disposable } from "ttunlov:shared/types";
import { createLocalLocksBridge } from "ttunlov:async/_locks/local-bridge";
import { LOCK_MODES } from "ttunlov:async/_locks/types";
import { getAbortReason } from "ttunlov:async/abort";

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
const LOCAL_BRIDGE_SYMBOL = Symbol.for("ttunlov.async.locks.localBridge");
const PENDING_WAITERS_SYMBOL = Symbol.for("ttunlov.async.locks.pendingWaiters");

let nextLocalSymbolId = 1;
const localSymbolToKey = new Map<symbol, string>();
const keyToLocalSymbol = new Map<string, symbol>();
let cachedLocksChannel: LocksHostChannel | undefined;

function getGlobalSlot<Value>(slot: symbol, initialize: () => Value): Value {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- globalThis symbol slot shares lock state across inline-bundled web shims and stdlib modules
  const globalRecord = globalThis as unknown as Record<symbol, Value | undefined>;
  let existing = globalRecord[slot];
  if (existing === undefined) {
    existing = initialize();
    globalRecord[slot] = existing;
  }
  return existing;
}

function resolveLocksBridge(): WebLocksHostBridge {
  if (typeof $ttunlov_async_locks_bridge !== "undefined") {
    return $ttunlov_async_locks_bridge;
  }
  return getGlobalSlot(LOCAL_BRIDGE_SYMBOL, createLocalLocksBridge);
}

function getPendingWaiters(): Map<number, () => void> {
  const locksBridge = resolveLocksBridge();
  const waitersByBridge = getGlobalSlot(
    PENDING_WAITERS_SYMBOL,
    () => new WeakMap<WebLocksHostBridge, Map<number, () => void>>(),
  );
  let waiters = waitersByBridge.get(locksBridge);
  if (waiters === undefined) {
    waiters = new Map<number, () => void>();
    waitersByBridge.set(locksBridge, waiters);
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

function toAbortError(signal: AbortSignal | undefined, shouldUseWebAbortError: boolean): Error {
  if (shouldUseWebAbortError || signal?.aborted !== true) {
    return new DOMException("The lock request is aborted", "AbortError");
  }
  const reason: unknown = getAbortReason(signal);
  return reason instanceof Error
    ? reason
    : new Error("The operation was aborted", { cause: reason });
}

function waitForLockGrant(
  locksHostChannel: Readonly<LocksHostChannel>,
  requestId: number,
  signal: AbortSignal | undefined,
  shouldUseWebAbortError: boolean,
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
      reject(toAbortError(signal, shouldUseWebAbortError));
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

function createLockGuard(
  locksHostChannel: Readonly<LocksHostChannel>,
  lockId: number | undefined,
): Disposable {
  let isDisposed = false;

  return {
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      if (lockId !== undefined) {
        locksHostChannel.call("release", { lockId });
      }
    },
  };
}

/**
 * Synchronously attempts to acquire a lock guard without waiting.
 *
 * @param name String or symbol identifying the lock to acquire.
 * @param mode Acquisition mode (`"exclusive"` or `"shared"`).
 * @returns A `Disposable` lock guard when granted immediately, or `null` if busy.
 * @internal
 */
export function tryAcquireLockGuard(name: LockName, mode: LockMode): Disposable | null {
  const locksHostChannel = getLocksChannel();
  const outcome = parseNativeLockResponse(
    locksHostChannel.call("request", {
      name: serializeLockName(name),
      mode,
      ifAvailable: true,
      steal: false,
    }),
  );

  if (outcome.status !== "granted") {
    return null;
  }

  return createLockGuard(locksHostChannel, outcome.lockId);
}

/**
 * Acquires a lock guard in FIFO order and releases it when disposed.
 *
 * @param name String or symbol identifying the lock to acquire.
 * @param mode Acquisition mode (`"exclusive"` or `"shared"`).
 * @param options Optional per-call cancellation signal.
 * @returns Promise resolving with a `Disposable` lock guard.
 * @throws Abort reason when `options.signal` is already aborted or aborts while waiting.
 * @throws `DOMException` (`"OperationError"`) when a pending lock request omits its request identifier.
 * @internal
 */
export async function acquireLockGuard(
  name: LockName,
  mode: LockMode,
  options?: AbortOptions,
): Promise<Disposable> {
  const signal = options?.signal;
  if (signal?.aborted === true) {
    throw getAbortReason(signal);
  }

  const locksHostChannel = getLocksChannel();
  let outcome = parseNativeLockResponse(
    locksHostChannel.call("request", {
      name: serializeLockName(name),
      mode,
      ifAvailable: false,
      steal: false,
    }),
  );

  if (outcome.status === "pending") {
    const requestId = outcome.requestId;
    if (requestId === undefined) {
      throw new DOMException("Missing pending lock requestId", "OperationError");
    }
    outcome = await waitForLockGrant(locksHostChannel, requestId, signal, false);
  }

  return createLockGuard(locksHostChannel, outcome.lockId);
}

/**
 * Acquires the named lock, invokes `callback`, and releases the lock once the
 * callback settles.
 *
 * Internal backing primitive for the `navigator.locks` Web Locks API veneer.
 *
 * @param name String or symbol identifying the lock to acquire.
 * @param callback Function invoked with the granted `LockHandle`, or `null` when `ifAvailable` is `true` and the lock is busy.
 * @param options Optional mode, availability, steal, and abort configuration.
 * @returns Promise resolving to the value returned by `callback`.
 * @internal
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
    outcome = await waitForLockGrant(locksHostChannel, requestId, signal, true);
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
 * Internal backing primitive for `navigator.locks.query()`.
 *
 * @returns Promise resolving to the current `LockSnapshot`.
 * @internal
 */
export function queryLocks(): Promise<LockSnapshot> {
  const locksHostChannel = getLocksChannel();
  return locksHostChannel.callAsync<NativeLockSnapshot>("query", {}).then((snapshot) => ({
    held: snapshot.held.map(mapNativeLockInfo),
    pending: snapshot.pending.map(mapNativeLockInfo),
  }));
}
