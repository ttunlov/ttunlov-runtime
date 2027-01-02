/**
 * Tests for `ttunlov:compression/zstd`.
 */
import {
  compressBytes,
  createCompressStream,
  createDecompressStream,
  decompressBytes,
} from "ttunlov:compression/zstd";
import { runCompressionContractTests } from "ttunlov:test/_internal/contracts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:compression/zstd", () => {
  runCompressionContractTests({
    formatName: "zstd",
    compressBytes,
    decompressBytes,
    createCompressStream,
    createDecompressStream,
  });

  test("rejects out-of-range compression levels", () => {
    expect(() => compressBytes("abc", { level: 0 })).toThrow(RangeError);
    expect(() => compressBytes("abc", { level: 23 })).toThrow(RangeError);
    expect(() => createCompressStream({ level: 1.5 })).toThrow(RangeError);
  });
});
