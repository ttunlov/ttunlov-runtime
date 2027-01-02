/**
 * `ttunlov:compression/deflate`: Synchronous one-shot and streaming raw
 * DEFLATE compression and decompression.
 */

import {
  compressFormatBytes,
  createFormatCompressStream,
  createFormatDecompressStream,
  decompressFormatBytes,
} from "ttunlov:compression/_internal";

/**
 * Synchronously compresses bytes or a UTF-8 string into raw DEFLATE format.
 *
 * @param input Raw bytes or UTF-8 text to compress.
 * @returns Raw DEFLATE-compressed bytes in an owned `Uint8Array<ArrayBuffer>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { compressBytes, decompressBytes } from "ttunlov:compression/deflate";
 *
 * const compressed = compressBytes("hello deflate");
 * const restored = decompressBytes(compressed);
 * console.log(new TextDecoder().decode(restored)); // "hello deflate"
 * ```
 */
export function compressBytes(input: Readonly<Uint8Array> | string): Uint8Array<ArrayBuffer> {
  return compressFormatBytes("deflate-raw", input);
}

/**
 * Synchronously decompresses raw DEFLATE-encoded bytes.
 *
 * @param input Raw DEFLATE-compressed byte buffer.
 * @returns Decompressed bytes in an owned `Uint8Array<ArrayBuffer>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { compressBytes, decompressBytes } from "ttunlov:compression/deflate";
 *
 * const compressed = compressBytes(new Uint8Array([1, 2, 3, 4]));
 * const restored = decompressBytes(compressed);
 * console.log(restored.byteLength); // 4
 * ```
 */
export function decompressBytes(input: Readonly<Uint8Array>): Uint8Array<ArrayBuffer> {
  return decompressFormatBytes("deflate-raw", input);
}

/**
 * Creates a streaming raw DEFLATE compressor `TransformStream`.
 *
 * @returns A transform stream that compresses incoming byte or UTF-8 string chunks to raw DEFLATE bytes.
 * @supports native
 *
 * @example
 * ```ts
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 * import { createCompressStream, createDecompressStream } from "ttunlov:compression/deflate";
 *
 * const source = new Response("hello stream").body;
 * const roundTripped = source!
 *   .pipeThrough(createCompressStream())
 *   .pipeThrough(createDecompressStream());
 * console.log(new TextDecoder().decode(await readStreamBytes(roundTripped))); // "hello stream"
 * ```
 */
export function createCompressStream(): TransformStream<
  Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
  Uint8Array<ArrayBuffer>
> {
  return createFormatCompressStream("deflate-raw");
}

/**
 * Creates a streaming raw DEFLATE decompressor `TransformStream`.
 *
 * @returns A transform stream that decompresses incoming raw DEFLATE byte chunks.
 * @supports native
 *
 * @example
 * ```ts
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 * import { compressBytes, createDecompressStream } from "ttunlov:compression/deflate";
 *
 * const compressed = compressBytes("hello stream");
 * const stream = new Response(compressed).body!.pipeThrough(createDecompressStream());
 * console.log(new TextDecoder().decode(await readStreamBytes(stream))); // "hello stream"
 * ```
 */
export function createDecompressStream(): TransformStream<
  Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView,
  Uint8Array<ArrayBuffer>
> {
  return createFormatDecompressStream("deflate-raw");
}
