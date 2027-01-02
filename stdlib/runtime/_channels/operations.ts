/**
 * Structured-clone channel lifecycle, transferable endpoint encoding, and
 * named broadcast operations for `ttunlov:runtime/channels`.
 *
 * @module ttunlov:runtime/_channels/operations
 * @internal
 */

import type { ChannelsHostBridge } from "ttunlov:runtime/_channels/local-bridge";
import type {
  Broadcast,
  BroadcastOptions,
  Channel,
  ChannelMessageHandler,
  PostMessageOptions,
} from "ttunlov:runtime/_channels/types";
import type { Disposable } from "ttunlov:shared/types";
import { createLocalChannelsBridge } from "ttunlov:runtime/_channels/local-bridge";
import { ChannelError } from "ttunlov:runtime/_channels/types";
import { deserialize, serialize, StructuredCloneError } from "ttunlov:serialize/structured-clone";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_runtime_channels_bridge: ChannelsHostBridge;

interface InternalChannelEntry {
  drainMessages(): void;
  markTransferred(): void;
}

interface InternalBroadcastEntry {
  drainBroadcasts(): void;
}

interface ChannelsRuntimeState {
  readonly activeBroadcastsById: Map<number, InternalBroadcastEntry>;
  readonly activePortsById: Map<number, InternalChannelEntry>;
  readonly channel: __TtunlovHostChannel;
  readonly transferredPortIds: Set<number>;
}

type InternalPortMessageListener = (
  message: unknown,
  transferredChannels: readonly Readonly<Channel>[],
) => void;

interface ChannelsRegistry {
  cachedChannelsState: ChannelsRuntimeState | null;
  readonly channelInternalSubscribers: WeakMap<
    object,
    (listener: InternalPortMessageListener) => Disposable
  >;
  readonly channelPortIds: WeakMap<object, number>;
  readonly transferredHandles: WeakSet<object>;
  webMessagePortFactory: ((channel: Readonly<Channel>) => object) | null;
  readonly webMessagePortIds: WeakMap<object, number>;
}

const CHANNELS_REGISTRY_SYMBOL = Symbol.for("ttunlov.runtime.channels.registry");

function getChannelsRegistry(): ChannelsRegistry {
  const existing: unknown = Reflect.get(globalThis, CHANNELS_REGISTRY_SYMBOL);
  if (existing !== undefined) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- realm-global Symbol.for slot stores only ChannelsRegistry instances written here
    return existing as ChannelsRegistry;
  }
  const registry: ChannelsRegistry = {
    cachedChannelsState: null,
    channelInternalSubscribers: new WeakMap<
      object,
      (listener: InternalPortMessageListener) => Disposable
    >(),
    channelPortIds: new WeakMap<object, number>(),
    transferredHandles: new WeakSet<object>(),
    webMessagePortFactory: null,
    webMessagePortIds: new WeakMap<object, number>(),
  };
  Reflect.set(globalThis, CHANNELS_REGISTRY_SYMBOL, registry);
  return registry;
}

function getChannelsState(): ChannelsRuntimeState {
  const registry = getChannelsRegistry();
  if (registry.cachedChannelsState !== null) {
    return registry.cachedChannelsState;
  }
  const channelsBridge =
    typeof $ttunlov_runtime_channels_bridge === "undefined"
      ? createLocalChannelsBridge()
      : $ttunlov_runtime_channels_bridge;
  const channel = $ttunlov_create_host_channel(channelsBridge, {
    defaultErrorName: "ChannelError",
    errorConstructors: {
      ChannelError,
      UnsupportedPlatformError,
    },
  });
  const activePortsById = new Map<number, InternalChannelEntry>();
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
  registry.cachedChannelsState = state;
  return state;
}

/**
 * Registers a Web `MessagePort` wrapper object and its backing native port
 * identifier so transferable encoding can recognize and neuter it.
 *
 * @internal
 */
export function registerWebMessagePort(wrapper: object, portId: number): void {
  getChannelsRegistry().webMessagePortIds.set(wrapper, portId);
}

