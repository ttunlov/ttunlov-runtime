/**
 * Streaming compression and decompression transforms (`CompressionStream`, `DecompressionStream`) for `"gzip"`, `"deflate"`, and `"deflate-raw"`.
 *
 * @module globalThis/compression
 * @category Globals
 */

/**
 * Supported compression formats for `CompressionStream` and
 * `DecompressionStream`: `"gzip"`, `"deflate"` (zlib-wrapped), and
 * `"deflate-raw"`.
 */
type CompressionFormat = "deflate" | "deflate-raw" | "gzip";

/**
 * `TransformStream` that compresses `BufferSource` chunks into `Uint8Array`
 * chunks.
 *
 * @example
 * ```ts
 * const input = new Blob(["Compressible text ".repeat(20)]);
 * const compressedStream = input.stream().pipeThrough(new CompressionStream("gzip"));
 * const compressedBlob = await new Response(compressedStream).blob();
 *
 * console.log(`Original: ${input.size} bytes, Compressed: ${compressedBlob.size} bytes`);
 * ```
 */
declare class CompressionStream implements GenericTransformStream {
  /** Readable side yielding compressed `Uint8Array` chunks. */
  readonly readable: ReadableStream<Uint8Array>;
  /** Writable side accepting uncompressed `BufferSource` chunks. */
  readonly writable: WritableStream<ArrayBuffer | ArrayBufferView>;

  /**
   * Creates a compression transform for `"gzip"`, `"deflate"`, or
   * `"deflate-raw"`.
   *
   * @param format Target compression format.
   * @throws `TypeError` When `format` is not a supported `CompressionFormat`.
   */
  constructor(format: CompressionFormat);
}

/**
 * `TransformStream` that decompresses `BufferSource` chunks into `Uint8Array`
 * chunks.
 *
 * @example
 * ```ts
 * const source = new TextEncoder().encode("Hello compression streams!");
 * const compressed = new Blob([source]).stream().pipeThrough(new CompressionStream("deflate"));
 * const decompressed = compressed.pipeThrough(new DecompressionStream("deflate"));
 *
 * const text = await new Response(decompressed).text();
 * console.log(text); // "Hello compression streams!"
 * ```
 */
declare class DecompressionStream implements GenericTransformStream {
  /** Readable side yielding decompressed `Uint8Array` chunks. */
  readonly readable: ReadableStream<Uint8Array>;
  /**
   * Writable side accepting compressed `BufferSource` chunks.
   *
   * @throws `TypeError` When the input contains corrupt or truncated compressed data (errors the stream).
   */
  readonly writable: WritableStream<ArrayBuffer | ArrayBufferView>;

  /**
   * Creates a decompression transform for `"gzip"`, `"deflate"`, or
   * `"deflate-raw"`.
   *
   * @param format Compression format of the input stream.
   * @throws `TypeError` When `format` is not a supported `CompressionFormat`.
   */
  constructor(format: CompressionFormat);
}
