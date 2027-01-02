import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  encodeText,
} from "ttunlov:encoding/utf8";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/utf8", () => {
  test("encodes and decodes ASCII, multi-byte Unicode, and empty inputs", () => {
    expect(Array.from(encodeText(""))).toEqual([]);
    expect(decodeBytes(new Uint8Array(0))).toBe("");

    const sample = "prefix:héllo 🚀:suffix";
    const encoded = encodeText(sample);
    expect(decodeBytes(encoded)).toBe(sample);
    expect(decodeBytes(encoded.subarray(7, 13))).toBe("héllo");
  });

  test("enforces fatal validation by default and supports lenient and ignoreBOM modes", () => {
    const invalidBytes = new Uint8Array([0xff, 0xfe]);
    expect(() => decodeBytes(invalidBytes)).toThrow(TypeError);
    expect(decodeBytes(invalidBytes, { fatal: false })).toBe("\uFFFD\uFFFD");

    const withBOM = new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]);
    expect(decodeBytes(withBOM)).toBe("hi");
    expect(decodeBytes(withBOM, { ignoreBOM: true })).toBe("\uFEFFhi");
  });

  test("streams UTF-8 encode and multi-byte chunk-boundary decode", async () => {
    const encoded = await readStreamBytes(
      createChunkStream<string>(["héllo ", "🚀"]).pipeThrough(createEncodeStream()),
    );
    expect(Array.from(encoded)).toEqual(Array.from(encodeText("héllo 🚀")));

    // Split the 4-byte UTF-8 sequence for 🚀 (F0 9F 9A 80) across chunk boundaries.
    const rocketBytes = encodeText("🚀");
    const decoded = await collectStreamStrings(
      createChunkStream<Uint8Array>([
        rocketBytes.subarray(0, 2),
        rocketBytes.subarray(2),
      ]).pipeThrough(createDecodeStream()),
    );
    expect(decoded).toBe("🚀");
  });
});
