/* oxlint-disable max-classes-per-file */
/**
 * Installs `structuredClone`, `MessageChannel`, `MessagePort`, and `BroadcastChannel`
 * as thin veneers over `ttunlov:serialize/structured-clone` and
 * `ttunlov:runtime/channels`.
 *
 * @module
 * @internal
 */

import type { BroadcastChannelHandle, MessageChannelPort } from "ttunlov:runtime/channels";
import { attachChannelPort } from "ttunlov:runtime/_channels/operations";
import { createChannelPair, openBroadcastChannel } from "ttunlov:runtime/channels";
import { deserialize, serialize, StructuredCloneError } from "ttunlov:serialize/structured-clone";

/** Native host bridge contract for messaging channel RPC calls. */
export interface WebChannelsNativeBridge {
  __ttunlov_channels_broadcast_wake?: (handleId: number) => void;
  __ttunlov_channels_port_wake?: (portId: number) => void;
  web_channels_call(operation: string, payloadJSON: string): string;
}

interface ChannelsGlobalTarget {
  BroadcastChannel: unknown;
  MessageChannel: unknown;
  MessagePort: unknown;
  structuredClone: unknown;
}

function mapCloneError(error: unknown): never {
  if (error instanceof StructuredCloneError) {
    throw new DOMException(error.message, "DataCloneError");
  }
  throw error;
}

function encodeWebPayload(value: unknown, transfer?: readonly unknown[]): string {
  const transferSet = new Set<object>();
  const transferredPorts: MessagePortImplementation[] = [];
  if (transfer !== undefined) {
    for (let transferIndex = 0; transferIndex < transfer.length; transferIndex += 1) {
      const candidate = transfer[transferIndex];
      if (candidate !== null && typeof candidate === "object") {
        transferSet.add(candidate);
        if (candidate instanceof MessagePortImplementation) {
          transferredPorts.push(candidate);
        }
      }
    }
  }

  let encoded: string;
  try {
    encoded = serialize(value, {
      encodeTransferable(candidate: unknown) {
        if (
          candidate !== null &&
          typeof candidate === "object" &&
          typeof (candidate as { readonly portId?: unknown }).portId === "number"
        ) {
          if (!transferSet.has(candidate)) {
            throw new StructuredCloneError("MessagePort must be transferred explicitly");
          }
          return {
            kind: "port",
            data: (candidate as { readonly portId: number }).portId,
          };
        }
        return null;
      },
      ...(transfer !== undefined ? { transfer } : {}),
    });
  } catch (error) {
    mapCloneError(error);
  }

  for (let portIndex = 0; portIndex < transferredPorts.length; portIndex += 1) {
    const port = transferredPorts[portIndex];
    if (port !== undefined) {
      port.isTransferred = true;
    }
  }

  return encoded;
}

function decodeWebPayload(encodedJSON: string): unknown {
  try {
    return deserialize(encodedJSON, {
      decodeTransferable(kind: string, data: unknown): unknown {
        if (kind !== "port") {
          throw new StructuredCloneError(`Unsupported transferable kind: ${kind}`);
        }
        return new MessagePortImplementation(Number(data));
      },
    });
  } catch (error) {
    mapCloneError(error);
  }
}

class MessagePortImplementation extends EventTarget {
  #isClosed = false;
  #isStarted = false;
  #onMessageHandler: ((this: MessagePort, ev: MessageEvent<unknown>) => unknown) | null = null;
  readonly #port: MessageChannelPort<unknown>;
  isTransferred = false;
  declare onmessage: ((this: MessagePort, ev: MessageEvent<unknown>) => unknown) | null;
  onmessageerror: ((this: MessagePort, ev: MessageEvent<unknown>) => unknown) | null = null;
  readonly portId: number;

  constructor(portOrId: MessageChannelPort<unknown> | number) {
    super();
    this.#port = typeof portOrId === "number" ? attachChannelPort<unknown>(portOrId) : portOrId;
    this.portId = this.#port.portId;

    Object.defineProperty(this, "onmessage", {
      get: (): ((this: MessagePort, ev: MessageEvent<unknown>) => unknown) | null =>
        this.#onMessageHandler,
      set: (handler: ((this: MessagePort, ev: MessageEvent<unknown>) => unknown) | null): void => {
        this.#onMessageHandler = handler;
        if (handler !== null) {
          this.start();
        }
      },
      configurable: true,
      enumerable: true,
    });
  }

