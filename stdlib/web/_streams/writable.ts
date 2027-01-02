/** Writable stream, controller, and default writer implementations.
 *
 * @module ttunlov:web/_streams/writable
 * @internal
 */
import type {
  Deferred,
  LocalQueuingStrategy,
  LocalUnderlyingSink,
  ResolvedQueuingStrategy,
  WritableQueueCloseEntry,
  WritableQueueEntry,
  WritableQueueWriteEntry,
  WritableStreamState,
} from "./types.ts";
import {
  DEFAULT_OBJECT_HIGH_WATER_MARK,
  createDeferred,
  invokeAsyncCallback,
  rejectWithReason,
  resolveQueuingStrategy,
} from "./types.ts";

/** Controller exposed to underlying sink callbacks of a `WritableStream`. */
export class WritableStreamDefaultController {
  abortController: AbortController | null;
  stream: WritableStream;

  constructor(stream: WritableStream) {
    this.stream = stream;
    this.abortController = typeof AbortController === "function" ? new AbortController() : null;
  }

  error(reason?: unknown): void {
    this.stream.errorStream(reason);
  }

  get signal(): AbortSignal | undefined {
    return this.abortController ? this.abortController.signal : undefined;
  }
}

/** Default writer locked to a `WritableStream` instance. */
export class WritableStreamDefaultWriter {
  closedDeferred: Deferred<void>;
  readyDeferred: Deferred<void>;
  stream: WritableStream | null;

  constructor(stream: WritableStream) {
    if (!(stream instanceof WritableStream)) {
      throw new TypeError("Expected WritableStream");
    }
    if (stream.locked) {
      throw new TypeError("WritableStream is already locked");
    }
    this.stream = stream;
    this.readyDeferred = createDeferred<void>();
    this.closedDeferred = createDeferred<void>();
    stream.writer = this;
    this.updateReady();
    if (stream.streamState === "closed") {
      this.closedDeferred.resolve();
    } else if (stream.streamState === "errored") {
      this.closedDeferred.reject(stream.storedError);
      this.readyDeferred.reject(stream.storedError);
    }
  }

  abort(reason?: unknown): Promise<unknown> {
    if (!this.stream) {
      return Promise.reject(new TypeError("Writer lock released"));
    }
    return this.stream.abortInternal(reason);
  }

  close(): Promise<void> {
    if (!this.stream) {
      return Promise.reject(new TypeError("Writer lock released"));
    }
    return this.stream.enqueueClose();
  }

  get closed(): Promise<void> {
    return this.closedDeferred.promise;
  }

  get desiredSize(): number | null {
    if (!this.stream) {
      throw new TypeError("Writer lock released");
    }
    if (this.stream.streamState === "errored") {
      return null;
    }
    if (this.stream.streamState === "closed") {
      return 0;
    }
    return this.stream.strategy.highWaterMark - this.stream.queueSize;
  }

  get ready(): Promise<void> {
    return this.readyDeferred.promise;
  }

  releaseLock(): void {
    if (!this.stream) {
      return;
    }
    this.stream.writer = null;
    this.stream = null;
  }

  updateReady(): void {
    if (!this.stream || this.stream.streamState !== "writable") {
      return;
    }
    const desiredSize = this.desiredSize;
    if (desiredSize !== null && desiredSize > 0) {
      this.readyDeferred.resolve();
    } else {
      this.readyDeferred = createDeferred<void>();
    }
  }

  write(chunk?: unknown): Promise<void> {
    if (!this.stream) {
      return Promise.reject(new TypeError("Writer lock released"));
    }
    return this.stream.enqueueWrite(chunk);
  }
}

/** Writable stream implementation backed by a queued underlying sink. */
export class WritableStream {
  controller: WritableStreamDefaultController;
  hasQueuedClose: boolean;
  isProcessing: boolean;
  isStarted: boolean;
  queue: WritableQueueEntry[];
  queueSize: number;
  sink: LocalUnderlyingSink;
  storedError: unknown;
  strategy: ResolvedQueuingStrategy;
  streamState: WritableStreamState;
  writer: WritableStreamDefaultWriter | null;

  constructor(underlyingSink?: LocalUnderlyingSink, strategy?: LocalQueuingStrategy) {
    this.sink = underlyingSink ?? {};
    this.strategy = resolveQueuingStrategy(strategy, DEFAULT_OBJECT_HIGH_WATER_MARK, false);
    this.streamState = "writable";
    this.storedError = undefined;
    this.writer = null;
    this.queue = [];
    this.queueSize = 0;
    this.isProcessing = false;
    this.hasQueuedClose = false;
    this.controller = new WritableStreamDefaultController(this);
    this.isStarted = false;

    const startCallback = this.sink.start;
    invokeAsyncCallback(this.sink, startCallback, [this.controller]).then(
      (): null => {
        this.isStarted = true;
        this.processQueue();
        return null;
      },
      (startError: unknown): null => {
        this.errorStream(startError);
        return null;
      },
    );
  }

