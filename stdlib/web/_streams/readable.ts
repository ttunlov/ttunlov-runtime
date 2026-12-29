/** Readable stream, controller, reader, and BYOB request implementations.
 *
 * @module
 * @internal
 */
/* oxlint-disable max-classes-per-file */
import type {
  ByobReadRequest,
  DefaultQueueEntry,
  Deferred,
  GenericIterator,
  LocalAsyncIterableIterator,
  LocalByobReadOptions,
  LocalIteratorOptions,
  LocalPipeOptions,
  LocalQueuingStrategy,
  LocalReadResult,
  LocalReaderOptions,
  LocalTransformPair,
  LocalUnderlyingSource,
  ReadableStreamState,
  ResolvedQueuingStrategy,
  WritableStreamLike,
} from "./types.ts";
import {
  DEFAULT_BYTE_HIGH_WATER_MARK,
  DEFAULT_MINIMUM_BYOB_READ_BYTES,
  DEFAULT_OBJECT_HIGH_WATER_MARK,
  createDeferred,
  invokeAsyncCallback,
  resolveByobView,
  resolveQueuingStrategy,
} from "./types.ts";

/** Union of readable stream controller implementations. */
export type AnyReadableController = ReadableStreamDefaultController | ReadableByteStreamController;
/** Union of readable stream reader implementations. */
export type AnyReadableReader = ReadableStreamDefaultReader | ReadableStreamBYOBReader;

type PipeToImplementation = (
  sourceStream: ReadableStream,
  destination: WritableStreamLike,
  options?: LocalPipeOptions,
) => Promise<void>;

type TeeImplementation = (sourceStream: ReadableStream) => [ReadableStream, ReadableStream];

let registeredPipeTo: PipeToImplementation | null = null;
let registeredTee: TeeImplementation | null = null;

/** Registers `pipeTo` and `tee` handlers supplied by the streams entrypoint. */
export function registerReadableStreamComposition(
  pipeToHandler: PipeToImplementation,
  teeHandler: TeeImplementation,
): void {
  registeredPipeTo = pipeToHandler;
  registeredTee = teeHandler;
}

function settleReaderRequests(
  reader: AnyReadableReader,
  mode: "close" | "error",
  reason?: unknown,
): void {
  while (reader.readRequests.length > 0) {
    const pendingRequest = reader.readRequests.shift();
    if (!pendingRequest) {
      continue;
    }
    if (mode === "close") {
      pendingRequest.resolve({ done: true, value: undefined });
    } else {
      pendingRequest.reject(reason);
    }
  }
  if (mode === "close") {
    reader.closedDeferred.resolve();
  } else {
    reader.closedDeferred.reject(reason);
  }
}

/** Represents a pending BYOB fill request exposed to byte stream sources. */
export class ReadableStreamBYOBRequest {
  activeView: Uint8Array | null;
  controller: ReadableByteStreamController;

  constructor(controller: ReadableByteStreamController, view: Uint8Array) {
    this.controller = controller;
    this.activeView = view;
  }

  respond(bytesWritten: number): void {
    const writtenByteCount = Number(bytesWritten);
    if (this.activeView === null) {
      throw new TypeError("BYOB request is no longer active");
    }
    if (
      !Number.isFinite(writtenByteCount) ||
      writtenByteCount < 0 ||
      writtenByteCount > this.activeView.byteLength
    ) {
      throw new RangeError("Invalid bytesWritten value");
    }
    const targetView = this.activeView;
    this.activeView = null;
    this.controller.respondByob(targetView, writtenByteCount);
  }

  respondWithNewView(view: ArrayBufferView): void {
    if (this.activeView === null) {
      throw new TypeError("BYOB request is no longer active");
    }
    if (!ArrayBuffer.isView(view)) {
      throw new TypeError("respondWithNewView requires an ArrayBufferView");
    }
    this.activeView = null;
    this.controller.respondByob(view, view.byteLength);
  }

