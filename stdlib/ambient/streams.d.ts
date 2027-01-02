/**
 * Value and byte streams (`ReadableStream`, `WritableStream`, `TransformStream`), BYOB readers, queuing strategies, and `Transferable` handoff.
 *
 * @module globalThis/streams
 * @category Globals
 */

/**
 * Backpressure sizing configuration (`highWaterMark` and optional
 * `size(chunk)` function) accepted by `ReadableStream`, `WritableStream`, and
 * `TransformStream`.
 */
interface QueuingStrategy<T = unknown> {
  /** Total queue size threshold before backpressure is signaled. */
  readonly highWaterMark?: number;
  /** Callback computing the numeric size of a chunk for backpressure accounting. */
  readonly size?: (chunk: T) => number;
}

/**
 * Constructor input `{ highWaterMark }` for `ByteLengthQueuingStrategy` and
 * `CountQueuingStrategy`.
 */
interface QueuingStrategyInit {
  /** Queue size threshold before backpressure is signaled. */
  readonly highWaterMark: number;
}

/**
 * Options passed to `ReadableStreamBYOBReader.prototype.read()`.
 */
interface ReadableStreamBYOBReaderReadOptions {
  /** Minimum number of bytes to fill before resolving (unless the stream closes). */
  readonly min?: number;
}

/**
 * Options passed to `ReadableStream.prototype.values()` and
 * `ReadableStream.prototype[Symbol.asyncIterator]()`.
 */
interface ReadableStreamIteratorOptions {
  /** When `true`, breaking or returning early from iteration does not cancel the stream. */
  readonly preventCancel?: boolean;
}

/**
 * Pair `{ readable, writable }` accepted by
 * `ReadableStream.prototype.pipeThrough()`.
 */
interface ReadableWritablePair<R = unknown, W = unknown> {
  /** Readable output side of the transform pair. */
  readonly readable: ReadableStream<R>;
  /** Writable input side of the transform pair. */
  readonly writable: WritableStream<W>;
}

/**
 * Common structural contract implemented by transform streams such as
 * `TransformStream`, `TextEncoderStream`, `TextDecoderStream`,
 * `CompressionStream`, and `DecompressionStream`.
 */
interface GenericTransformStream {
  /** Readable output side of the transform stream. */
  readonly readable: ReadableStream<unknown>;
  /** Writable input side of the transform stream. */
  readonly writable: WritableStream<unknown>;
}

/**
 * Control options accepted by `ReadableStream.prototype.pipeTo()` and
 * `ReadableStream.prototype.pipeThrough()`.
 */
interface StreamPipeOptions {
  /** When `true`, errors on the readable side do not abort the destination writable stream. */
  readonly preventAbort?: boolean;
  /** When `true`, errors on the destination writable side do not cancel the source readable stream. */
  readonly preventCancel?: boolean;
  /** When `true`, closing the source readable stream does not close the destination writable stream. */
  readonly preventClose?: boolean;
  /** Optional `AbortSignal` that aborts the pipe operation when triggered. */
  readonly signal?: AbortSignal;
}

/**
 * Result union returned by `ReadableStreamDefaultReader.prototype.read()` and
 * `ReadableStreamBYOBReader.prototype.read()`.
 */
type ReadableStreamReadResult<T> =
  | { readonly done: false; readonly value: T }
  | { readonly done: true; readonly value?: undefined };

/**
 * Source callbacks (`start`, `pull`, `cancel`) for default `ReadableStream`
 * instances.
 */
interface UnderlyingDefaultSource<R = unknown> {
  /** Called when the consumer cancels the stream. */
  readonly cancel?: (reason?: unknown) => void | PromiseLike<void>;
  /** Called repeatedly when the internal queue is below `highWaterMark`. */
  readonly pull?: (controller: ReadableStreamDefaultController<R>) => void | PromiseLike<void>;
  /** Called once immediately when the `ReadableStream` is constructed. */
  readonly start?: (controller: ReadableStreamDefaultController<R>) => void | PromiseLike<void>;
  /** Must be omitted or `undefined` for default (non-byte) streams. */
  readonly type?: undefined;
}

/**
 * Source definition (`type: "bytes"`, `autoAllocateChunkSize`, `start`,
 * `pull`, `cancel`) for byte-oriented `ReadableStream` instances.
 */
