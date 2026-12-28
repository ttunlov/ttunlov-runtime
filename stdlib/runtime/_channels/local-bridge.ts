/**
 * Pure TypeScript fallback bridge for in-realm channel pairs and broadcast channels.
 *
 * @module
 * @internal
 */

/**
 * Structural host bridge interface backing runtime channel pairs and broadcast channels.
 */
export interface ChannelsHostBridge {
  /** Executes a synchronous channel operation with a JSON-encoded payload. */
  call(operation: string, payloadJSON: string): string;
  /** Registers the wake callback invoked when broadcast messages arrive. */
  setBroadcastWake(handler: (handleId: number) => void): void;
  /** Registers the wake callback invoked when port messages arrive. */
  setPortWake(handler: (portId: number) => void): void;
}

interface LocalPortRecord {
  isClosed: boolean;
  isStarted: boolean;
  peerPortId: number;
  readonly queue: { readonly payloadJson: string }[];
}

interface LocalBroadcastRecord {
  isClosed: boolean;
  readonly name: string;
  readonly queue: { readonly payloadJson: string }[];
}

interface LocalChannelsRegistry {
  broadcastWake: ((handleId: number) => void) | null;
  readonly broadcasts: Map<number, LocalBroadcastRecord>;
  nextId: number;
  portWake: ((portId: number) => void) | null;
  readonly ports: Map<number, LocalPortRecord>;
}

const LOCAL_CHANNELS_SYMBOL = Symbol.for("ttunlov.runtime.channels.local");

function getLocalChannelsRegistry(): LocalChannelsRegistry {
  const globalRecord = globalThis as unknown as Record<symbol, LocalChannelsRegistry | undefined>;
  let registry = globalRecord[LOCAL_CHANNELS_SYMBOL];
  if (registry === undefined) {
    registry = {
      broadcastWake: null,
      broadcasts: new Map<number, LocalBroadcastRecord>(),
      nextId: 1,
      portWake: null,
      ports: new Map<number, LocalPortRecord>(),
    };
    globalRecord[LOCAL_CHANNELS_SYMBOL] = registry;
  }
  return registry;
}

/**
 * Creates a pure TypeScript `ChannelsHostBridge` backed by a `globalThis` registry
 * keyed by `Symbol.for("ttunlov.runtime.channels.local")`.
 */
export function createLocalChannelsBridge(): ChannelsHostBridge {
  const registry = getLocalChannelsRegistry();
  const handleOperation = (operation: string, payload: Record<string, unknown>): unknown => {
    if (operation === "channel_create") {
      const port1 = registry.nextId;
      const port2 = port1 + 1;
      registry.nextId += 2;
      registry.ports.set(port1, {
        isClosed: false,
        isStarted: false,
        peerPortId: port2,
        queue: [],
      });
      registry.ports.set(port2, {
        isClosed: false,
        isStarted: false,
        peerPortId: port1,
        queue: [],
      });
      return { port1, port2 };
    }
    if (operation === "port_start") {
      const portId = Number(payload["portId"]);
      const record = registry.ports.get(portId);
      if (record !== undefined && !record.isClosed) {
        record.isStarted = true;
      }
      return {};
    }
    if (operation === "port_post_message") {
      const portId = Number(payload["portId"]);
      const payloadJson = String(payload["payloadJson"] ?? "");
      const sender = registry.ports.get(portId);
      if (sender === undefined || sender.isClosed) {
        return {};
      }
      const peer = registry.ports.get(sender.peerPortId);
      if (peer === undefined || peer.isClosed) {
        return {};
      }
      peer.queue.push({ payloadJson });
      if (peer.isStarted) {
        const targetPortId = sender.peerPortId;
        queueMicrotask(() => {
          registry.portWake?.(targetPortId);
        });
      }
      return {};
    }
    if (operation === "port_poll_messages") {
      const portId = Number(payload["portId"]);
      const record = registry.ports.get(portId);
      if (record === undefined || record.queue.length === 0) {
        return { messages: [] };
      }
      const drained = record.queue.splice(0, record.queue.length);
      return { messages: drained };
    }
    if (operation === "port_close") {
      const portId = Number(payload["portId"]);
      const record = registry.ports.get(portId);
      if (record !== undefined) {
        record.isClosed = true;
        record.queue.length = 0;
      }
      return {};
    }
    if (operation === "broadcast_open") {
      const handleId = registry.nextId;
      registry.nextId += 1;
      registry.broadcasts.set(handleId, {
        isClosed: false,
        name: String(payload["name"] ?? ""),
        queue: [],
      });
      return { handleId };
    }
    if (operation === "broadcast_post") {
      const senderId = Number(payload["handleId"]);
      const payloadJson = String(payload["payloadJson"] ?? "");
      const sender = registry.broadcasts.get(senderId);
      if (sender === undefined || sender.isClosed) {
        return {};
      }
      const targets: number[] = [];
      for (const [candidateId, candidate] of registry.broadcasts.entries()) {
        if (candidateId !== senderId && !candidate.isClosed && candidate.name === sender.name) {
          candidate.queue.push({ payloadJson });
          targets.push(candidateId);
        }
      }
      if (targets.length > 0) {
        queueMicrotask(() => {
          for (let index = 0; index < targets.length; index += 1) {
            const targetId = targets[index];
            if (targetId !== undefined) {
              registry.broadcastWake?.(targetId);
            }
          }
        });
      }
      return {};
    }
    if (operation === "broadcast_poll") {
      const handleId = Number(payload["handleId"]);
      const record = registry.broadcasts.get(handleId);
      if (record === undefined || record.queue.length === 0) {
        return { messages: [] };
      }
      const drained = record.queue.splice(0, record.queue.length);
      return { messages: drained };
    }
    if (operation === "broadcast_close") {
      const handleId = Number(payload["handleId"]);
      const record = registry.broadcasts.get(handleId);
      if (record !== undefined) {
        record.isClosed = true;
        record.queue.length = 0;
        registry.broadcasts.delete(handleId);
      }
      return {};
    }
    throw new TypeError(`Unknown local channels operation '${operation}'`);
  };

  return {
    call(operation: string, payloadJSON: string): string {
      const parsed = JSON.parse(payloadJSON) as Record<string, unknown>;
      return JSON.stringify({ ok: handleOperation(operation, parsed) });
    },
    setBroadcastWake(handler: (handleId: number) => void): void {
      registry.broadcastWake = handler;
    },
    setPortWake(handler: (portId: number) => void): void {
      registry.portWake = handler;
    },
  };
}