  get view(): Uint8Array | null {
    return this.activeView;
  }
}

class ReadableControllerBase<QueueEntry> {
  isCloseRequested: boolean;
  isPulling: boolean;
  isStarted: boolean;
  queue: QueueEntry[];
  queueSize: number;
  shouldPullAgain: boolean;
  source: LocalUnderlyingSource;
  strategy: ResolvedQueuingStrategy;
  stream: ReadableStream;

  constructor(
    stream: ReadableStream,
    source: LocalUnderlyingSource,
    strategy: ResolvedQueuingStrategy,
  ) {
    this.stream = stream;
    this.source = source;
    this.strategy = strategy;
    this.queue = [];
    this.queueSize = 0;
    this.isCloseRequested = false;
    this.isPulling = false;
    this.shouldPullAgain = false;
    this.isStarted = false;
  }

  callPullIfNeeded(): void {
    if (!this.shouldPull()) {
      return;
    }
    if (this.isPulling) {
      this.shouldPullAgain = true;
      return;
    }
    this.isPulling = true;
    const pullCallback = this.source && this.source.pull;
    invokeAsyncCallback(this.source, pullCallback, [this]).then(
      (): null => {
        this.isPulling = false;
        if (this.shouldPullAgain) {
          this.shouldPullAgain = false;
          this.callPullIfNeeded();
        }
        return null;
      },
      (pullError: unknown): null => {
        this.isPulling = false;
        this.error(pullError);
        return null;
      },
    );
  }

  cancelInternal(reason?: unknown): Promise<unknown> {
    this.queue = [];
    this.queueSize = 0;
    const cancelCallback = this.source && this.source.cancel;
    return cancelCallback
      ? Promise.resolve(cancelCallback.call(this.source, reason))
      : Promise.resolve();
  }

  get desiredSize(): number | null {
    if (this.stream.streamState === "errored") {
      return null;
    }
    if (this.stream.streamState === "closed") {
      return 0;
    }
    return this.strategy.highWaterMark - this.queueSize;
  }

  error(reason?: unknown): void {
    this.stream.errorStream(reason);
  }

  shouldPull(): boolean {
    if (this.stream.streamState !== "readable" || this.isCloseRequested) {
      return false;
    }
    if (!this.isStarted) {
      return false;
    }
    const reader = this.stream.reader;
    if (reader && reader.readRequests.length > 0) {
      return true;
    }
    const desiredSize = this.desiredSize;
    return desiredSize !== null && desiredSize > 0;
  }
}

/** Controller for default object-mode `ReadableStream` instances. */
export class ReadableStreamDefaultController extends ReadableControllerBase<DefaultQueueEntry> {
  close(): void {
    if (this.isCloseRequested || this.stream.streamState !== "readable") {
      throw new TypeError("Cannot close a non-readable stream");
    }
    this.isCloseRequested = true;
    if (this.queue.length === 0) {
      this.stream.finishClose();
    }
  }

  enqueue(chunk?: unknown): void {
    if (this.isCloseRequested || this.stream.streamState !== "readable") {
      throw new TypeError("Cannot enqueue into a non-readable stream");
    }
    const reader = this.stream.reader;
    if (reader && reader.readRequests.length > 0) {
      const readRequest = reader.readRequests.shift();
      if (readRequest) {
        readRequest.resolve({ done: false, value: chunk });
      }
      return;
    }
    const chunkSize = Number(this.strategy.size(chunk));
    this.queue.push({ value: chunk, size: chunkSize });
    this.queueSize += chunkSize;
  }
}

/** Controller for byte-mode `ReadableStream` instances supporting BYOB reads. */
export class ReadableByteStreamController extends ReadableControllerBase<Uint8Array> {
  currentByobRequest: ReadableStreamBYOBRequest | null;
  pendingByobRequest: ByobReadRequest | null;

  constructor(
    stream: ReadableStream,
    source: LocalUnderlyingSource,
    strategy: ResolvedQueuingStrategy,
  ) {
    super(stream, source, strategy);
    this.pendingByobRequest = null;
    this.currentByobRequest = null;
  }

