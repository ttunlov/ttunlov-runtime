/**
 * Structured-clone channel port lifecycle, transferable port encoding, and broadcast channel operations.
 *
 * @module
 * @internal
 */

import type { ChannelsHostBridge } from "ttunlov:runtime/_channels/local-bridge";
import type {
  BroadcastChannelHandle,
  ChannelPair,
  MessageChannelPort,
} from "ttunlov:runtime/_channels/types";
import type { Disposable } from "ttunlov:shared/types";
import { createLocalChannelsBridge } from "ttunlov:runtime/_channels/local-bridge";
import { deserialize, serialize, StructuredCloneError } from "ttunlov:serialize/structured-clone";
import { createListenerRegistry } from "ttunlov:shared/listeners";

interface ChannelsHostChannel {
  call<Response>(operation: string, payload?: Readonly<Record<string, unknown>>): Response;
}

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_web_channels_bridge: ChannelsHostBridge;

interface InternalPortEntry {
  drainMessages(): void;
  markTransferred(): void;
}

interface InternalBroadcastEntry {
  drainBroadcasts(): void;
}

interface ChannelsRuntimeState {
  readonly activeBroadcastsById: Map<number, InternalBroadcastEntry>;
  readonly activePortsById: Map<number, InternalPortEntry>;
  readonly channel: ChannelsHostChannel;
  readonly transferredPortIds: Set<number>;
}

let cachedChannelsState: ChannelsRuntimeState | null = null;

function getChannelsState(): ChannelsRuntimeState {
  if (cachedChannelsState !== null) {
    return cachedChannelsState;
  }
  const channelsBridge =
    typeof __ttunlov_web_channels_bridge !== "undefined"
      ? __ttunlov_web_channels_bridge
      : createLocalChannelsBridge();
  const channel = __ttunlov_create_host_channel(channelsBridge, {
    defaultErrorName: "Error",
  });
  const activePortsById = new Map<number, InternalPortEntry>();
  const activeBroadcastsById = new Map<number, InternalBroadcastEntry>();
  const state: ChannelsRuntimeState = {
    activeBroadcastsById,
    activePortsById,
    channel,
    transferredPortIds: new Set<number>(),
  };
  channelsBridge.setPortWake((portId: number): void => {
    activePortsById.get(portId)?.drainMessages();
  });
  channelsBridge.setBroadcastWake((handleId: number): void => {
    activeBroadcastsById.get(handleId)?.drainBroadcasts();
  });
  cachedChannelsState = state;
  return state;
}

function readCandidatePortId(candidate: unknown): number | null {
  if (candidate === null || typeof candidate !== "object") {
    return null;
  }
  const portId = (candidate as { readonly portId?: unknown }).portId;
  return typeof portId === "number" ? portId : null;
}

function encodePayloadWithPorts(
  state: ChannelsRuntimeState,
  value: unknown,
  transfer?: readonly unknown[],
): string {
  const transferSet = new Set<object>();
  const transferredPortIds: number[] = [];
  if (transfer !== undefined) {
    for (let transferIndex = 0; transferIndex < transfer.length; transferIndex += 1) {
      const candidate = transfer[transferIndex];
      if (candidate !== null && typeof candidate === "object") {
        transferSet.add(candidate);
        const portId = readCandidatePortId(candidate);
        if (portId !== null) {
          transferredPortIds.push(portId);
        }
      }
    }
  }

  const encoded = serialize(value, {
    encodeTransferable(candidate: unknown) {
      const portId = readCandidatePortId(candidate);
      if (portId === null) {
        return null;
      }
      if (!transferSet.has(candidate as object)) {
        throw new StructuredCloneError("MessagePort must be transferred explicitly");
      }
      return { kind: "port", data: portId };
    },
    ...(transfer !== undefined ? { transfer } : {}),
  });

  for (let portIndex = 0; portIndex < transferredPortIds.length; portIndex += 1) {
    const portId = transferredPortIds[portIndex];
    if (portId !== undefined) {
      state.transferredPortIds.add(portId);
      const activeEntry = state.activePortsById.get(portId);
      if (activeEntry !== undefined) {
        activeEntry.markTransferred();
        state.activePortsById.delete(portId);
      }
    }
  }

  return encoded;
}

function decodePayloadWithPorts(
  state: ChannelsRuntimeState,
  payloadJSON: string,
): { readonly message: unknown; readonly ports: readonly MessageChannelPort[] } {
  const receivedPorts: MessageChannelPort[] = [];
  const message = deserialize(payloadJSON, {
    decodeTransferable(kind: string, data: unknown): unknown {
      if (kind !== "port") {
        throw new StructuredCloneError(`Unsupported transferable kind: ${kind}`);
      }
      const port = createPortHandle(state, Number(data));
      receivedPorts.push(port);
      return port;
    },
  });
  return { message, ports: receivedPorts };
}

