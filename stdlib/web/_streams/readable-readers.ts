/** Default and BYOB reader implementations for `ReadableStream`.
 *
 * @module ttunlov:web/_streams/readable-readers
 * @internal
 */
import type { ReadableByteStreamController, ReadableStream } from "./readable.ts";
import type { ByobReadRequest, Deferred, LocalByobReadOptions, LocalReadResult } from "./types.ts";
import {
  DEFAULT_MINIMUM_BYOB_READ_BYTES,
  READABLE_STREAM_BRAND,
  createDeferred,
  rejectWithReason,
  resolveByobView,
} from "./types.ts";

/** Union of readable stream reader implementations. */
export type AnyReadableReader = ReadableStreamDefaultReader | ReadableStreamBYOBReader;

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- shifts and rejects entries from readRequests queue in place
function rejectReadRequests(readRequests: Deferred<LocalReadResult>[], reason: unknown): void {
  while (readRequests.length > 0) {
    const pendingRequest = readRequests.shift();
    if (pendingRequest) {
      pendingRequest.reject(reason);
    }
  }
}

/** Settles all pending read requests and the closed promise on a reader. */
export function settleReaderRequests(
  reader: AnyReadableReader,
  mode: "close" | "error",
  reason?: unknown,
): void {
  if (mode === "close") {
    while (reader.readRequests.length > 0) {
      const pendingRequest = reader.readRequests.shift();
      if (pendingRequest) {
        pendingRequest.resolve({ done: true, value: undefined });
      }
    }
    reader.closedDeferred.resolve();
    return;
  }
  rejectReadRequests(reader.readRequests, reason);
  reader.closedDeferred.reject(reason);
}

class ReadableReaderBase {
  closedDeferred: Deferred<void>;
  readRequests: Deferred<LocalReadResult>[];
  stream: ReadableStream | null;

  constructor(stream: ReadableStream, requireByteStream: boolean) {
    if (typeof stream !== "object" || stream === null || !(READABLE_STREAM_BRAND in stream)) {
      throw new TypeError("Expected ReadableStream");
    }
    if (requireByteStream && !stream.isByteStream) {
      throw new TypeError("Cannot get BYOB reader on a non-byte ReadableStream");
    }
    if (stream.locked) {
      throw new TypeError("ReadableStream is already locked");
    }
    this.stream = stream;
    this.readRequests = [];
    this.closedDeferred = createDeferred<void>();
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ReadableReaderBase is only subclassed by AnyReadableReader members
    stream.reader = this as unknown as AnyReadableReader;
    if (stream.streamState === "closed") {
      this.closedDeferred.resolve();
    } else if (stream.streamState === "errored") {
      this.closedDeferred.reject(stream.storedError);
    }
  }

  cancel(reason?: unknown): Promise<unknown> {
    if (!this.stream) {
      return Promise.reject(new TypeError("Reader lock has been released"));
    }
    return this.stream.cancelInternal(reason);
  }

  get closed(): Promise<void> {
    return this.closedDeferred.promise;
  }

  releaseLock(): void {
    if (!this.stream) {
      return;
    }
    this.stream.reader = null;
    this.stream = null;
  }
}

/** Default reader for both object and byte `ReadableStream` instances. */
export class ReadableStreamDefaultReader extends ReadableReaderBase {
  constructor(stream: ReadableStream) {
    super(stream, false);
  }

  read(): Promise<LocalReadResult> {
    const stream = this.stream;
    if (!stream) {
      return Promise.reject(new TypeError("Reader lock has been released"));
    }
    if (stream.streamState === "errored") {
      return rejectWithReason(stream.storedError);
    }
    const controller = stream.controller;
    if (controller.queue.length > 0) {
      return Promise.resolve({ done: false, value: controller.dequeueChunk() });
    }
    if (stream.streamState === "closed") {
      return Promise.resolve({ done: true, value: undefined });
    }
    const readRequest = createDeferred<LocalReadResult>();
    this.readRequests.push(readRequest);
    controller.callPullIfNeeded();
    return readRequest.promise;
  }

  override releaseLock(): void {
    if (!this.stream) {
      return;
    }
    if (this.readRequests.length > 0) {
      rejectReadRequests(
        this.readRequests,
        new TypeError("Reader released while read was pending"),
      );
    }
    super.releaseLock();
  }
}

/** Reader that fills caller-supplied views from byte-mode `ReadableStream` instances. */
export class ReadableStreamBYOBReader extends ReadableReaderBase {
  constructor(stream: ReadableStream) {
    super(stream, true);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- BYOB read fills caller-supplied ArrayBufferView in place
  read(view: ArrayBufferView, options?: LocalByobReadOptions): Promise<LocalReadResult> {
    const stream = this.stream;
    if (!stream) {
      return Promise.reject(new TypeError("Reader lock has been released"));
    }
    if (!ArrayBuffer.isView(view) || view.byteLength === 0) {
      return Promise.reject(new TypeError("BYOB read requires a non-empty ArrayBufferView"));
    }
    const minimumBytes =
      options && options.min !== undefined ? options.min : DEFAULT_MINIMUM_BYOB_READ_BYTES;
    if (
      !Number.isInteger(minimumBytes) ||
      minimumBytes < DEFAULT_MINIMUM_BYOB_READ_BYTES ||
      minimumBytes > view.byteLength
    ) {
      return Promise.reject(new RangeError("Invalid min option for BYOB read"));
    }
    if (stream.streamState === "errored") {
      return rejectWithReason(stream.storedError);
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- BYOB reader constructor enforces stream.isByteStream
    const controller = stream.controller as ReadableByteStreamController;
    const deferredRead = createDeferred<LocalReadResult>();
    const byobRequest: ByobReadRequest = {
      promise: deferredRead.promise,
      resolve: deferredRead.resolve,
      reject: deferredRead.reject,
      view: view,
      min: minimumBytes,
      bytesWritten: 0,
    };
    if (controller.queueSize > 0 && controller.drainQueueIntoByob(byobRequest)) {
      controller.callPullIfNeeded();
      return byobRequest.promise;
    }
    if (stream.streamState === "closed") {
      return Promise.resolve(resolveByobView(byobRequest));
    }
    controller.pendingByobRequest = byobRequest;
    controller.callPullIfNeeded();
    return byobRequest.promise;
  }

  override releaseLock(): void {
    if (!this.stream) {
      return;
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- BYOB reader constructor enforces stream.isByteStream
    const controller = this.stream.controller as ReadableByteStreamController;
    const pendingRequest = controller.clearPendingByobRequest();
    if (pendingRequest !== null) {
      pendingRequest.reject(new TypeError("BYOB reader released while read was pending"));
    }
    super.releaseLock();
  }
}