  close(): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    this.#port.close();
  }

  postMessage(
    message: unknown,
    transferOrOptions?: readonly unknown[] | { readonly transfer?: readonly unknown[] },
  ): void {
    if (this.#isClosed || this.isTransferred) {
      return;
    }
    const transferList = Array.isArray(transferOrOptions)
      ? transferOrOptions
      : (transferOrOptions as { readonly transfer?: readonly unknown[] } | undefined)?.transfer;
    try {
      this.#port.send(message, transferList);
    } catch (error) {
      mapCloneError(error);
    }
    if (transferList !== undefined) {
      for (let transferIndex = 0; transferIndex < transferList.length; transferIndex += 1) {
        const candidate = transferList[transferIndex];
        if (candidate instanceof MessagePortImplementation) {
          candidate.isTransferred = true;
        }
      }
    }
  }

  start(): void {
    if (this.#isStarted || this.#isClosed || this.isTransferred) {
      return;
    }
    this.#isStarted = true;
    this.#port.onMessage((message, ports) => {
      const wrappedPorts = ports.map((port) => new MessagePortImplementation(port));
      const event = new MessageEvent("message", {
        data: message,
        ports: wrappedPorts as unknown as MessagePort[],
      });
      $ttunlov_dispatch_event(
        this,
        this.#onMessageHandler as
          | ((this: EventTarget, ev: MessageEvent<unknown>) => unknown)
          | null,
        event,
      );
    });
  }
}

class MessageChannelImplementation {
  readonly port1: MessagePortImplementation;
  readonly port2: MessagePortImplementation;

  constructor() {
    const pair = createChannelPair<unknown>();
    this.port1 = new MessagePortImplementation(pair.firstChannel);
    this.port2 = new MessagePortImplementation(pair.secondChannel);
  }
}

class BroadcastChannelImplementation extends EventTarget {
  readonly #handle: BroadcastChannelHandle<unknown>;
  #isClosed = false;
  readonly name: string;
  onmessage: ((this: BroadcastChannel, ev: MessageEvent<unknown>) => unknown) | null = null;
  onmessageerror: ((this: BroadcastChannel, ev: MessageEvent<unknown>) => unknown) | null = null;

  constructor(name: string) {
    super();
    this.name = String(name);
    this.#handle = openBroadcastChannel<unknown>(this.name);
    this.#handle.onMessage((message) => {
      const event = new MessageEvent("message", { data: message });
      $ttunlov_dispatch_event(
        this,
        this.onmessage as ((this: EventTarget, ev: MessageEvent<unknown>) => unknown) | null,
        event,
      );
    });
  }

  close(): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    this.#handle.close();
  }

  postMessage(message: unknown): void {
    if (this.#isClosed) {
      throw new DOMException("BroadcastChannel is closed", "InvalidStateError");
    }
    try {
      this.#handle.send(message);
    } catch (error) {
      mapCloneError(error);
    }
  }
}

function encodeChannelMessage(value: unknown, transfer?: readonly unknown[]): string {
  return encodeWebPayload(value, transfer);
}

function decodeChannelMessage(encodedJSON: string): unknown {
  return decodeWebPayload(encodedJSON);
}

/**
 * Installs `structuredClone`, `MessageChannel`, `MessagePort`, and `BroadcastChannel`
 * onto `globalThis` and returns payload encode/decode helpers used by
 * `RuntimeConcurrency`.
 *
 * @param _native Unused native bridge parameter retained for host bootstrap compatibility.
 */
export function installChannels(_native: WebChannelsNativeBridge): {
  decode(encodedJSON: string): unknown;
  encode(value: unknown, transfer?: readonly unknown[]): string;
} {
  const globalTarget = globalThis as unknown as ChannelsGlobalTarget;
  globalTarget.structuredClone = function structuredCloneImpl<T>(
    value: T,
    options?: StructuredSerializeOptions,
  ): T {
    return decodeChannelMessage(encodeChannelMessage(value, options?.transfer)) as T;
  };
  globalTarget.MessageChannel = MessageChannelImplementation;
  globalTarget.MessagePort = MessagePortImplementation;
  globalTarget.BroadcastChannel = BroadcastChannelImplementation;

  return { decode: decodeChannelMessage, encode: encodeChannelMessage };
}
