/**
 * `ttunlov:web/_internal`: Shared internal helpers for `stdlib/web/*` Web API
 * shims (composite abort wiring, AsyncContext wrapping, slice clamping, host
 * channel event draining, and binary message dispatch).
 * Not part of the public API surface.
 *
 * @module
 * @internal
 */

import { bytesFromSource } from "ttunlov:bytes/buffer";

/**
 * Minimal structural host-channel contract used by `stdlib/web/*` shims
 * without leaking internal ambient `__Ttunlov*` types in `.d.ts` declarations.
 */
export interface WebHostChannel {
  call<Response>(operation: string, payload?: Readonly<Record<string, unknown>>): Response;
}

/**
 * Callbacks for {@link sendMessagePayload} abstracting text vs binary send.
 */
export interface MessagePayloadSender {
  readonly sendText: (text: string) => void;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes Uint8Array directly to sendBinary
  readonly sendBinary: (bytes: Uint8Array) => void;
  readonly isOpen: () => boolean;
}

/**
 * Wraps `callback` in the active `AsyncContext.Snapshot` when available.
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic callback signature preserved verbatim
export function wrapWithAsyncContext<Callback extends (...args: never[]) => unknown>(
  callback: Callback,
): Callback {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- reads optional TC39 AsyncContext.Snapshot.wrap from globalThis
  const globalObject = globalThis as unknown as {
    readonly AsyncContext?: {
      readonly Snapshot?: {
        // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- generic callback signature preserved verbatim
        readonly wrap?: <Fn extends (...args: never[]) => unknown>(fn: Fn) => Fn;
      };
    };
  };
  const wrapFunction = globalObject.AsyncContext?.Snapshot?.wrap;
  return typeof wrapFunction === "function" ? wrapFunction(callback) : callback;
}

/**
 * Minimal structural abort-signal contract accepted by
 * {@link attachCompositeAbortListeners} so both ambient `AbortSignal` and local
 * `stdlib/web/core.ts` `AbortSignal` instances are assignable.
 */
export interface AbortSignalLike {
  readonly aborted: boolean;
  readonly reason: unknown;
  readonly addEventListener: (
    type: string,
    listener: () => void,
    options?: Readonly<{ readonly once?: boolean }>,
  ) => void;
  readonly removeEventListener: (type: string, listener: () => void) => void;
}

function createAbortSignalListener(
  sourceSignal: AbortSignalLike,
  onSettle: (reason: unknown) => void,
): () => void {
  return (): void => {
    onSettle(sourceSignal.reason);
  };
}

/**
 * Attaches one-shot abort listeners across `signals` so the first aborting
 * signal invokes `onAbort` once and detaches all remaining listeners.
 */
export function attachCompositeAbortListeners(
  signals: readonly AbortSignalLike[],
  onAbort: (reason: unknown) => void,
): void {
  let isSettled = false;
  const cleanups: (() => void)[] = [];

  const cleanupAll = (): void => {
    for (let index = 0; index < cleanups.length; index += 1) {
      const cleanup = cleanups[index];
      if (cleanup !== undefined) {
        cleanup();
      }
    }
    cleanups.length = 0;
  };

  const settle = (reason: unknown): void => {
    if (isSettled) {
      return;
    }
    isSettled = true;
    cleanupAll();
    onAbort(reason);
  };

  for (let index = 0; index < signals.length; index += 1) {
    const sourceSignal = signals[index];
    if (sourceSignal === undefined) {
      continue;
    }
    if (sourceSignal.aborted) {
      settle(sourceSignal.reason);
      return;
    }
    const listener = createAbortSignalListener(sourceSignal, settle);
    sourceSignal.addEventListener("abort", listener, { once: true });
    cleanups.push(() => {
      sourceSignal.removeEventListener("abort", listener);
    });
  }
}

/**
 * Clamps a relative byte slice offset (`Blob.slice`, `File.slice`, etc.) into
 * `[0, totalLength]`.
 */
