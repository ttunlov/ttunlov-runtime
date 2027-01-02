import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  compressBytes as compressDeflateBytes,
  createCompressStream as createDeflateCompressStream,
  createDecompressStream as createDeflateDecompressStream,
  decompressBytes as decompressDeflateBytes,
} from "ttunlov:compression/deflate";
import {
  compressBytes as compressGzipBytes,
  createCompressStream as createGzipCompressStream,
  createDecompressStream as createGzipDecompressStream,
  decompressBytes as decompressGzipBytes,
} from "ttunlov:compression/gzip";
import {
  compressBytes as compressZlibBytes,
  createCompressStream as createZlibCompressStream,
  createDecompressStream as createZlibDecompressStream,
  decompressBytes as decompressZlibBytes,
} from "ttunlov:compression/zlib";
import {
  compressBytes as compressZstdBytes,
  createCompressStream as createZstdCompressStream,
  createDecompressStream as createZstdDecompressStream,
  decompressBytes as decompressZstdBytes,
} from "ttunlov:compression/zstd";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

interface CompressionModuleCase {
  readonly moduleName: string;
  readonly webFormat?: CompressionFormat;
  readonly compressBytes: (input: Readonly<Uint8Array> | string) => Uint8Array<ArrayBuffer>;
  readonly decompressBytes: (input: Readonly<Uint8Array>) => Uint8Array<ArrayBuffer>;
  readonly createCompressStream: () => TransformStream<
    Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
    Uint8Array<ArrayBuffer>
  >;
  readonly createDecompressStream: () => TransformStream<
    Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView,
    Uint8Array<ArrayBuffer>
  >;
}

const COMPRESSION_CASES: readonly CompressionModuleCase[] = [
  {
    moduleName: "gzip",
    webFormat: "gzip",
    compressBytes: compressGzipBytes,
    decompressBytes: decompressGzipBytes,
    createCompressStream: createGzipCompressStream,
    createDecompressStream: createGzipDecompressStream,
  },
  {
    moduleName: "zlib",
    webFormat: "deflate",
    compressBytes: compressZlibBytes,
    decompressBytes: decompressZlibBytes,
    createCompressStream: createZlibCompressStream,
    createDecompressStream: createZlibDecompressStream,
  },
  {
    moduleName: "deflate",
    webFormat: "deflate-raw",
    compressBytes: compressDeflateBytes,
    decompressBytes: decompressDeflateBytes,
    createCompressStream: createDeflateCompressStream,
    createDecompressStream: createDeflateDecompressStream,
  },
  {
    moduleName: "zstd",
    compressBytes: compressZstdBytes,
    decompressBytes: decompressZstdBytes,
    createCompressStream: createZstdCompressStream,
    createDecompressStream: createZstdDecompressStream,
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
    start(controller: ReadableStreamDefaultController<ChunkType>) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });
}

describe("ttunlov:compression/*", () => {
  for (const codec of COMPRESSION_CASES) {
    test(`${codec.moduleName} round-trips empty, text, and binary inputs synchronously`, () => {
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

    test(`${codec.moduleName} round-trips chunked text and binary streams`, async () => {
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

    if (codec.webFormat !== undefined) {
      const webFormat = codec.webFormat;
      test(`${codec.moduleName} is compatible with global CompressionStream("${webFormat}") and DecompressionStream`, async () => {
        const payload = "cross-compatible compression check ".repeat(48);
        const payloadBytes = new TextEncoder().encode(payload);

        const moduleCompressed = codec.compressBytes(payload);
        const globalDecompressed = await readStreamBytes(
          createChunkedStream([moduleCompressed]).pipeThrough(new DecompressionStream(webFormat)),
        );
        expect(new TextDecoder().decode(globalDecompressed)).toBe(payload);

        const globalCompressed = await readStreamBytes(
          createChunkedStream([payloadBytes]).pipeThrough(new CompressionStream(webFormat)),
        );
        const moduleDecompressed = codec.decompressBytes(globalCompressed);
        expect(new TextDecoder().decode(moduleDecompressed)).toBe(payload);

        const streamDecompressed = await readStreamBytes(
          createChunkedStream([globalCompressed]).pipeThrough(codec.createDecompressStream()),
        );
        expect(new TextDecoder().decode(streamDecompressed)).toBe(payload);
      });
    }
  }

  test("zstd rejects out-of-range compression levels", () => {
    expect(() => compressZstdBytes("abc", { level: 0 })).toThrow(RangeError);
    expect(() => compressZstdBytes("abc", { level: 23 })).toThrow(RangeError);
    expect(() => createZstdCompressStream({ level: 1.5 })).toThrow(RangeError);
  });
});