  get byobRequest(): ReadableStreamBYOBRequest | null {
    if (this.currentByobRequest === null && this.pendingByobRequest !== null) {
      const pendingRequest = this.pendingByobRequest;
      const byteView = new Uint8Array(
        pendingRequest.view.buffer,
        pendingRequest.view.byteOffset + pendingRequest.bytesWritten,
        pendingRequest.view.byteLength - pendingRequest.bytesWritten,
      );
      this.currentByobRequest = new ReadableStreamBYOBRequest(this, byteView);
    }
    return this.currentByobRequest;
  }

  override cancelInternal(reason?: unknown): Promise<unknown> {
    if (this.pendingByobRequest !== null) {
      const pendingRequest = this.pendingByobRequest;
      this.pendingByobRequest = null;
      this.currentByobRequest = null;
      pendingRequest.resolve({ done: true, value: undefined });
    }
    return super.cancelInternal(reason);
  }

  close(): void {
    if (this.isCloseRequested || this.stream.streamState !== "readable") {
      throw new TypeError("Cannot close a non-readable byte stream");
    }
    this.isCloseRequested = true;
    if (this.pendingByobRequest !== null) {
      const pendingRequest = this.pendingByobRequest;
      this.pendingByobRequest = null;
      this.currentByobRequest = null;
      if (this.queueSize > 0) {
        this.drainQueueIntoByob(pendingRequest, true);
      } else {
        const readResult = resolveByobView(pendingRequest);
        this.stream.finishClose();
        pendingRequest.resolve(readResult);
      }
      return;
    }
    if (this.queueSize === 0) {
      this.stream.finishClose();
    }
  }

  drainQueueIntoByob(byobRequest: ByobReadRequest, allowPartial = false): boolean {
    if (this.queueSize === 0) {
      return false;
    }
    const destinationBytes = new Uint8Array(
      byobRequest.view.buffer,
      byobRequest.view.byteOffset,
      byobRequest.view.byteLength,
    );
    let writtenByteCount = byobRequest.bytesWritten;
    while (writtenByteCount < destinationBytes.byteLength && this.queue.length > 0) {
      const headChunk = this.queue[0];
      if (!headChunk) {
        break;
      }
      const copyByteLength = Math.min(
        destinationBytes.byteLength - writtenByteCount,
        headChunk.byteLength,
      );
      destinationBytes.set(headChunk.subarray(0, copyByteLength), writtenByteCount);
      writtenByteCount += copyByteLength;
      this.queueSize -= copyByteLength;
      if (copyByteLength === headChunk.byteLength) {
        this.queue.shift();
      } else {
        this.queue[0] = headChunk.subarray(copyByteLength);
      }
    }
    byobRequest.bytesWritten = writtenByteCount;
    if (!allowPartial && writtenByteCount < byobRequest.min && !this.isCloseRequested) {
      return false;
    }
    byobRequest.resolve(resolveByobView(byobRequest));
    if (this.isCloseRequested && this.queueSize === 0) {
      this.stream.finishClose();
    }
    return true;
  }