interface UnderlyingByteSource {
  /** Byte size of buffers automatically allocated for default readers when no BYOB request is pending. */
  readonly autoAllocateChunkSize?: number;
  /** Called when the consumer cancels the byte stream. */
  readonly cancel?: (reason?: unknown) => void | PromiseLike<void>;
  /** Called repeatedly when the internal byte queue needs more data or a BYOB read is pending. */
  readonly pull?: (controller: ReadableByteStreamController) => void | PromiseLike<void>;
  /** Called once immediately when the byte `ReadableStream` is constructed. */
  readonly start?: (controller: ReadableByteStreamController) => void | PromiseLike<void>;
  /** Identifies this source as a byte stream (`"bytes"`). */
  readonly type: "bytes";
}

/**
 * Sink callbacks (`start`, `write`, `close`, `abort`) for `WritableStream`
 * instances.
 */
interface UnderlyingSink<W = unknown> {
  /** Called when the stream is aborted by the producer. */
  readonly abort?: (reason?: unknown) => void | PromiseLike<void>;
  /** Called when all queued chunks have been written and the stream is closing. */
  readonly close?: () => void | PromiseLike<void>;
  /** Called once immediately when the `WritableStream` is constructed. */
  readonly start?: (controller: WritableStreamDefaultController) => void | PromiseLike<void>;
  /** Reserved and must be omitted or `undefined`. */
  readonly type?: undefined;
  /** Called for each chunk written to the stream. */
  readonly write?: (
    chunk: W,
    controller: WritableStreamDefaultController,
  ) => void | PromiseLike<void>;
}

/**
 * Lifecycle callbacks (`start`, `transform`, `flush`, `cancel`) for
 * `TransformStream`.
 */
interface Transformer<I = unknown, O = unknown> {
  /** Called when the readable side is cancelled or the writable side is aborted. */
  readonly cancel?: (reason?: unknown) => void | PromiseLike<void>;
  /** Called once after all chunks have been transformed, before closing the readable side. */
  readonly flush?: (controller: TransformStreamDefaultController<O>) => void | PromiseLike<void>;
  /** Reserved and must be omitted or `undefined`. */
  readonly readableType?: undefined;
  /** Called once immediately when the `TransformStream` is constructed. */
  readonly start?: (controller: TransformStreamDefaultController<O>) => void | PromiseLike<void>;
  /** Called for each chunk written to the writable side to enqueue transformed output. */
  readonly transform?: (
    chunk: I,
    controller: TransformStreamDefaultController<O>,
  ) => void | PromiseLike<void>;
  /** Reserved and must be omitted or `undefined`. */
  readonly writableType?: undefined;
}

/**
 * Queuing strategy that measures each queued chunk by its `byteLength`
 * property.
 */
declare class ByteLengthQueuingStrategy implements QueuingStrategy<ArrayBufferView> {
  /** Total byte budget before backpressure is signaled. */
  readonly highWaterMark: number;

  /**
   * Creates a `ByteLengthQueuingStrategy`.
   *
   * @param init Object specifying `highWaterMark` in bytes.
   * @throws `TypeError` When `init.highWaterMark` is missing or cannot be converted to a number.
   */
  constructor(init: QueuingStrategyInit);

  /**
   * Returns `chunk.byteLength`.
   *
   * @param chunk `ArrayBufferView` chunk to measure.
   * @returns Byte length of `chunk`.
   */
  size(chunk: ArrayBufferView): number;
}

/**
 * Queuing strategy that counts each enqueued chunk as size `1`.
 */
declare class CountQueuingStrategy implements QueuingStrategy<unknown> {
  /** Maximum number of queued chunks before backpressure is signaled. */
  readonly highWaterMark: number;

  /**
   * Creates a `CountQueuingStrategy`.
   *
   * @param init Object specifying `highWaterMark` in chunks.
   */
  constructor(init: QueuingStrategyInit);

  /**
   * Always returns `1`.
   *
   * @returns `1`.
   */
  size(): number;
}

/**
 * Pending BYOB read request inside `ReadableByteStreamController`.
 */
