/** Shared types, constants, helpers, and queuing strategies for Web Streams.
 *
 * @module ttunlov:web/_streams/types
 * @internal
 */

/** Default element width in bytes for byte-stream view creation. */
export const DEFAULT_BYTES_PER_ELEMENT = 1;
/** Default high water mark for byte streams. */
export const DEFAULT_BYTE_HIGH_WATER_MARK = 0;
/** Default high water mark for object streams. */
export const DEFAULT_OBJECT_HIGH_WATER_MARK = 1;
/** Default chunk size returned when no byte size strategy is active. */
export const DEFAULT_CHUNK_SIZE = 1;
/** Default minimum byte count requested by BYOB reads. */
export const DEFAULT_MINIMUM_BYOB_READ_BYTES = 1;
/** Internal brand symbol identifying genuine `ReadableStream` instances without circular imports. */
export const READABLE_STREAM_BRAND: unique symbol = Symbol("ttunlov.ReadableStream");

/** Promise paired with its external settlement callbacks. */
export interface Deferred<T = unknown> {
  readonly promise: Promise<T>;
  readonly reject: (reason?: unknown) => void;
  readonly resolve: (resolvedValue: T) => void;
}

/** Pending read request tracking a caller-supplied BYOB view. */
export interface ByobReadRequest extends Deferred<LocalReadResult> {
  bytesWritten: number;
  min: number;
  view: ArrayBufferView;
}

/** Result entry produced by stream readers and async iterators. */
export interface LocalReadResult {
  readonly done: boolean;
  readonly value: unknown;
}

/** Queued chunk and its computed strategy size for default readable streams. */
export interface DefaultQueueEntry {
  readonly size: number;
  readonly value: unknown;
}

/** Normalized queuing strategy with concrete high water mark and size function. */
export interface ResolvedQueuingStrategy {
  readonly highWaterMark: number;
  readonly size: (chunk: unknown) => number;
}

/** Optional queuing strategy supplied to stream constructors. */
export interface LocalQueuingStrategy {
  readonly highWaterMark?: number;
  readonly size?: (chunk: unknown) => number;
}

/** Underlying source callbacks accepted by `ReadableStream`. */
export interface LocalUnderlyingSource {
  readonly type?: string;
  readonly cancel?: (reason?: unknown) => unknown;
  readonly pull?: (controller: unknown) => unknown;
  readonly start?: (controller: unknown) => unknown;
}

/** Underlying sink callbacks accepted by `WritableStream`. */
export interface LocalUnderlyingSink {
  readonly abort?: (reason?: unknown) => unknown;
  readonly close?: () => unknown;
  readonly start?: (controller: unknown) => unknown;
  readonly write?: (chunk: unknown, controller: unknown) => unknown;
}

/** Transformer callbacks accepted by `TransformStream`. */
export interface LocalTransformer {
  readonly cancel?: (reason?: unknown) => unknown;
  readonly flush?: (controller: unknown) => unknown;
  readonly start?: (controller: unknown) => unknown;
  readonly transform?: (chunk: unknown, controller: unknown) => unknown;
}

/** Options accepted by `ReadableStream.prototype.getReader`. */
export interface LocalReaderOptions {
  readonly mode?: string;
}

/** Options accepted by `ReadableStreamBYOBReader.prototype.read`. */
export interface LocalByobReadOptions {
  readonly min?: number;
}

/** Options accepted by `ReadableStream.prototype.values`. */
export interface LocalIteratorOptions {
  readonly preventCancel?: boolean;
}

/** Options accepted by `pipeTo` and `pipeThrough`. */
export interface LocalPipeOptions {
  readonly preventAbort?: boolean;
  readonly preventCancel?: boolean;
  readonly preventClose?: boolean;
  readonly signal?: AbortSignal;
}

/** Readable and writable pair accepted by `pipeThrough`. */
export interface LocalTransformPair {
  readonly readable: unknown;
  readonly writable: unknown;
}