  enqueue(chunk: unknown): void {
    if (this.isCloseRequested || this.stream.streamState !== "readable") {
      throw new TypeError("Cannot enqueue into a non-readable byte stream");
    }
    const bytes = $ttunlov_bytes_from_source(chunk as BufferSource);
    if (this.pendingByobRequest !== null) {
      const pendingRequest = this.pendingByobRequest;
      this.currentByobRequest = null;
      const destinationBytes = new Uint8Array(
        pendingRequest.view.buffer,
        pendingRequest.view.byteOffset,
        pendingRequest.view.byteLength,
      );
      const copyByteLength = Math.min(
        destinationBytes.byteLength - pendingRequest.bytesWritten,
        bytes.byteLength,
      );
      destinationBytes.set(bytes.subarray(0, copyByteLength), pendingRequest.bytesWritten);
      pendingRequest.bytesWritten += copyByteLength;
      if (copyByteLength < bytes.byteLength) {
        const remainingBytes = bytes.subarray(copyByteLength);
        this.queue.push(remainingBytes);
        this.queueSize += remainingBytes.byteLength;
      }
      if (pendingRequest.bytesWritten >= pendingRequest.min) {
        this.pendingByobRequest = null;
        pendingRequest.resolve(resolveByobView(pendingRequest));
      } else {
        this.callPullIfNeeded();
      }
      return;
    }
    const reader = this.stream.reader;
    if (reader && reader.readRequests.length > 0) {
      const readRequest = reader.readRequests.shift();
      if (readRequest) {
        readRequest.resolve({ done: false, value: bytes });
      }
      return;
    }
    this.queue.push(bytes);
    this.queueSize += bytes.byteLength;
  }

  override error(reason?: unknown): void {
    if (this.pendingByobRequest !== null) {
      const pendingRequest = this.pendingByobRequest;
      this.pendingByobRequest = null;
      this.currentByobRequest = null;
      pendingRequest.reject(reason);
    }
    super.error(reason);
  }

  respondByob(view: ArrayBufferView, bytesWritten: number): void {
    this.currentByobRequest = null;
    const pendingRequest = this.pendingByobRequest;
    this.pendingByobRequest = null;
    if (!pendingRequest) {
      return;
    }
    if (bytesWritten === 0) {
      if (this.isCloseRequested) {
        const readResult = resolveByobView(pendingRequest);
        this.stream.finishClose();
        pendingRequest.resolve(readResult);
      } else {
        this.pendingByobRequest = pendingRequest;
        this.callPullIfNeeded();
      }
      return;
    }
    pendingRequest.bytesWritten += bytesWritten;
    if (pendingRequest.bytesWritten < pendingRequest.min && !this.isCloseRequested) {
      this.pendingByobRequest = pendingRequest;
      this.callPullIfNeeded();
      return;
    }
    pendingRequest.resolve(resolveByobView(pendingRequest, view.buffer));
    if (this.isCloseRequested && this.queueSize === 0) {
      this.stream.finishClose();
    }
  }

  override shouldPull(): boolean {
    if (this.stream.streamState !== "readable" || this.isCloseRequested || !this.isStarted) {
      return false;
    }
    return this.pendingByobRequest !== null || super.shouldPull();
  }
}

class ReadableReaderBase {
  closedDeferred: Deferred<void>;
  readRequests: Deferred<LocalReadResult>[];
  stream: ReadableStream | null;

  constructor(stream: ReadableStream, requireByteStream: boolean) {
    if (!(stream instanceof ReadableStream)) {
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
      return Promise.reject(stream.storedError);
    }
    const controller = stream.controller;
    if (controller.queue.length > 0) {
      if (stream.isByteStream) {
        const byteController = controller as ReadableByteStreamController;
        const queuedChunk = byteController.queue.shift();
        if (queuedChunk) {
          byteController.queueSize -= queuedChunk.byteLength;
          if (byteController.isCloseRequested && byteController.queue.length === 0) {
            stream.finishClose();
          } else {
            byteController.callPullIfNeeded();
          }
          return Promise.resolve({ done: false, value: queuedChunk });
        }
      } else {
        const defaultController = controller as ReadableStreamDefaultController;
        const queuedEntry = defaultController.queue.shift();
        if (queuedEntry) {
          defaultController.queueSize -= queuedEntry.size;
          if (defaultController.isCloseRequested && defaultController.queue.length === 0) {
            stream.finishClose();
          } else {
            defaultController.callPullIfNeeded();
          }
          return Promise.resolve({ done: false, value: queuedEntry.value });
        }
      }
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
      const releaseError = new TypeError("Reader released while read was pending");
      while (this.readRequests.length > 0) {
        const pendingRequest = this.readRequests.shift();
        if (pendingRequest) {
          pendingRequest.reject(releaseError);
        }
      }
    }
    super.releaseLock();
  }
}

