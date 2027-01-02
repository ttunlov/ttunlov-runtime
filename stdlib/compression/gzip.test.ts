/**
 * Tests for `ttunlov:compression/gzip`.
 */
import {
  compressBytes,
  createCompressStream,
  createDecompressStream,
  decompressBytes,
} from "ttunlov:compression/gzip";
import { runCompressionContractTests } from "ttunlov:test/_internal/contracts";
import { describe } from "ttunlov:test/runner";

describe("ttunlov:compression/gzip", () => {
  runCompressionContractTests({
    formatName: "gzip",
    webFormat: "gzip",
    compressBytes,
    decompressBytes,
    createCompressStream,
    createDecompressStream,
  });
});