/** Constructor shape for typed array views reconstructed during BYOB reads. */
export interface TypedArrayViewConstructor {
  readonly BYTES_PER_ELEMENT?: number;
  new (buffer: ArrayBufferLike, byteOffset: number, length: number): ArrayBufferView;
}

/** Step object returned by synchronous or asynchronous iterators. */
export interface GenericIteratorStep {
  done?: boolean;
  value?: unknown;
}

/** Minimal iterator contract consumed by `ReadableStream.from`. */
export interface GenericIterator {
  next(): GenericIteratorStep | PromiseLike<GenericIteratorStep>;
  return?(returnValue?: unknown): GenericIteratorStep | PromiseLike<GenericIteratorStep>;
}

/** Queued write operation awaiting processing by a `WritableStream`. */
export interface WritableQueueWriteEntry {
  readonly chunk: unknown;
  readonly deferred: Deferred<void>;
  readonly kind: "write";
  readonly size: number;
}

/** Queued close operation awaiting processing by a `WritableStream`. */
export interface WritableQueueCloseEntry {
  readonly deferred: Deferred<void>;
  readonly kind: "close";
  readonly size: number;
}

/** Union of queued entries inside a `WritableStream`. */
export type WritableQueueEntry = WritableQueueWriteEntry | WritableQueueCloseEntry;

/** Async iterable iterator returned by `ReadableStream.prototype.values`. */
export interface LocalAsyncIterableIterator {
  next(): Promise<LocalReadResult>;
  return(returnValue?: unknown): Promise<LocalReadResult>;
  [Symbol.asyncIterator](): LocalAsyncIterableIterator;
}

/** Structural writer surface required by stream piping helpers. */
export interface WritableStreamWriterLike {
  abort(reason?: unknown): Promise<unknown>;
  close(): Promise<void>;
  readonly ready: Promise<void>;
  releaseLock(): void;
  write(chunk?: unknown): Promise<void>;
}

/** Structural writable stream surface required by stream piping helpers. */
export interface WritableStreamLike {
  getWriter(): WritableStreamWriterLike;
  readonly locked: boolean;
}

/** Subset of `globalThis` populated by `installStreams`. */
export interface StreamsGlobalTarget {
  ByteLengthQueuingStrategy: unknown;
  CountQueuingStrategy: unknown;
  ReadableByteStreamController: unknown;
  ReadableStream: unknown;
  ReadableStreamBYOBReader: unknown;
  ReadableStreamBYOBRequest: unknown;
  ReadableStreamDefaultController: unknown;
  ReadableStreamDefaultReader: unknown;
  TransformStream: unknown;
  TransformStreamDefaultController: unknown;
  WritableStream: unknown;
  WritableStreamDefaultController: unknown;
  WritableStreamDefaultWriter: unknown;
}

/** Lifecycle state values for a `ReadableStream`. */
export type ReadableStreamState = "readable" | "closed" | "errored";
/** Lifecycle state values for a `WritableStream`. */
export type WritableStreamState = "writable" | "closed" | "errored";

function noopDeferredCallback(): void {}

/** Creates a promise together with its resolve and reject callbacks. */
export function createDeferred<T = unknown>(): Deferred<T> {
  let resolve: (resolvedValue: T) => void = noopDeferredCallback;
  let reject: (reason?: unknown) => void = noopDeferredCallback;
  const promise = new Promise<T>(function (resolveCallback, rejectCallback): void {
    resolve = resolveCallback;
    reject = rejectCallback;
  });
  return { promise: promise, resolve: resolve, reject: reject };
}

/** Creates a rejected promise preserving an arbitrary Web Streams rejection reason verbatim. */
export function rejectWithReason<T = unknown>(reason: unknown): Promise<T> {
  const deferred = createDeferred<T>();
  deferred.reject(reason);
  return deferred.promise;
}