/** Reader that fills caller-supplied views from byte-mode `ReadableStream` instances. */
export class ReadableStreamBYOBReader extends ReadableReaderBase {
  constructor(stream: ReadableStream) {
    super(stream, true);
  }

  read(view: ArrayBufferView, options?: LocalByobReadOptions): Promise<LocalReadResult> {
    const stream = this.stream;
    if (!stream) {
      return Promise.reject(new TypeError("Reader lock has been released"));
    }
    if (!ArrayBuffer.isView(view) || view.byteLength === 0) {
      return Promise.reject(new TypeError("BYOB read requires a non-empty ArrayBufferView"));
    }
    const minimumBytes =
      options && options.min !== undefined ? Number(options.min) : DEFAULT_MINIMUM_BYOB_READ_BYTES;
    if (
      !Number.isInteger(minimumBytes) ||
      minimumBytes < DEFAULT_MINIMUM_BYOB_READ_BYTES ||
      minimumBytes > view.byteLength
    ) {
      return Promise.reject(new RangeError("Invalid min option for BYOB read"));
    }
    if (stream.streamState === "errored") {
      return Promise.reject(stream.storedError);
    }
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
    const controller = this.stream.controller as ReadableByteStreamController;
    if (controller.pendingByobRequest !== null) {
      const pendingRequest = controller.pendingByobRequest;
      controller.pendingByobRequest = null;
      controller.currentByobRequest = null;
      pendingRequest.reject(new TypeError("BYOB reader released while read was pending"));
    }
    super.releaseLock();
  }
}

/** Readable stream supporting default object mode and BYOB byte mode. */
export class ReadableStream {
  controller: AnyReadableController;
  isByteStream: boolean;
  reader: AnyReadableReader | null;
  storedError: unknown;
  streamState: ReadableStreamState;

  constructor(underlyingSource?: LocalUnderlyingSource, strategy?: LocalQueuingStrategy) {
    const source: LocalUnderlyingSource = underlyingSource === undefined ? {} : underlyingSource;
    this.isByteStream = Boolean(source && source.type === "bytes");
    if (source && source.type !== undefined && source.type !== "bytes") {
      throw new RangeError("Invalid ReadableStream type: " + String(source.type));
    }
    this.streamState = "readable";
    this.storedError = undefined;
    this.reader = null;
    const defaultHighWaterMark = this.isByteStream
      ? DEFAULT_BYTE_HIGH_WATER_MARK
      : DEFAULT_OBJECT_HIGH_WATER_MARK;
    const resolvedStrategy = resolveQueuingStrategy(
      strategy,
      defaultHighWaterMark,
      this.isByteStream,
    );
    this.controller = this.isByteStream
      ? new ReadableByteStreamController(this, source, resolvedStrategy)
      : new ReadableStreamDefaultController(this, source, resolvedStrategy);

    const startCallback = source && source.start;
    invokeAsyncCallback(source, startCallback, [this.controller]).then(
      (): null => {
        this.controller.isStarted = true;
        this.controller.callPullIfNeeded();
        return null;
      },
      (startError: unknown): null => {
        this.errorStream(startError);
        return null;
      },
    );
  }

  cancel(reason?: unknown): Promise<unknown> {
    if (this.locked) {
      return Promise.reject(new TypeError("Cannot cancel a locked ReadableStream"));
    }
    return this.cancelInternal(reason);
  }

  cancelInternal(reason?: unknown): Promise<unknown> {
    if (this.streamState === "closed") {
      return Promise.resolve();
    }
    if (this.streamState === "errored") {
      return Promise.reject(this.storedError);
    }
    this.finishClose();
    return this.controller.cancelInternal(reason);
  }