  abort(reason?: unknown): Promise<unknown> {
    if (this.locked) {
      return Promise.reject(new TypeError("Cannot abort a locked WritableStream"));
    }
    return this.abortInternal(reason);
  }

  abortInternal(reason?: unknown): Promise<unknown> {
    if (this.streamState === "closed" || this.streamState === "errored") {
      return Promise.resolve();
    }
    this.errorStream(reason);
    const abortCallback = this.sink.abort;
    return abortCallback
      ? Promise.resolve(abortCallback.call(this.sink, reason))
      : Promise.resolve();
  }

  close(): Promise<void> {
    if (this.locked) {
      return Promise.reject(new TypeError("Cannot close a locked WritableStream"));
    }
    return this.enqueueClose();
  }

  enqueueClose(): Promise<void> {
    if (this.streamState === "errored") {
      return rejectWithReason(this.storedError);
    }
    if (this.hasQueuedClose || this.streamState === "closed") {
      return Promise.reject(new TypeError("WritableStream is already closing or closed"));
    }
    this.hasQueuedClose = true;
    const closeDeferred = createDeferred<void>();
    this.queue.push({ kind: "close", size: 0, deferred: closeDeferred });
    this.processQueue();
    return closeDeferred.promise;
  }

  enqueueWrite(chunk?: unknown): Promise<void> {
    if (this.streamState === "errored") {
      return rejectWithReason(this.storedError);
    }
    if (this.hasQueuedClose || this.streamState === "closed") {
      return Promise.reject(new TypeError("Cannot write to a closed WritableStream"));
    }
    const writeDeferred = createDeferred<void>();
    const chunkSize = this.strategy.size(chunk);
    this.queue.push({ kind: "write", chunk: chunk, size: chunkSize, deferred: writeDeferred });
    this.queueSize += chunkSize;
    if (this.writer) {
      this.writer.updateReady();
    }
    this.processQueue();
    return writeDeferred.promise;
  }

  errorStream(reason: unknown): void {
    if (this.streamState !== "writable") {
      return;
    }
    this.streamState = "errored";
    this.storedError = reason;
    if (this.controller.abortController && !this.controller.abortController.signal.aborted) {
      this.controller.abortController.abort(reason);
    }
    while (this.queue.length > 0) {
      const queuedEntry = this.queue.shift();
      if (queuedEntry) {
        queuedEntry.deferred.reject(reason);
      }
    }
    this.queueSize = 0;
    if (this.writer) {
      this.writer.closedDeferred.reject(reason);
      this.writer.readyDeferred.reject(reason);
    }
  }

  getWriter(): WritableStreamDefaultWriter {
    return new WritableStreamDefaultWriter(this);
  }

  get locked(): boolean {
    return this.writer !== null;
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- WritableQueueCloseEntry deferred holds Promise<void>
  processCloseEntry(queueEntry: WritableQueueCloseEntry): void {
    const closeCallback = this.sink.close;
    invokeAsyncCallback(this.sink, closeCallback).then(
      (): null => {
        this.streamState = "closed";
        queueEntry.deferred.resolve();
        if (this.writer) {
          this.writer.closedDeferred.resolve();
        }
        this.isProcessing = false;
        return null;
      },
      (closeError: unknown): null => {
        queueEntry.deferred.reject(closeError);
        this.isProcessing = false;
        this.errorStream(closeError);
        return null;
      },
    );
  }

  processQueue(): void {
    if (!this.isStarted || this.isProcessing || this.streamState !== "writable") {
      return;
    }
    if (this.queue.length === 0) {
      return;
    }
    this.isProcessing = true;
    const queueEntry = this.queue.shift();
    if (!queueEntry) {
      this.isProcessing = false;
      return;
    }
    if (queueEntry.kind === "write") {
      this.processWriteEntry(queueEntry);
      return;
    }
    this.processCloseEntry(queueEntry);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- WritableQueueWriteEntry deferred holds Promise<void>
  processWriteEntry(queueEntry: WritableQueueWriteEntry): void {
    const writeCallback = this.sink.write;
    invokeAsyncCallback(this.sink, writeCallback, [queueEntry.chunk, this.controller]).then(
      (): null => {
        this.queueSize -= queueEntry.size;
        if (this.writer) {
          this.writer.updateReady();
        }
        queueEntry.deferred.resolve();
        this.isProcessing = false;
        this.processQueue();
        return null;
      },
      (writeError: unknown): null => {
        queueEntry.deferred.reject(writeError);
        this.isProcessing = false;
        this.errorStream(writeError);
        return null;
      },
    );
  }
}
