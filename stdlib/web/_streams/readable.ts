/** Readable stream, controller, reader, and BYOB request implementations.
 *
 * @module ttunlov:web/_streams/readable
 * @internal
 */
import type { AnyReadableReader } from "./readable-readers.ts";
import type {
  ByobReadRequest,
  DefaultQueueEntry,
  GenericIterator,
  LocalAsyncIterableIterator,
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
  ReadableStreamBYOBReader,
  ReadableStreamDefaultReader,
  settleReaderRequests,
} from "./readable-readers.ts";
import {
  DEFAULT_BYTE_HIGH_WATER_MARK,
  DEFAULT_OBJECT_HIGH_WATER_MARK,
  READABLE_STREAM_BRAND,
  invokeAsyncCallback,
  rejectWithReason,
  resolveByobView,
  resolveQueuingStrategy,
} from "./types.ts";

export type { AnyReadableReader } from "./readable-readers.ts";
export { ReadableStreamBYOBReader, ReadableStreamDefaultReader } from "./readable-readers.ts";

/** Union of readable stream controller implementations. */
export type AnyReadableController = ReadableStreamDefaultController | ReadableByteStreamController;

type PipeToImplementation = (
  sourceStream: ReadableStream,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL WritableStream destination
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

/** Represents a pending BYOB fill request exposed to byte stream sources. */
export class ReadableStreamBYOBRequest {
  activeView: Uint8Array | null;
  controller: ReadableByteStreamController;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- retains mutable controller and Uint8Array view
  constructor(controller: ReadableByteStreamController, view: Uint8Array) {
    this.controller = controller;
    this.activeView = view;
  }

  respond(bytesWritten: number): void {
    const writtenByteCount = bytesWritten;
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

abstract class ReadableControllerBase<QueueEntry> {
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

  abstract measureQueueEntry(entry: QueueEntry): number;
  abstract unwrapQueueEntry(entry: QueueEntry): unknown;

  assertReadableState(action: string, streamKind: string): void {
    if (this.isCloseRequested || this.stream.streamState !== "readable") {
      throw new TypeError(`Cannot ${action} a non-readable ${streamKind}`);
    }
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
    const pullCallback = this.source.pull;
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
    this.resetQueue();
    const cancelCallback = this.source.cancel;
    return cancelCallback
      ? Promise.resolve(cancelCallback.call(this.source, reason))
      : Promise.resolve();
  }

  dequeueChunk(): unknown {
    const entry = this.queue.shift();
    if (entry === undefined) {
      return undefined;
    }
    this.queueSize -= this.measureQueueEntry(entry);
    if (this.isCloseRequested && this.queue.length === 0) {
      this.stream.finishClose();
    } else {
      this.callPullIfNeeded();
    }
    return this.unwrapQueueEntry(entry);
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

  resetQueue(): void {
    this.queue = [];
    this.queueSize = 0;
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
    this.assertReadableState("close", "stream");
    this.isCloseRequested = true;
    if (this.queue.length === 0) {
      this.stream.finishClose();
    }
  }

  enqueue(chunk?: unknown): void {
    this.assertReadableState("enqueue into", "stream");
    const reader = this.stream.reader;
    if (reader && reader.readRequests.length > 0) {
      const readRequest = reader.readRequests.shift();
      if (readRequest) {
        readRequest.resolve({ done: false, value: chunk });
      }
      return;
    }
    const chunkSize = this.strategy.size(chunk);
    this.queue.push({ value: chunk, size: chunkSize });
    this.queueSize += chunkSize;
  }

  override measureQueueEntry(entry: DefaultQueueEntry): number {
    return entry.size;
  }

  override unwrapQueueEntry(entry: DefaultQueueEntry): unknown {
    return entry.value;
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
    const pendingRequest = this.clearPendingByobRequest();
    if (pendingRequest !== null) {
      pendingRequest.resolve({ done: true, value: undefined });
    }
    return super.cancelInternal(reason);
  }

  clearPendingByobRequest(): ByobReadRequest | null {
    const pendingRequest = this.pendingByobRequest;
    this.pendingByobRequest = null;
    this.currentByobRequest = null;
    return pendingRequest;
  }

  close(): void {
    this.assertReadableState("close", "byte stream");
    this.isCloseRequested = true;
    const pendingRequest = this.clearPendingByobRequest();
    if (pendingRequest !== null) {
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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates byobRequest.bytesWritten and fills view in place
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
    this.assertReadableState("enqueue into", "byte stream");
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- host helper validates BufferSource at runtime
    const bytes = $ttunlov_bytes_from_source(chunk as BufferSource);
    const pendingRequest = this.clearPendingByobRequest();
    if (pendingRequest !== null) {
      this.queue.push(bytes);
      this.queueSize += bytes.byteLength;
      if (!this.drainQueueIntoByob(pendingRequest)) {
        this.pendingByobRequest = pendingRequest;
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
    const pendingRequest = this.clearPendingByobRequest();
    if (pendingRequest !== null) {
      pendingRequest.reject(reason);
    }
    super.error(reason);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- reads Uint8Array chunk byteLength
  override measureQueueEntry(entry: Uint8Array): number {
    return entry.byteLength;
  }

  respondByob(view: ArrayBufferView, bytesWritten: number): void {
    const pendingRequest = this.clearPendingByobRequest();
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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- returns Uint8Array chunk directly
  override unwrapQueueEntry(entry: Uint8Array): unknown {
    return entry;
  }
}

/** Readable stream supporting default object mode and BYOB byte mode. */
export class ReadableStream {
  readonly [READABLE_STREAM_BRAND]: boolean = true;
  controller: AnyReadableController;
  isByteStream: boolean;
  reader: AnyReadableReader | null;
  storedError: unknown;
  streamState: ReadableStreamState;

  constructor(underlyingSource?: LocalUnderlyingSource, strategy?: LocalQueuingStrategy) {
    const source: LocalUnderlyingSource = underlyingSource ?? {};
    this.isByteStream = source.type === "bytes";
    if (source.type !== undefined && source.type !== "bytes") {
      throw new RangeError("Invalid ReadableStream type: " + source.type);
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

    const startCallback = source.start;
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
      return rejectWithReason(this.storedError);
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
    this.controller.resetQueue();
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
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded by typeof iteratorFactory check below
    const candidate = asyncIterable as
      | Record<symbol, (() => GenericIterator) | undefined>
      | null
      | undefined;
    const iteratorFactory =
      candidate && (candidate[Symbol.asyncIterator] ?? candidate[Symbol.iterator]);
    if (typeof iteratorFactory !== "function") {
      throw new TypeError("ReadableStream.from requires an iterable or async iterable");
    }
    const iterator = iteratorFactory.call(asyncIterable);
    return new ReadableStream({
      pull: async function (controller: unknown): Promise<void> {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- default ReadableStream always passes ReadableStreamDefaultController
        const defaultController = controller as ReadableStreamDefaultController;
        const step = await iterator.next();
        if (step.done === true) {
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
    if (
      Object.is(transform, null) ||
      transform.writable === undefined ||
      transform.readable === undefined
    ) {
      throw new TypeError("pipeThrough requires a { readable, writable } pair");
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- pipeTo validates destination instanceof WritableStream
    this.pipeTo(transform.writable as WritableStreamLike, options).catch(function (): void {});
    return transform.readable;
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL WritableStream destination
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
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- getReader() without options returns ReadableStreamDefaultReader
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
