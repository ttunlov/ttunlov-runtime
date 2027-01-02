/**
 * Stream and timer helpers for first-party stdlib test suites.
 *
 * @module ttunlov:test/_internal/streams
 * @internal
 */

/**
 * Creates a `ReadableStream` that synchronously enqueues `chunks` and closes.
 *
 * @param chunks Ordered chunks to emit from the stream.
 * @returns Readable stream emitting each chunk in order.
 */
export function createChunkStream<Chunk>(chunks: readonly Chunk[]): ReadableStream<Chunk> {
  return new ReadableStream<Chunk>({
    start(controller): void {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

/**
 * Drains a `ReadableStream` sequentially into an array of emitted chunks,
 * always releasing the stream reader lock.
 *
 * @param stream Source stream to drain.
 * @returns Ordered array of chunks yielded before stream close.
 */
export async function collectStreamChunks<Chunk>(stream: ReadableStream<Chunk>): Promise<Chunk[]> {
  const reader = stream.getReader();
  const chunks: Chunk[] = [];
  try {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- sequential ReadableStream drain
      const step = await reader.read();
      if (step.done) {
        break;
      }
      chunks.push(step.value);
    }
  } finally {
    reader.releaseLock();
  }
  return chunks;
}

/**
 * Drains a `ReadableStream<string>` to completion and returns the concatenated
 * text, always releasing the stream reader lock.
 *
 * @param stream Source string stream to read.
 * @returns Concatenated string from all yielded chunks.
 */
export async function collectStreamStrings(stream: ReadableStream<string>): Promise<string> {
  const chunks = await collectStreamChunks(stream);
  return chunks.join("");
}

/**
 * Returns a promise that resolves after `milliseconds` have elapsed.
 *
 * @param milliseconds Delay duration in milliseconds.
 */
export function delayMilliseconds(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve): void => {
    setTimeout(resolve, milliseconds);
  });
}
