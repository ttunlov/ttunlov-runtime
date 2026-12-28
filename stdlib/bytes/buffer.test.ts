/**
 * Unit tests for `ttunlov:bytes/buffer`.
 */
import {
  concatBytes,
  readStreamBytes,
  readStreamText,
  writeStreamBytes,
  writeStreamText,
} from "ttunlov:bytes/buffer";
import { assertRejects, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function createChunkStream(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller): void {
      const chunk = chunks[index];
      if (chunk === undefined) {
        controller.close();
        return;
      }
      index += 1;
      controller.enqueue(chunk);
    },
  });
}

describe("ttunlov:bytes/buffer", () => {
  describe("concatBytes", () => {
    test("returns empty owned buffer for empty input and empty chunks", () => {
      expect(concatBytes([])).toEqual(new Uint8Array(0));
      expect(concatBytes([new Uint8Array(0), new Uint8Array(0)])).toEqual(new Uint8Array(0));
    });

    test("concatenates multiple slices into a new independent buffer", () => {
      const first = new Uint8Array([1, 2, 3]);
      const second = new Uint8Array([4, 5]);
      const third = new Uint8Array([6]);
      const merged = concatBytes([first, new Uint8Array(0), second, third]);
      expect(merged).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));

      first[0] = 99;
      expect(merged[0]).toBe(1);
    });
  });

  describe("readStreamBytes and readStreamText", () => {
    test("returns empty results for null streams", async () => {
      expect(await readStreamBytes(null)).toEqual(new Uint8Array(0));
      expect(await readStreamText(null)).toBe("");
    });

    test("drains multi-chunk streams and decodes UTF-8 including multibyte characters", async () => {
      const encoder = new TextEncoder();
      const fullBytes = encoder.encode("hello 🌍 café");
      const splitIndex = 8;
      const bytesResult = await readStreamBytes(
        createChunkStream([
          fullBytes.subarray(0, splitIndex),
          new Uint8Array(0),
          fullBytes.subarray(splitIndex),
        ]),
      );
      expect(bytesResult).toEqual(fullBytes);

      const textResult = await readStreamText(
        createChunkStream([fullBytes.subarray(0, splitIndex), fullBytes.subarray(splitIndex)]),
      );
      expect(textResult).toBe("hello 🌍 café");
    });

    test("releases reader lock when stream errors", async () => {
      const failingStream = new ReadableStream<Uint8Array>({
        start(controller): void {
          controller.error(new Error("boom"));
        },
      });

      await assertRejects(() => readStreamBytes(failingStream), "boom");
      expect(failingStream.locked).toBe(false);
    });
  });

  describe("writeStreamBytes and writeStreamText", () => {
    test("writes bytes and UTF-8 text and releases writer lock", async () => {
      const writtenChunks: Uint8Array[] = [];
      const stream = new WritableStream<Uint8Array>({
        write(chunk): void {
          writtenChunks.push(chunk);
        },
      });

      await writeStreamBytes(stream, new Uint8Array([10, 20]));
      expect(stream.locked).toBe(false);

      await writeStreamText(stream, "hi ✓");
      expect(stream.locked).toBe(false);

      const combined = concatBytes(writtenChunks);
      expect(combined.subarray(0, 2)).toEqual(new Uint8Array([10, 20]));
      expect(new TextDecoder().decode(combined.subarray(2))).toBe("hi ✓");
    });

    test("releases writer lock when sink write rejects", async () => {
      const failingStream = new WritableStream<Uint8Array>({
        write(): Promise<void> {
          return Promise.reject(new Error("write failed"));
        },
      });

      await assertRejects(
        () => writeStreamBytes(failingStream, new Uint8Array([1])),
        "write failed",
      );
      expect(failingStream.locked).toBe(false);
    });
  });
});