declare class ReadableStreamBYOBRequest {
  /**
   * Caller-supplied buffer view to write into (`null` once `respond()` or
   * `respondWithNewView()` has been called).
   */
  readonly view: ArrayBufferView | null;

  /**
   * Commits `bytesWritten` bytes written into `this.view` and fulfills the
   * pending `read()` call.
   *
   * @param bytesWritten Number of bytes written into `this.view`.
   * @throws `RangeError` When `bytesWritten` exceeds `view.byteLength`.
   * @throws `TypeError` When the request is no longer active.
   */
  respond(bytesWritten: number): void;

  /**
   * Fulfills the pending `read()` call using a different `ArrayBufferView`
   * covering the same underlying buffer.
   *
   * @param view Replacement `ArrayBufferView` covering the same buffer.
   */
  respondWithNewView(view: ArrayBufferView): void;
}

/**
 * Controller passed to `UnderlyingByteSource` callbacks (`start` and `pull`)
 * for byte streams (`type: "bytes"`).
 */
declare class ReadableByteStreamController {
  /**
   * Active caller-supplied buffer request waiting to be filled, or `null` if
   * no BYOB read is pending.
   */
  readonly byobRequest: ReadableStreamBYOBRequest | null;
  /**
   * Remaining byte capacity before reaching `highWaterMark` (`null` if closed,
   * `0` if errored).
   */
  readonly desiredSize: number | null;

  /**
   * Closes the associated byte stream once all queued bytes have been read.
   *
   * @throws `TypeError` When the stream is already closed or errored.
   */
  close(): void;

  /**
   * Enqueues `chunk` into the stream's internal byte queue (or satisfies a
   * pending BYOB request).
   *
   * @param chunk `ArrayBufferView` containing bytes to enqueue.
   * @throws `TypeError` When `chunk` is not an `ArrayBufferView`, is detached, or the stream is not readable.
   */
  enqueue(chunk: ArrayBufferView): void;

  /**
   * Transitions the stream into an errored state with `reason`.
   *
   * @param reason Optional error reason.
   */
  error(reason?: unknown): void;
}

/**
 * Controller passed to `UnderlyingDefaultSource` callbacks (`start` and
 * `pull`).
 */
declare class ReadableStreamDefaultController<R = unknown> {
  /**
   * Remaining capacity before `highWaterMark` (`null` if closed, `0` if
   * errored).
   */
  readonly desiredSize: number | null;

  /**
   * Closes the stream once all previously enqueued chunks are consumed.
   */
  close(): void;

  /**
   * Enqueues `chunk` into the stream's internal queue.
   *
   * @param chunk Chunk to enqueue.
   */
  enqueue(chunk?: R): void;

  /**
   * Transitions the stream to an errored state with `reason`.
   *
   * @param reason Optional error reason.
   */
  error(reason?: unknown): void;
}

/**
 * Exclusive reader for default `ReadableStream` instances.
 */
declare class ReadableStreamDefaultReader<R = unknown> {
  /** Resolves when the stream closes or rejects when errored or released. */
  readonly closed: Promise<void>;

  /**
   * Creates an exclusive default reader locked to `stream`.
   *
   * @param stream `ReadableStream` to lock and read from.
   * @throws `TypeError` When `stream` is already locked.
   */
  constructor(stream: ReadableStream<R>);

  /**
   * Cancels the underlying stream while holding the lock.
   *
   * @param reason Optional cancellation reason forwarded to the source.
   * @returns Promise resolving when cancellation completes.
   */
  cancel(reason?: unknown): Promise<void>;

  /**
   * Reads the next chunk from the stream.
   *
   * @returns Promise resolving to `{ done: false, value }` for the next chunk or `{ done: true, value: undefined }` when the stream ends.
   */
  read(): Promise<ReadableStreamReadResult<R>>;

  /** Releases the reader's lock on the stream. */
  releaseLock(): void;
}

