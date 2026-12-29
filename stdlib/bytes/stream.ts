/**
 * `ttunlov:bytes/stream`: Pure TypeScript sequential byte-stream cursor
 * utilities over `ReadableStream<Uint8Array>`.
 */

/**
 * Sequential byte cursor over a `ReadableStream<Uint8Array>` supporting exact
 * reads, bounded chunk reads, and byte skips.
 *
 * @example
 * ```ts
 * import type { StreamByteCursor } from "ttunlov:bytes/stream";
 * import { createStreamByteCursor } from "ttunlov:bytes/stream";
 *
 * const stream = new ReadableStream<Uint8Array>({
 *   start(controller) {
 *     controller.enqueue(new Uint8Array([1, 2, 3, 4]));
 *     controller.close();
 *   },
 * });
 * const cursor: StreamByteCursor = createStreamByteCursor(stream);
 * const header = await cursor.readExact(2);
 * cursor.release();
 * console.log(header?.byteLength, cursor.offset);
 * ```
 */
export interface StreamByteCursor {
  /** Total number of bytes consumed from the underlying stream so far. */
  readonly offset: number;
  /**
   * Reads the next available chunk of up to `maximumBytes` bytes.
   *
   * @param maximumBytes Maximum number of bytes to return.
   * @returns Next chunk containing between `1` and `maximumBytes` bytes (or `0` when `maximumBytes <= 0`).
   * @throws `RangeError` When the stream ends before any byte is available.
   */
  readChunkUpTo(maximumBytes: number): Promise<Uint8Array>;
  /**
   * Reads exactly `byteLength` bytes from the stream.
   *
   * When `allowImmediateEOF` is `true` and the stream ends before any bytes are
   * read, resolves to `null`. Otherwise throws `RangeError` if the stream ends
   * early.
   *
   * @param byteLength Exact number of bytes to read.
   * @param allowImmediateEOF Whether to return `null` on EOF before byte 0.
   * @returns Exact byte buffer, or `null` on allowed immediate EOF.
   * @throws `RangeError` When the stream ends before `byteLength` bytes are read.
   */
  readExact(byteLength: number, allowImmediateEOF?: boolean): Promise<Uint8Array | null>;
  /** Releases the underlying `ReadableStreamDefaultReader` lock. */
  release(): void;
  /**
   * Discards exactly `byteLength` bytes from the stream.
   *
   * @param byteLength Number of bytes to skip.
   * @throws `RangeError` When the stream ends before `byteLength` bytes are skipped.
   */
  skip(byteLength: number): Promise<void>;
}

/**
 * Creates a sequential `StreamByteCursor` over a `ReadableStream<Uint8Array>`.
 *
 * @param stream Source byte stream to wrap.
 * @returns A `StreamByteCursor` for exact reads, bounded chunk reads, and skips.
 *
 * @example
 * ```ts
 * import { createStreamByteCursor } from "ttunlov:bytes/stream";
 *
 * const stream = new ReadableStream<Uint8Array>({
 *   start(controller) {
 *     controller.enqueue(new Uint8Array([10, 20, 30]));
 *     controller.close();
 *   },
 * });
 * const cursor = createStreamByteCursor(stream);
 * await cursor.skip(1);
 * const bytes = await cursor.readExact(2);
 * cursor.release();
 * console.log(bytes?.[0], bytes?.[1]); // 20 30
 * ```
 */
export function createStreamByteCursor(stream: ReadableStream<Uint8Array>): StreamByteCursor {
  const reader = stream.getReader();
  let bufferedChunk: Uint8Array = new Uint8Array(0);
  let bufferedOffset = 0;
  let totalOffset = 0;
  let isDone = false;

  async function fillBuffer(): Promise<boolean> {
    if (bufferedOffset < bufferedChunk.byteLength) {
      return true;
    }
    if (isDone) {
      return false;
    }
    const step = await reader.read();
    if (step.done) {
      isDone = true;
      return false;
    }
    if (step.value !== undefined && step.value.byteLength > 0) {
      bufferedChunk = step.value;
      bufferedOffset = 0;
      return true;
    }
    return fillBuffer();
  }

  function advanceSlice(limit: number): Uint8Array {
    const available = bufferedChunk.byteLength - bufferedOffset;
    const count = Math.min(available, limit);
    const slice = bufferedChunk.subarray(bufferedOffset, bufferedOffset + count);
    bufferedOffset += count;
    totalOffset += count;
    return slice;
  }

  async function readExactInto(
    output: Uint8Array<ArrayBuffer>,
    written: number,
    allowImmediateEOF: boolean,
  ): Promise<Uint8Array<ArrayBuffer> | null> {
    if (written >= output.byteLength) {
      return output;
    }
    const hasMore = await fillBuffer();
    if (!hasMore) {
      if (allowImmediateEOF && written === 0) {
        return null;
      }
      throw new RangeError("Unexpected end of byte stream");
    }
    const slice = advanceSlice(output.byteLength - written);
    output.set(slice, written);
    return readExactInto(output, written + slice.byteLength, allowImmediateEOF);
  }

  async function skipRemaining(remaining: number): Promise<void> {
    if (remaining <= 0) {
      return;
    }
    const hasMore = await fillBuffer();
    if (!hasMore) {
      throw new RangeError("Unexpected end of byte stream");
    }
    const slice = advanceSlice(remaining);
    await skipRemaining(remaining - slice.byteLength);
  }

  return {
    get offset(): number {
      return totalOffset;
    },
    readExact(byteLength: number, allowImmediateEOF = false): Promise<Uint8Array | null> {
      if (byteLength === 0) {
        return Promise.resolve(new Uint8Array(0));
      }
      const output = new Uint8Array(new ArrayBuffer(byteLength));
      return readExactInto(output, 0, allowImmediateEOF);
    },
    async readChunkUpTo(maximumBytes: number): Promise<Uint8Array> {
      if (maximumBytes <= 0) {
        return new Uint8Array(0);
      }
      const hasMore = await fillBuffer();
      if (!hasMore) {
        throw new RangeError("Unexpected end of byte stream");
      }
      const slice = advanceSlice(maximumBytes);
      const chunk = new Uint8Array(new ArrayBuffer(slice.byteLength));
      chunk.set(slice);
      return chunk;
    },
    skip(byteLength: number): Promise<void> {
      return skipRemaining(byteLength);
    },
    release(): void {
      reader.releaseLock();
    },
  };
}