/**
 * Registers the factory used to reconstruct Web `MessagePort` instances when
 * decoding transferred `"port"` payloads.
 *
 * @internal
 */
export function setWebMessagePortFactory(factory: (channel: Readonly<Channel>) => object): void {
  getChannelsRegistry().webMessagePortFactory = factory;
}

/**
 * Returns the native port identifier backing a `Channel` or a registered Web
 * `MessagePort` wrapper, or `null` if `candidate` is not a channel handle.
 *
 * @internal
 */
export function getChannelPortId(candidate: unknown): number | null {
  if (candidate === null || typeof candidate !== "object") {
    return null;
  }
  const registry = getChannelsRegistry();
  const mappedId =
    registry.channelPortIds.get(candidate) ?? registry.webMessagePortIds.get(candidate);
  return mappedId ?? null;
}

/**
 * Returns `true` when `candidate` is a native `ttunlov:runtime/channels` `Channel`.
 *
 * @internal
 */
export function isChannelHandle(candidate: unknown): boolean {
  return (
    candidate !== null &&
    typeof candidate === "object" &&
    getChannelsRegistry().channelPortIds.has(candidate)
  );
}

/**
 * Returns `true` when `candidate` or its backing port identifier has been
 * transferred out of the current realm.
 *
 * @internal
 */
export function isChannelTransferred(candidate: unknown): boolean {
  if (candidate === null || typeof candidate !== "object") {
    return false;
  }
  const registry = getChannelsRegistry();
  if (registry.transferredHandles.has(candidate)) {
    return true;
  }
  const portId = getChannelPortId(candidate);
  return (
    portId !== null &&
    registry.cachedChannelsState !== null &&
    registry.cachedChannelsState.transferredPortIds.has(portId)
  );
}

/**
 * Subscribes an internal listener receiving both the decoded message and any
 * transferred `Channel` endpoints. Used by `stdlib/web/channels.ts` to populate
 * `MessageEvent.ports`.
 *
 * @internal
 */
export function subscribeChannelWithTransferred(
  channel: Readonly<Channel<unknown, unknown>>,
  listener: InternalPortMessageListener,
): Disposable {
  const subscribe = getChannelsRegistry().channelInternalSubscribers.get(channel);
  if (subscribe === undefined) {
    throw new ChannelError("Invalid channel handle");
  }
  return subscribe(listener);
}

function mapCloneError(error: unknown, shouldMapDOMException: boolean): never {
  if (shouldMapDOMException && error instanceof StructuredCloneError) {
    throw new DOMException(error.message, "DataCloneError");
  }
  throw error;
}

/**
 * Serializes a value and optional transferable list for channel, Web
 * `MessagePort`, `structuredClone`, and worker IPC transport.
 *
 * @internal
 */
