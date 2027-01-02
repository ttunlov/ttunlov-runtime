/**
 * Compression Streams (`CompressionStream` and `DecompressionStream`)
 * veneer delegating to `ttunlov:compression/_internal`.
 *
 * @module ttunlov:web/compression
 * @internal
 */

import {
  createFormatCompressStream,
  createFormatDecompressStream,
} from "ttunlov:compression/_internal/codec";

/** Native host bridge contract for compression and decompression RPC calls. */
export interface WebCompressionNativeBridge {
  compression_binary_call(
    op: string,
    payloadJSON: string,
    inputBytes?: ArrayBuffer | ArrayBufferView,
  ): ArrayBuffer;
  compression_call(op: string, payloadJSON: string): string;
}

interface CompressionStreamsGlobalTarget {
  CompressionStream: unknown;
  DecompressionStream: unknown;
}

function createCodecStreamClass(mode: "compress" | "decompress", className: string): unknown {
  const codecStreamClass = class {
    readonly readable: ReadableStream<Uint8Array>;
    readonly writable: WritableStream<ArrayBuffer | ArrayBufferView>;

    constructor(format: CompressionFormat) {
      const codecTransform =
        mode === "compress"
          ? createFormatCompressStream(format)
          : createFormatDecompressStream(format);
      this.readable = codecTransform.readable;
      this.writable = codecTransform.writable;
    }
  };
  Object.defineProperty(codecStreamClass, "name", { value: className });
  return codecStreamClass;
}

/**
 * Installs `CompressionStream` and `DecompressionStream` onto `globalThis`.
 *
 * @param _native Unused legacy parameter. Streams lazily bind `$ttunlov_compression_bridge`.
 */
export function installCompressionStreams(_native: Readonly<WebCompressionNativeBridge>): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs compression stream globals onto globalThis
  const globalTarget = globalThis as unknown as CompressionStreamsGlobalTarget;
  globalTarget.CompressionStream = createCodecStreamClass("compress", "CompressionStream");
  globalTarget.DecompressionStream = createCodecStreamClass("decompress", "DecompressionStream");
}
