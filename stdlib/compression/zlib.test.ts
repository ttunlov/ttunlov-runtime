/**
 * Tests for `ttunlov:compression/zlib`.
 */
import {
  compressBytes,
  createCompressStream,
  createDecompressStream,
  decompressBytes,
} from "ttunlov:compression/zlib";
import { runCompressionContractTests } from "ttunlov:test/_internal/contracts";
import { describe } from "ttunlov:test/runner";

describe("ttunlov:compression/zlib", () => {
  runCompressionContractTests({
    formatName: "zlib",
    webFormat: "deflate",
    compressBytes,
    decompressBytes,
    createCompressStream,
    createDecompressStream,
  });
});
