/**
 * `ttunlov:compression/gzip`: Synchronous one-shot and streaming gzip
 * compression and decompression backed by the native Rust compression bridge.
 */

import {
  compressFormatBytes,
  createFormatCompressStream,
  createFormatDecompressStream,
  decompressFormatBytes,
} from "ttunlov:compression/_internal";

/**
 * Synchronously compresses bytes or a UTF-8 string into gzip format.
 *
 * @param input Raw bytes or UTF-8 text to compress.
 * @returns Gzip-compressed bytes in an owned `Uint8Array<ArrayBuffer>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { compressBytes, decompressBytes } from "ttunlov:compression/gzip";
 *
 * const compressed = compressBytes("hello gzip");
 * const restored = decompressBytes(compressed);
 * console.log(new TextDecoder().decode(restored)); // "hello gzip"
 * ```
 */
export function compressBytes(input: Uint8Array | string): Uint8Array<ArrayBuffer> {
  return compressFormatBytes("gzip", input);
}

/**
 * Synchronously decompresses gzip-encoded bytes.
 *
 * @param input Gzip-compressed byte buffer.
 * @returns Decompressed bytes in an owned `Uint8Array<ArrayBuffer>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { compressBytes, decompressBytes } from "ttunlov:compression/gzip";
 *
 * const compressed = compressBytes(new Uint8Array([1, 2, 3, 4]));
 * const restored = decompressBytes(compressed);
 * console.log(restored.byteLength); // 4
 * ```
 */
export function decompressBytes(input: Uint8Array): Uint8Array<ArrayBuffer> {
  return decompressFormatBytes("gzip", input);
}

/**
 * Creates a streaming gzip compressor `TransformStream`.
 *
 * @returns A transform stream that compresses incoming byte or UTF-8 string chunks to gzip bytes.
 * @supports native
 *
 * @example
 * ```ts
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 * import { createCompressStream, createDecompressStream } from "ttunlov:compression/gzip";
 *
 * const source = new Response("hello stream").body;
 * const roundTripped = source!
 *   .pipeThrough(createCompressStream())
 *   .pipeThrough(createDecompressStream());
 * console.log(new TextDecoder().decode(await readStreamBytes(roundTripped))); // "hello stream"
 * ```
 */
export function createCompressStream(): TransformStream<
  Uint8Array | ArrayBuffer | ArrayBufferView | string,
  Uint8Array<ArrayBuffer>
> {
  return createFormatCompressStream("gzip");
}

/**
 * Creates a streaming gzip decompressor `TransformStream`.
 *
 * @returns A transform stream that decompresses incoming gzip byte chunks.
 * @supports native
 *
 * @example
 * ```ts
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 * import { compressBytes, createDecompressStream } from "ttunlov:compression/gzip";
 *
 * const compressed = compressBytes("hello stream");
 * const stream = new Response(compressed).body!.pipeThrough(createDecompressStream());
 * console.log(new TextDecoder().decode(await readStreamBytes(stream))); // "hello stream"
 * ```
 */
export function createDecompressStream(): TransformStream<
  Uint8Array | ArrayBuffer | ArrayBufferView,
  Uint8Array<ArrayBuffer>
> {
  return createFormatDecompressStream("gzip");
}