/**
 * Exclusive reader for `type: "bytes"` streams that fills caller-provided
 * `ArrayBufferView` buffers without intermediate allocations.
 *
 * @example
 * ```ts
 * const byteStream = new ReadableStream({
 *   type: "bytes",
 *   pull(controller: ReadableByteStreamController) {
 *     const req = controller.byobRequest;
 *     if (req?.view instanceof Uint8Array) {
 *       req.view.set([65, 66, 67]);
 *       req.respond(3);
 *     }
 *     controller.close();
 *   },
 * });
 *
 * const reader = byteStream.getReader({ mode: "byob" });
 * const target = new Uint8Array(16);
 * const result = await reader.read(target, { min: 3 });
 * if (!result.done) {
 *   console.log(new TextDecoder().decode(result.value));
 * }
 * reader.releaseLock();
 * ```
 */
declare class ReadableStreamBYOBReader {
  /**
   * Resolves when the stream closes, or rejects if the stream errors or the
   * lock is released.
   */
  readonly closed: Promise<void>;

  /**
   * Creates an exclusive BYOB reader locked to a byte `stream`.
   *
   * @param stream Byte `ReadableStream<Uint8Array>` to lock and read from.
   * @throws `TypeError` When `stream` is locked or is not a byte stream.
   */
  constructor(stream: ReadableStream<Uint8Array>);

  /**
   * Cancels the underlying byte stream while holding the lock.
   *
   * @param reason Optional cancellation reason forwarded to the source.
   * @returns Promise resolving when cancellation completes.
   */
  cancel(reason?: unknown): Promise<void>;

  /**
   * Transfers `view.buffer` temporarily to the stream and resolves with a new
   * view of the same type over the filled region (or `{ done: true }` on EOF).
   * When `options.min` is specified, waits until at least `min` bytes are read
   * or the stream closes.
   *
   * @param view Caller-supplied `ArrayBufferView` buffer to fill.
   * @param options Optional `{ min }` minimum byte fill requirement.
   * @returns Promise resolving to the filled view result or `{ done: true }`.
   * @throws `TypeError` When `view` has zero `byteLength`, is detached, or `options.min` is invalid.
   */
  read<T extends ArrayBufferView>(
    view: T,
    options?: ReadableStreamBYOBReaderReadOptions,
  ): Promise<ReadableStreamReadResult<T>>;

  /** Releases the reader's lock on the stream. */
  releaseLock(): void;
}

/**
 * Pull-driven or push-driven readable data stream supporting default value
 * streams, byte streams (`type: "bytes"`), async iteration, `pipeTo()` /
 * `pipeThrough()`, `tee()`, `ReadableStream.from()`, and `Transferable`
 * handoff.
 *
 * @example
 * ```ts
 * const source = ReadableStream.from(
 *   (async function* () {
 *     yield "hello ";
 *     yield "web ";
 *     yield "streams";
 *   })(),
 * );
 *
 * const upper = new TransformStream<string, string>({
 *   transform(chunk: string, controller: TransformStreamDefaultController<string>) {
 *     controller.enqueue(chunk.toUpperCase());
 *   },
 * });
 *
 * const output: string[] = [];
 * for await (const chunk of source.pipeThrough(upper)) {
 *   output.push(chunk);
 * }
 * console.log(output.join(""));
 * ```
 */
declare class ReadableStream<R = unknown> {
  /** `true` while a reader holds a lock on the stream. */
  readonly locked: boolean;

  /**
   * Creates a byte-oriented `ReadableStream` (`type: "bytes"`).
   *
   * @param underlyingSource Byte source callbacks (`start`, `pull`, `cancel`) with `type: "bytes"`.
   * @param strategy Optional `{ highWaterMark }` byte backpressure threshold.
   * @throws `TypeError` When `underlyingSource` or `strategy` is invalid.
   */
  constructor(underlyingSource: UnderlyingByteSource, strategy?: { highWaterMark?: number });
  /**
   * Creates a default `ReadableStream<R>`.
   *
   * @param underlyingSource Optional source callbacks (`start`, `pull`, `cancel`).
   * @param strategy Optional backpressure queuing strategy.
   * @throws `TypeError` When `type` is neither `undefined` nor `"bytes"`, or `strategy` is invalid.
   */
  constructor(underlyingSource?: UnderlyingDefaultSource<R>, strategy?: QueuingStrategy<R>);

  /**
   * Signals that the consumer is no longer interested in the stream and
   * invokes the source's `cancel(reason)` callback.
   *
   * @param reason Optional cancellation reason.
   * @returns Promise resolving when cancellation completes.
   * @throws `TypeError` When the stream is currently locked.
   */
  cancel(reason?: unknown): Promise<void>;