/** Builds a view of the same typed array constructor over the given byte slice. */
export function createSameTypeView(
  template: ArrayBufferView,
  buffer: ArrayBufferLike,
  byteOffset: number,
  byteLength: number,
): ArrayBufferView {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- preserves caller's TypedArray constructor for BYOB view reconstruction
  const ViewConstructor = template.constructor as TypedArrayViewConstructor;
  const bytesPerElement = ViewConstructor.BYTES_PER_ELEMENT ?? DEFAULT_BYTES_PER_ELEMENT;
  if (bytesPerElement === DEFAULT_BYTES_PER_ELEMENT) {
    return new ViewConstructor(buffer, byteOffset, byteLength);
  }
  return new ViewConstructor(buffer, byteOffset, Math.floor(byteLength / bytesPerElement));
}

/** Converts a completed BYOB request into a reader result object. */
export function resolveByobView(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- ByobReadRequest carries mutable view and bytesWritten state
  byobRequest: ByobReadRequest,
  buffer: ArrayBufferLike = byobRequest.view.buffer,
): LocalReadResult {
  if (byobRequest.bytesWritten > 0) {
    const filledView = createSameTypeView(
      byobRequest.view,
      buffer,
      byobRequest.view.byteOffset,
      byobRequest.bytesWritten,
    );
    return { done: false, value: filledView };
  }
  return { done: true, value: undefined };
}

/** Invokes an optional callback asynchronously on a resolved microtask. */
export function invokeAsyncCallback(
  context: object | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- callback parameter uses contravariant never[]
  callback: ((...args: never[]) => unknown) | undefined,
  args: readonly unknown[] = [],
): Promise<unknown> {
  if (!callback) {
    return Promise.resolve();
  }
  return Promise.resolve().then((): unknown =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- forwards validated args array to user stream callback
    (callback as (...callbackArgs: readonly unknown[]) => unknown).apply(context, args.slice()),
  );
}

function defaultByteChunkSize(chunk: unknown): number {
  if (!ArrayBuffer.isView(chunk)) {
    throw new TypeError("Byte stream chunk must be an ArrayBufferView");
  }
  return chunk.byteLength;
}

function defaultObjectChunkSize(): number {
  return DEFAULT_CHUNK_SIZE;
}

/** Validates and fills defaults for an optional stream queuing strategy. */
export function resolveQueuingStrategy(
  strategy: LocalQueuingStrategy | undefined,
  defaultHighWaterMark: number,
  isByteStream: boolean,
): ResolvedQueuingStrategy {
  const resolvedInput: LocalQueuingStrategy = strategy ?? {};
  const highWaterMark = resolvedInput.highWaterMark ?? defaultHighWaterMark;
  if (Number.isNaN(highWaterMark) || highWaterMark < 0) {
    throw new RangeError("Invalid highWaterMark");
  }
  const defaultSizeCallback = isByteStream ? defaultByteChunkSize : defaultObjectChunkSize;
  const sizeCallback = resolvedInput.size ?? defaultSizeCallback;
  return { highWaterMark: highWaterMark, size: sizeCallback };
}

/** Built-in queuing strategy that measures chunks by `byteLength`. */
export class ByteLengthQueuingStrategy {
  readonly highWaterMark: number;

  constructor(init: Readonly<{ readonly highWaterMark: number }>) {
    if (Object.is(init, null) || typeof init !== "object") {
      throw new TypeError("ByteLengthQueuingStrategy requires an init object");
    }
    this.highWaterMark = init.highWaterMark;
  }

  size(chunk: ArrayBufferView): number {
    return chunk.byteLength;
  }
}

/** Built-in queuing strategy that counts every chunk as size `1`. */
export class CountQueuingStrategy {
  readonly highWaterMark: number;

  constructor(init: Readonly<{ readonly highWaterMark: number }>) {
    if (Object.is(init, null) || typeof init !== "object") {
      throw new TypeError("CountQueuingStrategy requires an init object");
    }
    this.highWaterMark = init.highWaterMark;
  }

  size(): number {
    return DEFAULT_CHUNK_SIZE;
  }
}
