/**
 * Installs `navigator.locks` (`LockManager`) as a thin veneer over
 * `ttunlov:async/_locks/*`.
 *
 * @module ttunlov:web/locks
 * @internal
 */
import type {
  AcquireLockOptions,
  LockHandle,
  LockInfo as AsyncLockInfo,
} from "ttunlov:async/_locks/types";
import { queryLocks, withLock } from "ttunlov:async/_locks/operations";

/** Native host bridge contract for cooperative locks RPC calls. */
export interface WebLocksNativeBridge {
  __ttunlov_async_locks_wake?: (requestId: number) => void;
  async_locks_call(operation: string, payloadJSON: string): string;
}

interface LocksGlobalTarget {
  navigator?: Record<string, unknown>;
}

interface ParsedWebLockRequest<Result> {
  readonly callback: LockGrantedCallback<Result>;
  readonly options: AcquireLockOptions;
}

function parseWebLockRequest<Result>(
  optionsOrCallback: LockOptions | LockGrantedCallback<Result>,
  maybeCallback?: LockGrantedCallback<Result>,
): ParsedWebLockRequest<Result> {
  let rawOptions: LockOptions = {};
  let callback: LockGrantedCallback<Result>;

  if (typeof optionsOrCallback === "function") {
    callback = optionsOrCallback;
  } else {
    rawOptions = optionsOrCallback;
    if (typeof maybeCallback !== "function") {
      throw new TypeError("LockManager.request requires a callback function");
    }
    callback = maybeCallback;
  }

  const ifAvailable = Boolean(rawOptions.ifAvailable);
  const steal = Boolean(rawOptions.steal);
  if (ifAvailable && steal) {
    throw new DOMException(
      "The 'steal' and 'ifAvailable' options cannot both be true",
      "NotSupportedError",
    );
  }

  const signal = rawOptions.signal;
  if (signal !== undefined && signal.aborted) {
    throw new DOMException("The lock request is aborted", "AbortError");
  }

  const options: {
    ifAvailable?: boolean;
    mode?: LockMode;
    signal?: AbortSignal;
    steal?: boolean;
  } = {
    mode: rawOptions.mode ?? "exclusive",
    ifAvailable,
    steal,
  };
  if (signal !== undefined) {
    options.signal = signal;
  }

  return { callback, options };
}

function formatLockNameForWeb(name: string | symbol): string {
  return typeof name === "symbol" ? String(name) : name;
}

function toWebLockInfo(entry: AsyncLockInfo): LockInfo {
  return {
    name: formatLockNameForWeb(entry.name),
    mode: entry.mode,
    clientId: entry.clientId,
  };
}

function toWebLock(lockHandle: LockHandle | null): Lock | null {
  if (lockHandle === null) {
    return null;
  }
  return Object.freeze({
    name: formatLockNameForWeb(lockHandle.name),
    mode: lockHandle.mode,
  });
}

function normalizeWebLockError(error: unknown): unknown {
  if (error instanceof DOMException) {
    return error;
  }
  if (typeof error === "object" && error !== null) {
    const candidate = error as { readonly message?: unknown; readonly name?: unknown };
    if (candidate.name === "AbortError") {
      const message =
        typeof candidate.message === "string" ? candidate.message : "The lock request is aborted";
      return new DOMException(message, "AbortError");
    }
    if (candidate.name === "NotSupportedError") {
      const message =
        typeof candidate.message === "string"
          ? candidate.message
          : "The lock options are not supported";
      return new DOMException(message, "NotSupportedError");
    }
  }
  return error;
}

function createLockManager(): LockManager {
  return {
    query(): Promise<LockManagerSnapshot> {
      return queryLocks().then((snapshot) => ({
        held: snapshot.held.map(toWebLockInfo),
        pending: snapshot.pending.map(toWebLockInfo),
      }));
    },

    request<Result>(
      name: string,
      optionsOrCallback: LockOptions | LockGrantedCallback<Result>,
      maybeCallback?: LockGrantedCallback<Result>,
    ): Promise<Result> {
      const parsed = parseWebLockRequest(optionsOrCallback, maybeCallback);
      return withLock(
        name,
        (lockHandle) => parsed.callback(toWebLock(lockHandle)),
        parsed.options,
      ).catch((error: unknown) => {
        throw normalizeWebLockError(error);
      });
    },
  };
}

/**
 * Installs `navigator.locks` (`LockManager`) onto `globalThis.navigator`.
 *
 * @param _native Native host bridge implementing `async_locks_call`
 */
export function installWebLocks(_native: Readonly<WebLocksNativeBridge>): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs navigator.locks onto globalThis
  const globalTarget = globalThis as unknown as LocksGlobalTarget;
  const lockManager = createLockManager();

  globalTarget.navigator ??= {};
  Object.defineProperty(globalTarget.navigator, "locks", {
    value: lockManager,
    enumerable: true,
    configurable: true,
  });
}
