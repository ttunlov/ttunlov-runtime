/**
 * Pure TypeScript fallback bridge and pending queue drainer for in-realm cooperative locks.
 *
 * @module
 * @internal
 */

/**
 * Structural host bridge interface backing cooperative locks.
 */
export interface WebLocksHostBridge {
  /** Executes a synchronous lock operation with a JSON-encoded payload. */
  call(operation: string, payloadJSON: string): string;
  /** Registers the wake callback invoked when a pending lock request is granted. */
  setWake(handler: (requestId: number) => void): void;
}

type LocalLockMode = "exclusive" | "shared";

interface LocalHeldLock {
  readonly clientId: string;
  readonly lockId: number;
  readonly mode: LocalLockMode;
  readonly name: string;
}

interface LocalPendingLock {
  readonly clientId: string;
  grantedLockId?: number;
  readonly mode: LocalLockMode;
  readonly name: string;
  readonly requestId: number;
  status: "pending" | "granted" | "aborted";
}

interface LocalLocksRegistry {
  readonly held: LocalHeldLock[];
  nextId: number;
  readonly pending: LocalPendingLock[];
  wakeHandler: ((requestId: number) => void) | null;
}

const LOCAL_LOCKS_SYMBOL = Symbol.for("ttunlov.async.locks.local");
const LOCAL_LOCK_CLIENT_ID = "local-realm";
const EXCLUSIVE_MODE: LocalLockMode = "exclusive";

function getLocalLocksRegistry(): LocalLocksRegistry {
  const globalRecord = globalThis as unknown as Record<symbol, LocalLocksRegistry | undefined>;
  let registry = globalRecord[LOCAL_LOCKS_SYMBOL];
  if (registry === undefined) {
    registry = {
      held: [],
      nextId: 1,
      pending: [],
      wakeHandler: null,
    };
    globalRecord[LOCAL_LOCKS_SYMBOL] = registry;
  }
  return registry;
}

function canGrantLocalLock(
  registry: LocalLocksRegistry,
  name: string,
  mode: LocalLockMode,
): boolean {
  for (let index = 0; index < registry.held.length; index += 1) {
    const entry = registry.held[index];
    if (
      entry !== undefined &&
      entry.name === name &&
      (mode === EXCLUSIVE_MODE || entry.mode === EXCLUSIVE_MODE)
    ) {
      return false;
    }
  }
  return true;
}

function drainLocalPendingLocks(registry: LocalLocksRegistry): void {
  const wokenRequestIds: number[] = [];
  let index = 0;
  while (index < registry.pending.length) {
    const candidate = registry.pending[index];
    if (candidate === undefined || candidate.status !== "pending") {
      index += 1;
      continue;
    }
    let blockedByEarlier = false;
    for (let priorIndex = 0; priorIndex < index; priorIndex += 1) {
      const prior = registry.pending[priorIndex];
      if (prior !== undefined && prior.status === "pending" && prior.name === candidate.name) {
        blockedByEarlier = true;
        break;
      }
    }
    if (!blockedByEarlier && canGrantLocalLock(registry, candidate.name, candidate.mode)) {
      const lockId = registry.nextId;
      registry.nextId += 1;
      registry.held.push({
        clientId: candidate.clientId,
        lockId,
        mode: candidate.mode,
        name: candidate.name,
      });
      candidate.status = "granted";
      candidate.grantedLockId = lockId;
      wokenRequestIds.push(candidate.requestId);
    }
    index += 1;
  }
  if (wokenRequestIds.length > 0) {
    queueMicrotask(() => {
      const wake = registry.wakeHandler;
      if (wake === null) {
        return;
      }
      for (let wakeIndex = 0; wakeIndex < wokenRequestIds.length; wakeIndex += 1) {
        const requestId = wokenRequestIds[wakeIndex];
        if (requestId !== undefined) {
          wake(requestId);
        }
      }
    });
  }
}