export function encodeChannelPayload(
  value: unknown,
  transfer?: readonly unknown[],
  options?: { readonly mapDOMException?: boolean },
): string {
  const registry = getChannelsRegistry();
  const state = getChannelsState();
  const transferSet = new Set<object>();
  const transferredObjects: object[] = [];
  const transferredPortIds: number[] = [];
  if (transfer !== undefined) {
    for (let transferIndex = 0; transferIndex < transfer.length; transferIndex += 1) {
      const candidate = transfer[transferIndex];
      if (candidate !== null && typeof candidate === "object") {
        transferSet.add(candidate);
        const portId = getChannelPortId(candidate);
        if (portId !== null) {
          transferredObjects.push(candidate);
          transferredPortIds.push(portId);
        }
      }
    }
  }

  let encoded: string;
  try {
    encoded = serialize(value, {
      encodeTransferable(candidate: unknown) {
        if (candidate === null || typeof candidate !== "object") {
          return null;
        }
        const channelPortId = registry.channelPortIds.get(candidate);
        if (channelPortId !== undefined) {
          if (!transferSet.has(candidate)) {
            throw new StructuredCloneError("Channel must be transferred explicitly");
          }
          return { kind: "channel", data: channelPortId };
        }
        const webPortId = registry.webMessagePortIds.get(candidate);
        if (webPortId !== undefined) {
          if (!transferSet.has(candidate)) {
            throw new StructuredCloneError("MessagePort must be transferred explicitly");
          }
          return { kind: "port", data: webPortId };
        }
        return null;
      },
      ...(transfer === undefined ? {} : { transfer }),
    });
  } catch (error: unknown) {
    mapCloneError(error, options?.mapDOMException === true);
  }

  for (let objectIndex = 0; objectIndex < transferredObjects.length; objectIndex += 1) {
    const transferredObject = transferredObjects[objectIndex];
    if (transferredObject !== undefined) {
      registry.transferredHandles.add(transferredObject);
    }
  }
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
  payloadJSON: string,
  shouldMapDOMException: boolean,
): { readonly message: unknown; readonly ports: readonly Channel[] } {
  const registry = getChannelsRegistry();
  const state = getChannelsState();
  const receivedPorts: Channel[] = [];
  let message: unknown;
  try {
    message = deserialize(payloadJSON, {
      decodeTransferable(kind: string, data: unknown): unknown {
        if (kind !== "port" && kind !== "channel") {
          throw new StructuredCloneError(`Unsupported transferable kind: ${kind}`);
        }
        const portId = Number(data);
        state.transferredPortIds.delete(portId);
        const channel = createChannelHandle(portId);
        receivedPorts.push(channel);
        if (kind === "port" && registry.webMessagePortFactory !== null) {
          return registry.webMessagePortFactory(channel);
        }
        return channel;
      },
    });
  } catch (error: unknown) {
    mapCloneError(error, shouldMapDOMException);
  }
  return { message, ports: receivedPorts };
}

/**
 * Deserializes a structured-clone payload produced by `encodeChannelPayload`,
 * reconstructing transferred `Channel` and Web `MessagePort` endpoints.
 *
 * @internal
 */
export function decodeChannelPayload(
  payloadJSON: string,
  options?: { readonly mapDOMException?: boolean },
): unknown {
  return decodePayloadWithPorts(payloadJSON, options?.mapDOMException === true).message;
}

function createChannelHandle<Outgoing = unknown, Incoming = Outgoing>(
  portId: number,
): Channel<Outgoing, Incoming> {
  const state = getChannelsState();
  let isClosed = false;
  let isStarted = false;
  let isTransferred = false;

  const listeners = createListenerRegistry<InternalPortMessageListener>(() => {
    ensureStarted();
  });

  const internalEntry: InternalChannelEntry = {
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
        const decoded = decodePayloadWithPorts(entry.payloadJson, false);
        listeners.notify(decoded.message, decoded.ports);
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
    state.channel.call("port_start", { portId });
    // Drain immediately in case messages arrived before the first listener registered.
    internalEntry.drainMessages();
  }

  function dispose(): void {
    if (isClosed) {
      return;
    }
    isClosed = true;
    listeners.clear();
    state.activePortsById.delete(portId);
    state.channel.call("port_close", { portId });
  }

  const handle: Channel<Outgoing, Incoming> = {
    get disposed(): boolean {
      return isClosed;
    },
    onMessage(handler: ChannelMessageHandler<Incoming>): Disposable {
      return listeners.add((message) => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- structured-clone IPC deserialization boundary yields unknown for caller-typed Incoming
        void handler(message as Incoming);
      });
    },
    postMessage(message: Outgoing, options?: PostMessageOptions): void {
      if (
        isClosed ||
        isTransferred ||
        getChannelsRegistry().transferredHandles.has(handle) ||
        state.transferredPortIds.has(portId)
      ) {
        return;
      }
      const payloadJSON = encodeChannelPayload(message, options?.transfer);
      state.channel.call("port_post_message", {
        portId,
        payloadJson: payloadJSON,
      });
    },
    [Symbol.dispose](): void {
      dispose();
    },
  };

  const registry = getChannelsRegistry();
  registry.channelPortIds.set(handle, portId);
  registry.channelInternalSubscribers.set(handle, (listener) => listeners.add(listener));
  return handle;
}