  /**
   * Creates a `ReadableStream<T>` from any synchronous `Iterable<T>` or
   * `AsyncIterable<T>`.
   *
   * @param asyncIterable Source synchronous or asynchronous iterable.
   * @returns A `ReadableStream<T>` yielding values from `asyncIterable`.
   * @throws `TypeError` When `asyncIterable` implements neither `[Symbol.asyncIterator]` nor `[Symbol.iterator]`.
   */
  static from<T>(asyncIterable: Iterable<T> | AsyncIterable<T>): ReadableStream<T>;

  /**
   * Acquires an exclusive lock and returns a `ReadableStreamBYOBReader` for a
   * `type: "bytes"` stream.
   *
   * @param options `{ mode: "byob" }` to request a BYOB reader.
   * @returns Exclusive `ReadableStreamBYOBReader`.
   * @throws `TypeError` When the stream is already locked or is not a byte stream.
   */
  getReader(options: { mode: "byob" }): ReadableStreamBYOBReader;
  /**
   * Acquires an exclusive lock and returns a `ReadableStreamDefaultReader<R>`.
   *
   * @returns Exclusive `ReadableStreamDefaultReader<R>`.
   * @throws `TypeError` When the stream is already locked.
   */
  getReader(): ReadableStreamDefaultReader<R>;

  /**
   * Pipes this stream into `transform.writable` and returns
   * `transform.readable`.
   *
   * @param transform `{ readable, writable }` transform pair.
   * @param options Optional `StreamPipeOptions` (`preventClose`, `preventAbort`, `preventCancel`, `signal`).
   * @returns The readable output side `transform.readable`.
   * @throws `TypeError` When either stream is already locked.
   */
  pipeThrough<T>(
    transform: ReadableWritablePair<T, R>,
    options?: StreamPipeOptions,
  ): ReadableStream<T>;

  /**
   * Pipes all chunks to `destination` with automatic backpressure and
   * error/abort propagation.
   *
   * @param destination Destination `WritableStream<R>`.
   * @param options Optional `StreamPipeOptions`.
   * @returns Promise resolving when the pipe finishes cleanly.
   * @throws `TypeError` When either stream is locked.
   * @throws `unknown` When the pipe fails (rejects with the underlying stream or abort error).
   */
  pipeTo(destination: WritableStream<R>, options?: StreamPipeOptions): Promise<void>;

  /**
   * Splits the stream into two independent `ReadableStream<R>` branches
   * receiving the same chunks.
   *
   * @returns Two-element tuple of branched `ReadableStream<R>` instances.
   * @throws `TypeError` When the stream is already locked.
   */
  tee(): [ReadableStream<R>, ReadableStream<R>];

  /**
   * Returns an `AsyncIterableIterator<R>` for consuming chunks with
   * `for await...of`.
   *
   * @param options Optional `{ preventCancel }` iterator options.
   * @returns Async iterator over stream chunks.
   */
  values(options?: ReadableStreamIteratorOptions): AsyncIterableIterator<R>;

  /**
   * Alias for `values(options)`, enabling `for await (const chunk of stream)`.
   *
   * @param options Optional `{ preventCancel }` iterator options.
   * @returns Async iterator over stream chunks.
   */
  [Symbol.asyncIterator](options?: ReadableStreamIteratorOptions): AsyncIterableIterator<R>;
}

/**
 * Controller passed to `UnderlyingSink` callbacks (`start` and `write`).
 */
declare class WritableStreamDefaultController {
  /** `AbortSignal` aborted when the stream is aborted via `abort()`. */
  readonly signal: AbortSignal;

  /**
   * Transitions the writable stream into an errored state with `reason`.
   *
   * @param reason Optional error reason.
   */
  error(reason?: unknown): void;
}

/**
 * Exclusive writer handle for a `WritableStream`.
 */
declare class WritableStreamDefaultWriter<W = unknown> {
  /** Resolves when the stream closes or rejects if errored. */
  readonly closed: Promise<void>;
  /** Remaining capacity before reaching `highWaterMark`. */
  readonly desiredSize: number | null;
  /** Resolves when `desiredSize` transitions from `<= 0` to `> 0`. */
  readonly ready: Promise<void>;

