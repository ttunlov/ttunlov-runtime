/**
 * Implements WebTransport stream, error, and datagram classes along with stream builder helpers.
 *
 * @module
 * @internal
 */
/* oxlint-disable max-classes-per-file */

import { bytesFromSource } from "ttunlov:bytes/codec";
import { encodeBytes } from "ttunlov:encoding/hex";
import { safeCloseController } from "ttunlov:web/_internal";

import type { TrackedPendingRequests } from "./pending-requests.ts";

export interface ControllerStreamChannel<T> {
  readonly stream: ReadableStream<T>;
  readonly getController: () => ReadableStreamDefaultController<T> | null;
}

export function closeWebTransportControllers(
  controllers: readonly (ReadableStreamDefaultController<unknown> | null)[],
): void {
  for (let index = 0; index < controllers.length; index += 1) {
    safeCloseController(controllers[index] ?? null);
  }
}

export class WebTransportErrorImpl extends DOMException {
  readonly source: WebTransportErrorSource;
  readonly streamErrorCode: number | null;

  constructor(message?: string, options?: WebTransportErrorOptions) {
    super(message ?? "", "WebTransportError");
    this.source = options?.source ?? "session";
    this.streamErrorCode = options?.streamErrorCode ?? null;
  }
}

export class WebTransportReceiveStreamImpl extends ReadableStream<Uint8Array> {}

export class WebTransportSendStreamImpl extends WritableStream<Uint8Array> {
  sendOrder = 0;
}

export class WebTransportBidirectionalStreamImpl {
  readonly readable: WebTransportReceiveStream;
  readonly writable: WebTransportSendStream;

  constructor(readable: WebTransportReceiveStream, writable: WebTransportSendStream) {
    this.readable = readable;
    this.writable = writable;
  }
}

export class WebTransportDatagramDuplexStreamImpl {
  incomingHighWaterMark = 1024;
  incomingMaxAge: number | null = null;
  readonly maxDatagramSize: number;
  outgoingHighWaterMark = 1024;
  outgoingMaxAge: number | null = null;
  readonly readable: ReadableStream<Uint8Array>;
  readonly writable: WritableStream<Uint8Array>;

  constructor(
    maxDatagramSize: number,
    readable: ReadableStream<Uint8Array>,
    writable: WritableStream<Uint8Array>,
  ) {
    this.maxDatagramSize = maxDatagramSize;
    this.readable = readable;
    this.writable = writable;
  }
}

export function buildWebTransportReceiveStream(
  channel: __TtunlovHostChannel,
  transportId: number,
  streamId: number,
  pendingRequests: TrackedPendingRequests,
): WebTransportReceiveStream {
  return $ttunlov_create_pull_stream(
    pendingRequests,
    (requestId) => {
      pendingRequests.trackStreamRequest(streamId, requestId);
      channel.call<unknown>("stream_read", { transportId, streamId, requestId });
    },
    () => {
      try {
        channel.call<unknown>("stream_reset", { streamId, errorCode: 0 });
      } catch {
        // Ignore if already closed.
      }
    },
    WebTransportReceiveStreamImpl,
  ) as unknown as WebTransportReceiveStream;
}

export function buildWebTransportSendStream(
  channel: __TtunlovHostChannel,
  streamId: number,
  sendOrder: number,
): WebTransportSendStream {
  const stream = new WebTransportSendStreamImpl({
    write(chunk): void {
      const bytes = bytesFromSource(chunk);
      channel.callBinary("stream_write", { streamId }, bytes);
    },
    close(): void {
      channel.call<unknown>("stream_close_write", { streamId });
    },
    abort(): void {
      channel.call<unknown>("stream_reset", { streamId, errorCode: 0 });
    },
  });
  stream.sendOrder = sendOrder;
  return stream as unknown as WebTransportSendStream;
}

export function encodeServerCertificateHashes(
  hashesInput: readonly WebTransportHash[] | undefined,
): { algorithm?: string; valueHex: string }[] {
  const hashes: { algorithm?: string; valueHex: string }[] = [];
  if (hashesInput === undefined) {
    return hashes;
  }
  for (let index = 0; index < hashesInput.length; index += 1) {
    const hash = hashesInput[index];
    if (hash !== undefined && hash.value !== undefined) {
      const bytes = bytesFromSource(hash.value);
      const entry: { algorithm?: string; valueHex: string } = {
        valueHex: encodeBytes(bytes),
      };
      if (hash.algorithm !== undefined) {
        entry.algorithm = hash.algorithm;
      }
      hashes.push(entry);
    }
  }
  return hashes;
}
