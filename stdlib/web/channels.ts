/**
 * Installs `structuredClone`, `MessageChannel`, `MessagePort`, and `BroadcastChannel`
 * as thin veneers over `ttunlov:serialize/structured-clone` and
 * `ttunlov:runtime/channels`.
 *
 * @module ttunlov:web/channels
 * @internal
 */

import type { Broadcast, Channel } from "ttunlov:runtime/channels";
import {
  attachChannel,
  decodeChannelPayload,
  encodeChannelPayload,
  getChannelPortId,
  isChannelTransferred,
  registerWebMessagePort,
  setWebMessagePortFactory,
  subscribeChannelWithTransferred,
} from "ttunlov:runtime/_channels/operations";
import { createChannel, openBroadcast } from "ttunlov:runtime/channels";
import { StructuredCloneError } from "ttunlov:serialize/structured-clone";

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

class MessagePortImplementation extends EventTarget {
  #isStarted = false;
  #onMessageHandler: ((this: MessagePort, ev: MessageEvent) => unknown) | null = null;
  readonly #port: Channel;
  declare onmessage: ((this: MessagePort, ev: MessageEvent) => unknown) | null;
  onmessageerror: ((this: MessagePort, ev: MessageEvent) => unknown) | null = null;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- takes ownership of mutable Channel instance
  constructor(portOrId: Channel | number) {
    super();
    this.#port = typeof portOrId === "number" ? attachChannel(portOrId) : portOrId;
    const portId = getChannelPortId(this.#port);
    if (portId !== null) {
      registerWebMessagePort(this, portId);
    }

    Object.defineProperty(this, "onmessage", {
      get: (): ((this: MessagePort, ev: MessageEvent) => unknown) | null => this.#onMessageHandler,
      set: (handler: ((this: MessagePort, ev: MessageEvent) => unknown) | null): void => {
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
    if (this.#port.disposed) {
      return;
    }
    this.#port[Symbol.dispose]();
  }

  postMessage(
    message: unknown,
    transferOrOptions?: readonly unknown[] | { readonly transfer?: readonly unknown[] },
  ): void {
    if (this.#port.disposed || isChannelTransferred(this)) {
      return;
    }
    const transferList = Array.isArray(transferOrOptions)
      ? transferOrOptions
      : transferOrOptions !== undefined && "transfer" in transferOrOptions
        ? transferOrOptions.transfer
        : undefined;
    try {
      this.#port.postMessage(
        message,
        transferList === undefined ? undefined : { transfer: transferList },
      );
    } catch (error) {
      mapCloneError(error);
    }
  }

  start(): void {
    if (this.#isStarted || this.#port.disposed || isChannelTransferred(this)) {
      return;
    }
    this.#isStarted = true;
    subscribeChannelWithTransferred(this.#port, (message, ports) => {
      const wrappedPorts = ports.map((port) => new MessagePortImplementation(port));
      const event = new MessageEvent("message", {
        data: message,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MessagePortImplementation is the polyfill backing MessagePort
        ports: wrappedPorts as unknown as MessagePort[],
      });
      $ttunlov_dispatch_event(
        this,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MessagePort handler signature matches EventTarget dispatch
        this.#onMessageHandler as ((this: EventTarget, ev: MessageEvent) => unknown) | null,
        event,
      );
    });
  }
}

class MessageChannelImplementation {
  readonly port1: MessagePortImplementation;
  readonly port2: MessagePortImplementation;

  constructor() {
    const [firstChannel, secondChannel] = createChannel();
    this.port1 = new MessagePortImplementation(firstChannel);
    this.port2 = new MessagePortImplementation(secondChannel);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- BroadcastChannelImplementation event dispatch target
function attachBroadcastHandle(channel: BroadcastChannelImplementation): Broadcast {
  return openBroadcast(channel.name, {
    onMessage(message) {
      const event = new MessageEvent("message", { data: message });
      $ttunlov_dispatch_event(
        channel,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- BroadcastChannel handler signature matches EventTarget dispatch
        channel.onmessage as ((this: EventTarget, ev: MessageEvent) => unknown) | null,
        event,
      );
    },
  });
}

class BroadcastChannelImplementation extends EventTarget {
  readonly #handle: Broadcast;
  #isClosed = false;
  readonly name: string;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL BroadcastChannel handler signature
  onmessage: ((this: BroadcastChannel, ev: MessageEvent) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL BroadcastChannel handler signature
  onmessageerror: ((this: BroadcastChannel, ev: MessageEvent) => unknown) | null = null;

  constructor(name: string) {
    super();
    this.name = name;
    this.#handle = attachBroadcastHandle(this);
  }

  close(): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    this.#handle[Symbol.dispose]();
  }

  postMessage(message: unknown): void {
    if (this.#isClosed) {
      throw new DOMException("BroadcastChannel is closed", "InvalidStateError");
    }
    try {
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ttunlov Broadcast.postMessage is not window.postMessage
      this.#handle.postMessage(message);
    } catch (error) {
      mapCloneError(error);
    }
  }
}

function structuredCloneImpl<T>(value: T, options?: StructuredSerializeOptions): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- structured clone round-trip preserves T
  return decodeChannelPayload(
    encodeChannelPayload(value, options?.transfer, { mapDOMException: true }),
    { mapDOMException: true },
  ) as T;
}

/**
 * Installs `structuredClone`, `MessageChannel`, `MessagePort`, and `BroadcastChannel`
 * onto `globalThis` and registers the `MessagePort` reconstruction factory with
 * `ttunlov:runtime/_channels/operations`.
 */
export function installChannels(): void {
  setWebMessagePortFactory((channel) => new MessagePortImplementation(channel));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs Web globals onto globalThis
  const globalTarget = globalThis as unknown as ChannelsGlobalTarget;
  globalTarget.structuredClone = structuredCloneImpl;
  globalTarget.MessageChannel = MessageChannelImplementation;
  globalTarget.MessagePort = MessagePortImplementation;
  globalTarget.BroadcastChannel = BroadcastChannelImplementation;
}
