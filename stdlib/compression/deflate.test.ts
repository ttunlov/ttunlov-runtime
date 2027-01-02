/**
 * Tests for `ttunlov:compression/deflate`.
 */
import {
  compressBytes,
  createCompressStream,
  createDecompressStream,
  decompressBytes,
} from "ttunlov:compression/deflate";
import { runCompressionContractTests } from "ttunlov:test/_internal/contracts";
import { describe } from "ttunlov:test/runner";

describe("ttunlov:compression/deflate", () => {
  runCompressionContractTests({
    formatName: "deflate",
    webFormat: "deflate-raw",
    compressBytes,
    decompressBytes,
    createCompressStream,
    createDecompressStream,
  });
});
