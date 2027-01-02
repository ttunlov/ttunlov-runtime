/**
 * `ttunlov:compression/zstd`: Synchronous one-shot and streaming Zstandard
 * compression and decompression.
 */

import {
  compressFormatBytes,
  createFormatCompressStream,
  createFormatDecompressStream,
  decompressFormatBytes,
} from "ttunlov:compression/_internal";

/**
 * Options for Zstandard compression.
 *
 * @example
 * ```ts
 * import type { ZstdCompressOptions } from "ttunlov:compression/zstd";
 * import { compressBytes } from "ttunlov:compression/zstd";
 *
 * const options: ZstdCompressOptions = { level: 3 };
 * const compressed = compressBytes("hello zstd", options);
 * console.log(compressed.byteLength);
 * ```
 */
export interface ZstdCompressOptions {
  /**
   * Zstandard compression level (`1` fastest through `22` smallest).
   *
   * @default `3`
   */
  readonly level?: number;
}

/**
 * Synchronously compresses bytes or a UTF-8 string into Zstandard format.
 *
 * @param input Raw bytes or UTF-8 text to compress.
 * @param options Optional Zstandard compression settings.
 * @returns Zstandard-compressed bytes in an owned `Uint8Array<ArrayBuffer>`.
 * @throws `RangeError` When `options.level` is not an integer between `1` and `22`.
 * @supports native
 *
 * @example
 * ```ts
 * import { compressBytes, decompressBytes } from "ttunlov:compression/zstd";
 *
 * const compressed = compressBytes("hello zstd");
 * const restored = decompressBytes(compressed);
 * console.log(new TextDecoder().decode(restored)); // "hello zstd"
 * ```
 */
export function compressBytes(
  input: Readonly<Uint8Array> | string,
  options?: ZstdCompressOptions,
): Uint8Array<ArrayBuffer> {
  return compressFormatBytes("zstd", input, options?.level);
}

/**
 * Synchronously decompresses Zstandard-encoded bytes.
 *
 * @param input Zstandard-compressed byte buffer.
 * @returns Decompressed bytes in an owned `Uint8Array<ArrayBuffer>`.
 * @supports native
 *
 * @example
 * ```ts
 * import { compressBytes, decompressBytes } from "ttunlov:compression/zstd";
 *
 * const compressed = compressBytes(new Uint8Array([1, 2, 3, 4]));
 * const restored = decompressBytes(compressed);
 * console.log(restored.byteLength); // 4
 * ```
 */
export function decompressBytes(input: Readonly<Uint8Array>): Uint8Array<ArrayBuffer> {
  return decompressFormatBytes("zstd", input);
}

/**
 * Creates a streaming Zstandard compressor `TransformStream`.
 *
 * @param options Optional Zstandard compression settings.
 * @returns A transform stream that compresses incoming byte or UTF-8 string chunks to Zstandard bytes.
 * @throws `RangeError` When `options.level` is not an integer between `1` and `22`.
 * @supports native
 *
 * @example
 * ```ts
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 * import { createCompressStream, createDecompressStream } from "ttunlov:compression/zstd";
 *
 * const source = new Response("hello stream").body;
 * const roundTripped = source!
 *   .pipeThrough(createCompressStream())
 *   .pipeThrough(createDecompressStream());
 * console.log(new TextDecoder().decode(await readStreamBytes(roundTripped))); // "hello stream"
 * ```
 */
export function createCompressStream(
  options?: ZstdCompressOptions,
): TransformStream<
  Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
  Uint8Array<ArrayBuffer>
> {
  return createFormatCompressStream("zstd", options?.level);
}

/**
 * Creates a streaming Zstandard decompressor `TransformStream`.
 *
 * @returns A transform stream that decompresses incoming Zstandard byte chunks.
 * @supports native
 *
 * @example
 * ```ts
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 * import { compressBytes, createDecompressStream } from "ttunlov:compression/zstd";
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
  return createFormatDecompressStream("zstd");
}