/**
 * Wraps an existing native `portId` (received over worker/process IPC) as a
 * `Channel`. Internal helper for `stdlib/web/channels.ts`.
 *
 * @internal
 * @param portId Native port identifier to wrap.
 * @returns Disposable `Channel` bound to `portId`.
 */
export function attachChannel<Outgoing = unknown, Incoming = Outgoing>(
  portId: number,
): Channel<Outgoing, Incoming> {
  return createChannelHandle<Outgoing, Incoming>(portId);
}

/**
 * Creates a connected bidirectional pair of `Channel` endpoints.
 *
 * @returns Tuple `[firstEndpoint, secondEndpoint]` typed symmetrically as
 *   `[Channel<Message>, Channel<Message>]` or asymmetrically as
 *   `[Channel<Outgoing, Incoming>, Channel<Incoming, Outgoing>]`.
 * @throws `UnsupportedPlatformError` When the native channels bridge is unavailable.
 * @supports native
 *
 * @example
 * ```ts
 * import { createChannel } from "ttunlov:runtime/channels";
 *
 * const [left, right] = createChannel<{ text: string }>();
 * using _left = left;
 * using _right = right;
 * using subscription = right.onMessage((message) => {
 *   console.log(message.text);
 * });
 * left.postMessage({ text: "hello" });
 * ```
 */
export function createChannel<Outgoing = unknown, Incoming = Outgoing>(): readonly [
  Channel<Outgoing, Incoming>,
  Channel<Incoming, Outgoing>,
] {
  const state = getChannelsState();
  const created = state.channel.call<{ readonly port1: number; readonly port2: number }>(
    "channel_create",
    {},
  );
  return [
    createChannelHandle<Outgoing, Incoming>(created.port1),
    createChannelHandle<Incoming, Outgoing>(created.port2),
  ];
}

/**
 * Opens a named broadcast handle for one-to-many messaging across handles
 * sharing the same `name`.
 *
 * @param name Broadcast channel name.
 * @param options Optional initial `onMessage` listener.
 * @returns Disposable `Broadcast` handle.
 * @throws `UnsupportedPlatformError` When the native channels bridge is unavailable.
 * @supports native
 *
 * @example
 * ```ts
 * import { openBroadcast } from "ttunlov:runtime/channels";
 *
 * using receiver = openBroadcast<{ count: number }>("updates", {
 *   onMessage(message) {
 *     console.log(message.count);
 *   },
 * });
 * using sender = openBroadcast<{ count: number }>("updates");
 * sender.postMessage({ count: 1 });
 * ```
 */
export function openBroadcast<Message = unknown>(
  name: string,
  options?: BroadcastOptions<Message>,
): Broadcast<Message> {
  const state = getChannelsState();
  const channelName = name;
  const opened = state.channel.call<{ readonly handleId: number }>("broadcast_open", {
    name: channelName,
  });
  const handleId = opened.handleId;
  let isClosed = false;

  const listeners = createListenerRegistry<ChannelMessageHandler<Message>>();
  if (options?.onMessage !== undefined) {
    listeners.add(options.onMessage);
  }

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
        const decoded = decodePayloadWithPorts(entry.payloadJson, false);
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- structured-clone broadcast deserialization boundary yields unknown for caller-typed Message
        listeners.notify(decoded.message as Message);
      }
    },
  };

  state.activeBroadcastsById.set(handleId, internalEntry);

  function dispose(): void {
    if (isClosed) {
      return;
    }
    isClosed = true;
    listeners.clear();
    state.activeBroadcastsById.delete(handleId);
    state.channel.call("broadcast_close", { handleId });
  }

  return {
    get disposed(): boolean {
      return isClosed;
    },
    name: channelName,
    onMessage: (handler) => listeners.add(handler),
    postMessage(message: Message): void {
      if (isClosed) {
        throw new ChannelError("Broadcast handle is disposed");
      }
      const payloadJSON = encodeChannelPayload(message);
      state.channel.call("broadcast_post", {
        handleId,
        payloadJson: payloadJSON,
      });
    },
    [Symbol.dispose](): void {
      dispose();
    },
  };
}
