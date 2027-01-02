/**
 * Byte-buffer concatenation and stream read/write
 * utilities.
 *
 * @module ttunlov:bytes/buffer
 */
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";

/**
 * Returns a `Uint8Array` view over a `Uint8Array`, `ArrayBuffer`, other
 * `ArrayBufferView`, or UTF-8-encoded `string`.
 *
 * @param input Source buffer, typed-array view, or UTF-8 string.
 * @returns A `Uint8Array` representing `input`.
 *
 * @example
 * ```ts
 * import { bytesFromSource } from "ttunlov:bytes/buffer";
 *
 * const view = bytesFromSource(new Uint16Array([0x0102]));
 * console.log(view.byteLength); // 2
 * ```
 */
export function bytesFromSource(input: BufferSource | string): Uint8Array {
  if (typeof input === "string") {
    return encodeUTF8Text(input);
  }
  if (input instanceof Uint8Array) {
    return input;
  }
  if (input instanceof ArrayBuffer) {
    return new Uint8Array(input);
  }
  return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
}

/**
 * Concatenates a sequence of byte chunks into a single owned `Uint8Array<ArrayBuffer>`.
 *
 * @param chunks Ordered byte slices to copy into the merged buffer.
 * @returns A newly allocated `Uint8Array<ArrayBuffer>` containing all chunk bytes in order.
 *
 * @example
 * ```ts
 * import { concatBytes } from "ttunlov:bytes/buffer";
 *
 * const merged = concatBytes([new Uint8Array([1, 2]), new Uint8Array([3, 4])]);
 * console.log(merged.byteLength); // 4
 * ```
 */
export function concatBytes(chunks: readonly Readonly<Uint8Array>[]): Uint8Array {
  let totalByteLength = 0;
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    if (chunk !== undefined) {
      totalByteLength += chunk.byteLength;
    }
  }
  const merged = new Uint8Array(new ArrayBuffer(totalByteLength));
  let writeOffset = 0;
  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    if (chunk !== undefined) {
      merged.set(chunk, writeOffset);
      writeOffset += chunk.byteLength;
    }
  }
  return merged;
}

/**
 * Copies a byte slice into a newly allocated owned `Uint8Array<ArrayBuffer>`.
 *
 * @param source Byte slice to copy.
 * @returns A new `Uint8Array<ArrayBuffer>` containing the copied bytes.
 *
 * @example
 * ```ts
 * import { copyBytes } from "ttunlov:bytes/buffer";
 *
 * const copy = copyBytes(new Uint8Array([1, 2, 3]));
 * console.log(copy.byteLength); // 3
 * ```
 */
export function copyBytes(source: Readonly<Uint8Array>): Uint8Array {
  const copy = new Uint8Array(new ArrayBuffer(source.byteLength));
  copy.set(source);
  return copy;
}

/**
 * Drains a `ReadableStream<Uint8Array>` to completion and returns all received bytes
 * as a single owned `Uint8Array<ArrayBuffer>`. Always releases the stream reader lock.
 *
 * @param stream Source byte stream, or `null` to return an empty buffer.
 * @returns All bytes read from the stream concatenated in order.
 *
 * @example
 * ```ts
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 *
 * const response = new Response("hello");
 * const bytes = await readStreamBytes(response.body);
 * console.log(bytes.byteLength); // 5
 * ```
 */
export async function readStreamBytes(
  stream: Readonly<ReadableStream<Uint8Array>> | null,
): Promise<Uint8Array> {
  if (stream === null) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- sequential ReadableStream drain
      const step = await reader.read();
      if (step.done) {
        break;
      }
      if (step.value !== undefined) {
        chunks.push(step.value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return concatBytes(chunks);
}

/**
 * Drains a `ReadableStream<Uint8Array>` to completion and decodes its bytes as UTF-8 text.
 * Always releases the stream reader lock.
 *
 * @param stream Source byte stream, or `null` to return an empty string.
 * @returns Decoded UTF-8 string.
 *
 * @example
 * ```ts
 * import { readStreamText } from "ttunlov:bytes/buffer";
 *
 * const response = new Response("hello");
 * const text = await readStreamText(response.body);
 * console.log(text); // "hello"
 * ```
 */
export async function readStreamText(
  stream: Readonly<ReadableStream<Uint8Array>> | null,
): Promise<string> {
  const bytes = await readStreamBytes(stream);
  return decodeUTF8Bytes(bytes, { fatal: false });
}

/**
 * Writes a byte slice to a `WritableStream<Uint8Array>` and always releases
 * the stream writer lock.
 *
 * @param stream Destination byte stream.
 * @param bytes Bytes to write.
 *
 * @example
 * ```ts
 * import { writeStreamBytes } from "ttunlov:bytes/buffer";
 *
 * const chunks: Uint8Array[] = [];
 * const stream = new WritableStream<Uint8Array>({
 *   write(chunk) {
 *     chunks.push(chunk);
 *   },
 * });
 * await writeStreamBytes(stream, new Uint8Array([1, 2, 3]));
 * console.log(chunks.length); // 1
 * ```
 */
export async function writeStreamBytes<ChunkType extends Readonly<Uint8Array> = Uint8Array>(
  stream: Readonly<WritableStream<ChunkType>>,
  bytes: ChunkType,
): Promise<void> {
  const writer = stream.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

/**
 * UTF-8 encodes `text`, writes it to a `WritableStream<Uint8Array>`, and always
 * releases the stream writer lock.
 *
 * @param stream Destination byte stream.
 * @param text UTF-8 string to encode and write.
 *
 * @example
 * ```ts
 * import { writeStreamText } from "ttunlov:bytes/buffer";
 *
 * const chunks: Uint8Array[] = [];
 * const stream = new WritableStream<Uint8Array>({
 *   write(chunk) {
 *     chunks.push(chunk);
 *   },
 * });
 * await writeStreamText(stream, "hello\n");
 * console.log(chunks.length); // 1
 * ```
 */
export async function writeStreamText(
  stream: Readonly<WritableStream<Uint8Array>>,
  text: string,
): Promise<void> {
  await writeStreamBytes(stream, encodeUTF8Text(text));
}