  /**
   * Creates an exclusive writer locked to `stream`.
   *
   * @param stream `WritableStream<W>` to lock and write to.
   * @throws `TypeError` When `stream` is already locked.
   */
  constructor(stream: WritableStream<W>);

  /**
   * Aborts the underlying writable stream.
   *
   * @param reason Optional abort reason.
   * @returns Promise resolving when abort completes.
   */
  abort(reason?: unknown): Promise<void>;

  /**
   * Closes the underlying writable stream once pending writes finish.
   *
   * @returns Promise resolving when the stream finishes closing.
   */
  close(): Promise<void>;

  /** Releases the writer's lock on the stream. */
  releaseLock(): void;

  /**
   * Writes `chunk` to the sink and resolves when the sink accepts it.
   *
   * @param chunk Chunk to write.
   * @returns Promise resolving once the chunk has been accepted by the sink.
   */
  write(chunk?: W): Promise<void>;
}

/**
 * Backpressure-managed destination sink for streaming chunks. `WritableStream`
 * is `Transferable`.
 *
 * @example
 * ```ts
 * const chunks: string[] = [];
 * const writable = new WritableStream<string>({
 *   write(chunk: string) {
 *     chunks.push(chunk);
 *   },
 * });
 *
 * const writer = writable.getWriter();
 * await writer.ready;
 * await writer.write("first");
 * await writer.write("second");
 * await writer.close();
 * console.log(chunks.join(", "));
 * ```
 */
declare class WritableStream<W = unknown> {
  /** `true` while a writer holds a lock on the stream. */
  readonly locked: boolean;

  /**
   * Creates a `WritableStream<W>`.
   *
   * @param underlyingSink Optional sink callbacks (`start`, `write`, `close`, `abort`).
   * @param strategy Optional backpressure queuing strategy.
   */
  constructor(underlyingSink?: UnderlyingSink<W>, strategy?: QueuingStrategy<W>);

  /**
   * Aborts the stream and signals `controller.signal`.
   *
   * @param reason Optional abort reason.
   * @returns Promise resolving when abort completes.
   */
  abort(reason?: unknown): Promise<void>;

  /**
   * Closes the stream after all queued writes complete.
   *
   * @returns Promise resolving when the stream finishes closing.
   */
  close(): Promise<void>;

  /**
   * Acquires an exclusive lock and returns a `WritableStreamDefaultWriter<W>`.
   *
   * @returns Exclusive `WritableStreamDefaultWriter<W>`.
   * @throws `TypeError` When the stream is already locked.
   */
  getWriter(): WritableStreamDefaultWriter<W>;
}

/**
 * Controller passed to `Transformer` callbacks (`start`, `transform`, `flush`).
 */
declare class TransformStreamDefaultController<O = unknown> {
  /** Desired size of the readable side's internal queue. */
  readonly desiredSize: number | null;

  /**
   * Enqueues a transformed chunk onto the readable side.
   *
   * @param chunk Transformed output chunk to enqueue.
   */
  enqueue(chunk?: O): void;

  /**
   * Errors both the readable and writable sides of the `TransformStream`.
   *
   * @param reason Optional error reason.
   */
  error(reason?: unknown): void;

  /**
   * Closes the readable side and errors the writable side.
   */
  terminate(): void;
}

/**
 * Duplex pair of a `WritableStream` input and a `ReadableStream` output.
 * `TransformStream` is `Transferable`.
 */
declare class TransformStream<I = unknown, O = unknown> implements GenericTransformStream {
  /** Output readable side. */
  readonly readable: ReadableStream<O>;
  /** Input writable side. */
  readonly writable: WritableStream<I>;

  /**
   * Creates a `TransformStream<I, O>`.
   *
   * @param transformer Optional lifecycle callbacks (`start`, `transform`, `flush`, `cancel`).
   * @param writableStrategy Optional queuing strategy for the writable side.
   * @param readableStrategy Optional queuing strategy for the readable side.
   */
  constructor(
    transformer?: Transformer<I, O>,
    writableStrategy?: QueuingStrategy<I>,
    readableStrategy?: QueuingStrategy<O>,
  );
}