function createPortHandle<Message = unknown>(
  state: ChannelsRuntimeState,
  portId: number,
): MessageChannelPort<Message> {
  let isClosed = false;
  let isStarted = false;
  let isTransferred = false;

  const listeners = createListenerRegistry<
    (message: Message, ports: readonly MessageChannelPort[]) => void
  >(() => {
    ensureStarted();
  });

  const internalEntry: InternalPortEntry = {
    drainMessages(): void {
      if (isClosed || isTransferred) {
        return;
      }
      const response = state.channel.call<{
        readonly messages: readonly { readonly payloadJson: string }[];
      }>("port_poll_messages", { portId });
      for (let messageIndex = 0; messageIndex < response.messages.length; messageIndex += 1) {
        const entry = response.messages[messageIndex];
        if (entry === undefined) {
          continue;
        }
        const decoded = decodePayloadWithPorts(state, entry.payloadJson);
        listeners.notify(decoded.message as Message, decoded.ports);
      }
    },
    markTransferred(): void {
      isTransferred = true;
    },
  };

  function ensureStarted(): void {
    if (isStarted || isClosed || isTransferred || state.transferredPortIds.has(portId)) {
      return;
    }
    isStarted = true;
    state.activePortsById.set(portId, internalEntry);
    state.channel.call<unknown>("port_start", { portId });
    // Drain immediately in case messages arrived before the first listener registered.
    internalEntry.drainMessages();
  }

  function close(): void {
    if (isClosed) {
      return;
    }
    isClosed = true;
    listeners.clear();
    state.activePortsById.delete(portId);
    state.channel.call<unknown>("port_close", { portId });
  }

  return {
    get disposed(): boolean {
      return isClosed;
    },
    portId,
    close,
    onMessage(
      listener: (message: Message, ports: readonly MessageChannelPort[]) => void,
    ): Disposable {
      return listeners.add(listener);
    },
    send(message: Message, transfer?: readonly unknown[]): void {
      if (isClosed || isTransferred || state.transferredPortIds.has(portId)) {
        return;
      }
      const payloadJSON = encodePayloadWithPorts(state, message, transfer);
      state.channel.call<unknown>("port_post_message", {
        portId,
        payloadJson: payloadJSON,
      });
    },
    [Symbol.dispose](): void {
      close();
    },
  };
}

/**
 * Wraps an existing native `portId` (received over worker/process IPC) as a
 * `MessageChannelPort`. Internal helper for `ttunlov:web/channels`.
 *
 * @internal
 * @param portId Native port identifier to wrap.
 * @returns Disposable `MessageChannelPort` bound to `portId`.
 */
export function __attachChannelPort<Message = unknown>(
  portId: number,
): MessageChannelPort<Message> {
  return createPortHandle<Message>(getChannelsState(), portId);
}

/**
 * Creates a connected bidirectional pair of message channel ports.
 *
 * @returns Pair containing `firstChannel` and `secondChannel`.
 * @throws `UnsupportedPlatformError` When the native channels bridge is unavailable.
 * @supports native
 *
 * @example
 * ```ts
 * import { createChannelPair } from "ttunlov:runtime/channels";
 *
 * const { firstChannel, secondChannel } = createChannelPair<{ text: string }>();
 * using subscription = secondChannel.onMessage((message) => {
 *   console.log(message.text);
 * });
 * firstChannel.send({ text: "hello" });
 * firstChannel.close();
 * secondChannel.close();
 * ```
 */
export function createChannelPair<Message = unknown>(): ChannelPair<Message> {
  const state = getChannelsState();
  const created = state.channel.call<{ readonly port1: number; readonly port2: number }>(
    "channel_create",
    {},
  );
  return {
    firstChannel: createPortHandle<Message>(state, created.port1),
    secondChannel: createPortHandle<Message>(state, created.port2),
  };
}

/**
 * Opens a named broadcast channel handle for one-to-many messaging across
 * handles sharing the same `name`.
 *
 * @param name Broadcast channel name.
 * @returns Disposable `BroadcastChannelHandle`.
 * @throws `UnsupportedPlatformError` When the native channels bridge is unavailable.
 * @supports native
 *
 * @example
 * ```ts
 * import { openBroadcastChannel } from "ttunlov:runtime/channels";
 *
 * using receiver = openBroadcastChannel<{ count: number }>("updates");
 * using sender = openBroadcastChannel<{ count: number }>("updates");
 * using subscription = receiver.onMessage((message) => {
 *   console.log(message.count);
 * });
 * sender.send({ count: 1 });
 * ```
 */
export function openBroadcastChannel<Message = unknown>(
  name: string,
): BroadcastChannelHandle<Message> {
  const state = getChannelsState();
  const channelName = String(name);
  const opened = state.channel.call<{ readonly handleId: number }>("broadcast_open", {
    name: channelName,
  });
  const handleId = opened.handleId;
  let isClosed = false;

  const listeners = createListenerRegistry<(message: Message) => void>();

  const internalEntry: InternalBroadcastEntry = {
    drainBroadcasts(): void {
      if (isClosed) {
        return;
      }
      const response = state.channel.call<{
        readonly messages: readonly { readonly payloadJson: string }[];
      }>("broadcast_poll", { handleId });
      for (let messageIndex = 0; messageIndex < response.messages.length; messageIndex += 1) {
        const entry = response.messages[messageIndex];
        if (entry === undefined) {
          continue;
        }
        const decoded = decodePayloadWithPorts(state, entry.payloadJson);
        listeners.notify(decoded.message as Message);
      }
    },
  };

  state.activeBroadcastsById.set(handleId, internalEntry);

  function close(): void {
    if (isClosed) {
      return;
    }
    isClosed = true;
    listeners.clear();
    state.activeBroadcastsById.delete(handleId);
    state.channel.call<unknown>("broadcast_close", { handleId });
  }

  return {
    get disposed(): boolean {
      return isClosed;
    },
    name: channelName,
    close,
    onMessage(listener: (message: Message) => void): Disposable {
      return listeners.add(listener);
    },
    send(message: Message): void {
      if (isClosed) {
        throw new Error("BroadcastChannel is closed");
      }
      const payloadJSON = encodePayloadWithPorts(state, message);
      state.channel.call<unknown>("broadcast_post", {
        handleId,
        payloadJson: payloadJSON,
      });
    },
    [Symbol.dispose](): void {
      close();
    },
  };
}