  errorStream(reason: unknown): void {
    if (this.streamState !== "readable") {
      return;
    }
    this.streamState = "errored";
    this.storedError = reason;
    this.controller.queue = [];
    this.controller.queueSize = 0;
    if (this.reader) {
      settleReaderRequests(this.reader, "error", reason);
    }
  }

  finishClose(): void {
    if (this.streamState !== "readable") {
      return;
    }
    this.streamState = "closed";
    if (this.reader) {
      settleReaderRequests(this.reader, "close");
    }
  }

  static from(asyncIterable: unknown): ReadableStream {
    const candidate = asyncIterable as
      | Record<symbol, (() => GenericIterator) | undefined>
      | null
      | undefined;
    const iteratorFactory =
      candidate && (candidate[Symbol.asyncIterator] || candidate[Symbol.iterator]);
    if (typeof iteratorFactory !== "function") {
      throw new TypeError("ReadableStream.from requires an iterable or async iterable");
    }
    const iterator = iteratorFactory.call(asyncIterable);
    return new ReadableStream({
      pull: async function (controller: unknown): Promise<void> {
        const defaultController = controller as ReadableStreamDefaultController;
        const step = await iterator.next();
        if (step.done) {
          defaultController.close();
        } else {
          defaultController.enqueue(step.value);
        }
      },
      cancel: async function (reason?: unknown): Promise<void> {
        if (typeof iterator.return === "function") {
          await iterator.return(reason);
        }
      },
    });
  }

  getReader(options?: LocalReaderOptions): AnyReadableReader {
    if (options && options.mode === "byob") {
      return new ReadableStreamBYOBReader(this);
    }
    return new ReadableStreamDefaultReader(this);
  }

  get locked(): boolean {
    return this.reader !== null;
  }

  pipeThrough(transform: LocalTransformPair, options?: LocalPipeOptions): unknown {
    if (!transform || !transform.writable || !transform.readable) {
      throw new TypeError("pipeThrough requires a { readable, writable } pair");
    }
    this.pipeTo(transform.writable as WritableStreamLike, options).catch(function (): void {});
    return transform.readable;
  }

  pipeTo(destination: WritableStreamLike, options?: LocalPipeOptions): Promise<void> {
    if (!registeredPipeTo) {
      return Promise.reject(new TypeError("ReadableStream pipeTo is not initialized"));
    }
    return registeredPipeTo(this, destination, options);
  }

  tee(): [ReadableStream, ReadableStream] {
    if (this.locked) {
      throw new TypeError("Cannot tee a locked ReadableStream");
    }
    if (!registeredTee) {
      throw new TypeError("ReadableStream tee is not initialized");
    }
    return registeredTee(this);
  }

  values(options?: LocalIteratorOptions): LocalAsyncIterableIterator {
    const shouldPreventCancel = Boolean(options && options.preventCancel);
    const reader = this.getReader() as ReadableStreamDefaultReader;
    let isDone = false;
    const iterator: LocalAsyncIterableIterator = {
      next: function (): Promise<LocalReadResult> {
        if (isDone) {
          return Promise.resolve({ done: true, value: undefined });
        }
        return reader.read().then(
          function (readResult: LocalReadResult): LocalReadResult {
            if (readResult.done) {
              isDone = true;
              reader.releaseLock();
            }
            return readResult;
          },
          function (readError: unknown): never {
            isDone = true;
            reader.releaseLock();
            throw readError;
          },
        );
      },
      return: function (returnValue?: unknown): Promise<LocalReadResult> {
        isDone = true;
        if (shouldPreventCancel) {
          reader.releaseLock();
          return Promise.resolve({ done: true, value: returnValue });
        }
        return reader.cancel(returnValue).then(function (): LocalReadResult {
          reader.releaseLock();
          return { done: true, value: returnValue };
        });
      },
      [Symbol.asyncIterator]: function (): LocalAsyncIterableIterator {
        return iterator;
      },
    };
    return iterator;
  }

  [Symbol.asyncIterator](options?: LocalIteratorOptions): LocalAsyncIterableIterator {
    return this.values(options);
  }
}
