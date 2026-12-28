import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  compressBytes as compressDeflateBytes,
  createCompressStream as createDeflateCompressStream,
  createDecompressStream as createDeflateDecompressStream,
  decompressBytes as decompressDeflateBytes,
} from "ttunlov:compression/deflate";
import {
  compressBytes as compressDeflateRawBytes,
  createCompressStream as createDeflateRawCompressStream,
  createDecompressStream as createDeflateRawDecompressStream,
  decompressBytes as decompressDeflateRawBytes,
} from "ttunlov:compression/deflate-raw";
import {
  compressBytes as compressGzipBytes,
  createCompressStream as createGzipCompressStream,
  createDecompressStream as createGzipDecompressStream,
  decompressBytes as decompressGzipBytes,
} from "ttunlov:compression/gzip";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

interface CompressionModuleCase {
  readonly format: CompressionFormat;
  readonly compressBytes: (input: Uint8Array | string) => Uint8Array<ArrayBuffer>;
  readonly decompressBytes: (input: Uint8Array) => Uint8Array<ArrayBuffer>;
  readonly createCompressStream: () => TransformStream<
    Uint8Array | ArrayBuffer | ArrayBufferView | string,
    Uint8Array<ArrayBuffer>
  >;
  readonly createDecompressStream: () => TransformStream<
    Uint8Array | ArrayBuffer | ArrayBufferView,
    Uint8Array<ArrayBuffer>
  >;
}

const COMPRESSION_CASES: readonly CompressionModuleCase[] = [
  {
    format: "gzip",
    compressBytes: compressGzipBytes,
    decompressBytes: decompressGzipBytes,
    createCompressStream: createGzipCompressStream,
    createDecompressStream: createGzipDecompressStream,
  },
  {
    format: "deflate",
    compressBytes: compressDeflateBytes,
    decompressBytes: decompressDeflateBytes,
    createCompressStream: createDeflateCompressStream,
    createDecompressStream: createDeflateDecompressStream,
  },
  {
    format: "deflate-raw",
    compressBytes: compressDeflateRawBytes,
    decompressBytes: decompressDeflateRawBytes,
    createCompressStream: createDeflateRawCompressStream,
    createDecompressStream: createDeflateRawDecompressStream,
  },
];

function createBinarySample(length: number): Uint8Array<ArrayBuffer> {
  const sample = new Uint8Array(new ArrayBuffer(length));
  for (let byteIndex = 0; byteIndex < length; byteIndex += 1) {
    sample[byteIndex] = (byteIndex * 37 + 13) & 0xff;
  }
  return sample;
}

function createChunkedStream<ChunkType>(chunks: readonly ChunkType[]): ReadableStream<ChunkType> {
  return new ReadableStream<ChunkType>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

describe("ttunlov:compression/*", () => {
  for (const codec of COMPRESSION_CASES) {
    test(`${codec.format} round-trips empty, text, and binary inputs synchronously`, () => {
      const emptyCompressed = codec.compressBytes(new Uint8Array(0));
      expect(codec.decompressBytes(emptyCompressed).byteLength).toBe(0);

      const emptyTextCompressed = codec.compressBytes("");
      expect(new TextDecoder().decode(codec.decompressBytes(emptyTextCompressed))).toBe("");

      const sampleText = "ttunlov compression payload ".repeat(64);
      const compressedText = codec.compressBytes(sampleText);
      expect(compressedText.byteLength).toBeLessThan(sampleText.length);
      expect(new TextDecoder().decode(codec.decompressBytes(compressedText))).toBe(sampleText);

      const binarySample = createBinarySample(4096);
      const compressedBinary = codec.compressBytes(binarySample);
      expect(Array.from(codec.decompressBytes(compressedBinary))).toEqual(Array.from(binarySample));
    });

    test(`${codec.format} round-trips chunked text and binary streams`, async () => {
      const textChunks = ["alpha ", "", "beta ", "gamma ".repeat(32)];
      const compressedTextStream = createChunkedStream(textChunks).pipeThrough(
        codec.createCompressStream(),
      );
      const restoredTextBytes = await readStreamBytes(
        compressedTextStream.pipeThrough(codec.createDecompressStream()),
      );
      expect(new TextDecoder().decode(restoredTextBytes)).toBe(textChunks.join(""));

      const binarySample = createBinarySample(2048);
      const binaryChunks = [
        binarySample.subarray(0, 300),
        new Uint8Array(0),
        binarySample.subarray(300, 1200).slice().buffer,
        new Uint8Array(binarySample.subarray(1200)),
      ];
      const restoredBinaryBytes = await readStreamBytes(
        createChunkedStream(binaryChunks)
          .pipeThrough(codec.createCompressStream())
          .pipeThrough(codec.createDecompressStream()),
      );
      expect(Array.from(restoredBinaryBytes)).toEqual(Array.from(binarySample));
    });

    test(`${codec.format} is compatible with global CompressionStream and DecompressionStream`, async () => {
      const payload = "cross-compatible compression check ".repeat(48);
      const payloadBytes = new TextEncoder().encode(payload);

      const moduleCompressed = codec.compressBytes(payload);
      const globalDecompressed = await readStreamBytes(
        createChunkedStream([moduleCompressed]).pipeThrough(new DecompressionStream(codec.format)),
      );
      expect(new TextDecoder().decode(globalDecompressed)).toBe(payload);

      const globalCompressed = await readStreamBytes(
        createChunkedStream([payloadBytes]).pipeThrough(new CompressionStream(codec.format)),
      );
      const moduleDecompressed = codec.decompressBytes(globalCompressed);
      expect(new TextDecoder().decode(moduleDecompressed)).toBe(payload);

      const streamDecompressed = await readStreamBytes(
        createChunkedStream([globalCompressed]).pipeThrough(codec.createDecompressStream()),
      );
      expect(new TextDecoder().decode(streamDecompressed)).toBe(payload);
    });
  }
});