export function clampSliceOffset(
  offset: number | undefined,
  totalLength: number,
  defaultValue: number,
): number {
  if (offset === undefined) {
    return defaultValue;
  }
  const numeric = offset;
  if (Number.isNaN(numeric)) {
    return 0;
  }
  const integer = Math.trunc(numeric);
  if (integer < 0) {
    return Math.max(totalLength + integer, 0);
  }
  return Math.min(integer, totalLength);
}

/**
 * Asserts that a lazily initialized native Web host channel is available.
 */
export function requireWebChannel<Channel>(channel: Channel | null, label: string): Channel {
  if (channel === null) {
    throw new TypeError(`${label} host channel is not initialized`);
  }
  return channel;
}

/**
 * Drains queued host events via `operation` (default `"drain_events"`) and
 * forwards each event record to `onEvent`.
 */
export function drainChannelEvents<EventRecord>(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- WebHostChannel has generic method signature
  channel: WebHostChannel | null,
  onEvent: (event: EventRecord) => void,
  operation = "drain_events",
): void {
  if (channel === null) {
    return;
  }
  const response = channel.call<
    readonly EventRecord[] | { readonly events?: readonly EventRecord[] }
  >(operation, {});
  const events = Array.isArray(response)
    ? response
    : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- non-array branch is object with optional events field
      (response as { readonly events?: readonly EventRecord[] }).events;
  if (!Array.isArray(events)) {
    return;
  }
  const eventList: readonly EventRecord[] = events;
  for (let index = 0; index < eventList.length; index += 1) {
    const record = eventList[index];
    if (record !== undefined) {
      onEvent(record);
    }
  }
}

/**
 * Paired `ReadableStream` and lazy controller accessor returned by {@link createControllerStream}.
 */
export interface ControllerStreamChannel<Chunk> {
  readonly stream: ReadableStream<Chunk>;
  readonly getController: () => ReadableStreamDefaultController<Chunk> | null;
}

/**
 * Copies entries from `record` whose values are not `undefined` into a new object.
 */
export function compactPayload(record: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const compacted: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      compacted[key] = value;
    }
  }
  return compacted;
}

/**
 * Creates a `ReadableStream<Chunk>` paired with its captured controller.
 */
export function createControllerStream<Chunk>(): ControllerStreamChannel<Chunk> {
  let capturedController: ReadableStreamDefaultController<Chunk> | null = null;
  const stream = new ReadableStream<Chunk>({
    start(controller) {
      capturedController = controller;
    },
  });
  return {
    stream,
    getController: () => capturedController,
  };
}

/**
 * Closes a `ReadableStreamDefaultController` if non-null, ignoring already-closed errors.
 */
export function safeCloseController<Chunk>(
  controller: ReadableStreamDefaultController<Chunk> | null,
): void {
  if (controller === null) {
    return;
  }
  try {
    controller.close();
  } catch {
    // Controller is already closed or errored.
  }
}

/**
 * Decodes inbound binary message bytes according to a WebSocket/RTCDataChannel
 * `binaryType` (`"arraybuffer"` vs `"blob"`).
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Uint8Array input is sliced into a fresh ArrayBuffer or Blob
export function decodeBinaryMessage(bytes: Uint8Array, binaryType: string): ArrayBuffer | Blob {
  if (binaryType === "arraybuffer") {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return new Blob([bytes]);
}

/**
 * Dispatches an outbound WebSocket/RTCDataChannel message payload (`string`,
 * `Blob`, `ArrayBuffer`, or `ArrayBufferView`) through `sender`.
 */
export function sendMessagePayload(
  data: string | Blob | ArrayBuffer | ArrayBufferView,
  sender: MessagePayloadSender,
): void {
  if (typeof data === "string") {
    sender.sendText(data);
    return;
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    void sendBlobPayload(data, sender);
    return;
  }
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    sender.sendBinary(bytesFromSource(data));
  }
}

async function sendBlobPayload(blob: Blob, sender: MessagePayloadSender): Promise<void> {
  const buffer = await blob.arrayBuffer();
  if (sender.isOpen()) {
    sender.sendBinary(new Uint8Array(buffer));
  }
}