function handleLocalLockRequest(
  registry: LocalLocksRegistry,
  payload: Record<string, unknown>,
): unknown {
  const name = String(payload["name"] ?? "");
  const mode = (payload["mode"] as LocalLockMode | undefined) ?? EXCLUSIVE_MODE;
  const ifAvailable = Boolean(payload["ifAvailable"]);
  const steal = Boolean(payload["steal"]);
  if (steal) {
    for (let index = registry.held.length - 1; index >= 0; index -= 1) {
      if (registry.held[index]?.name === name) {
        registry.held.splice(index, 1);
      }
    }
  }
  const hasPendingSameName = registry.pending.some(
    (entry) => entry.status === "pending" && entry.name === name,
  );
  if (steal || (!hasPendingSameName && canGrantLocalLock(registry, name, mode))) {
    const lockId = registry.nextId;
    registry.nextId += 1;
    registry.held.push({ clientId: LOCAL_LOCK_CLIENT_ID, lockId, mode, name });
    return { status: "granted", lockId, name, mode };
  }
  if (ifAvailable) {
    return { status: "unavailable" };
  }
  const requestId = registry.nextId;
  registry.nextId += 1;
  registry.pending.push({
    clientId: LOCAL_LOCK_CLIENT_ID,
    mode,
    name,
    requestId,
    status: "pending",
  });
  return { status: "pending", requestId };
}

function handleLocalLockPoll(
  registry: LocalLocksRegistry,
  payload: Record<string, unknown>,
): unknown {
  const requestId = Number(payload["requestId"]);
  const pendingIndex = registry.pending.findIndex((entry) => entry.requestId === requestId);
  if (pendingIndex === -1) {
    return { status: "aborted" };
  }
  const entry = registry.pending[pendingIndex];
  if (entry === undefined) {
    return { status: "aborted" };
  }
  if (entry.status === "granted") {
    registry.pending.splice(pendingIndex, 1);
    return {
      status: "granted",
      lockId: entry.grantedLockId,
      name: entry.name,
      mode: entry.mode,
    };
  }
  if (entry.status === "aborted") {
    registry.pending.splice(pendingIndex, 1);
    return { status: "aborted" };
  }
  return { status: "pending", requestId };
}

function handleLocalLockCancel(
  registry: LocalLocksRegistry,
  payload: Record<string, unknown>,
): Record<string, never> {
  const requestId = Number(payload["requestId"]);
  const pendingIndex = registry.pending.findIndex((entry) => entry.requestId === requestId);
  if (pendingIndex !== -1) {
    const entry = registry.pending[pendingIndex];
    registry.pending.splice(pendingIndex, 1);
    if (entry?.grantedLockId !== undefined) {
      const heldIndex = registry.held.findIndex((held) => held.lockId === entry.grantedLockId);
      if (heldIndex !== -1) {
        registry.held.splice(heldIndex, 1);
      }
    }
    drainLocalPendingLocks(registry);
  }
  return {};
}

function handleLocalLockRelease(
  registry: LocalLocksRegistry,
  payload: Record<string, unknown>,
): Record<string, never> {
  const lockId = Number(payload["lockId"]);
  const heldIndex = registry.held.findIndex((entry) => entry.lockId === lockId);
  if (heldIndex !== -1) {
    registry.held.splice(heldIndex, 1);
    drainLocalPendingLocks(registry);
  }
  return {};
}

function handleLocalLockQuery(registry: LocalLocksRegistry): unknown {
  return {
    held: registry.held.map((entry) => ({
      clientId: entry.clientId,
      mode: entry.mode,
      name: entry.name,
    })),
    pending: registry.pending
      .filter((entry) => entry.status === "pending")
      .map((entry) => ({
        clientId: entry.clientId,
        mode: entry.mode,
        name: entry.name,
      })),
  };
}

function dispatchLocalLockOperation(
  registry: LocalLocksRegistry,
  operation: string,
  payload: Record<string, unknown>,
): unknown {
  if (operation === "request") {
    return handleLocalLockRequest(registry, payload);
  }
  if (operation === "poll") {
    return handleLocalLockPoll(registry, payload);
  }
  if (operation === "cancel") {
    return handleLocalLockCancel(registry, payload);
  }
  if (operation === "release") {
    return handleLocalLockRelease(registry, payload);
  }
  if (operation === "query") {
    return handleLocalLockQuery(registry);
  }
  throw new TypeError(`Unknown local lock operation '${operation}'`);
}

/**
 * Creates a pure TypeScript `WebLocksHostBridge` backed by a `globalThis` registry
 * keyed by `Symbol.for("ttunlov.async.locks.local")`.
 */
export function createLocalLocksBridge(): WebLocksHostBridge {
  const registry = getLocalLocksRegistry();
  return {
    call(operation: string, payloadJSON: string): string {
      const parsed = JSON.parse(payloadJSON) as Record<string, unknown>;
      return JSON.stringify({ ok: dispatchLocalLockOperation(registry, operation, parsed) });
    },
    setWake(handler: (requestId: number) => void): void {
      registry.wakeHandler = handler;
    },
  };
}
