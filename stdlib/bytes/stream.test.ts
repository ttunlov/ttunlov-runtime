/**
 * Unit tests for `ttunlov:bytes/stream`.
 */
import { createStreamByteCursor } from "ttunlov:bytes/stream";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function createChunkStream(chunks: readonly Readonly<Uint8Array>[]): ReadableStream<Uint8Array> {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller: ReadableStreamDefaultController<Uint8Array>): void {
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

describe("ttunlov:bytes/stream", () => {
  test("reads exact byte counts across empty and fragmented chunks", async () => {
    const stream = createChunkStream([
      new Uint8Array(0),
      new Uint8Array([1, 2]),
      new Uint8Array(0),
      new Uint8Array([3, 4, 5]),
      new Uint8Array([6]),
    ]);
    const cursor = createStreamByteCursor(stream);

    expect(cursor.offset).toBe(0);
    expect(await cursor.readExact(0)).toEqual(new Uint8Array(0));
    expect(cursor.offset).toBe(0);

    expect(await cursor.readExact(4)).toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(cursor.offset).toBe(4);

    expect(await cursor.readExact(2)).toEqual(new Uint8Array([5, 6]));
    expect(cursor.offset).toBe(6);

    expect(await cursor.readExact(1, true)).toBeNull();
    cursor.release();
    expect(stream.locked).toBe(false);
  });

  test("readExact throws RangeError on premature EOF even when allowImmediateEOF is true", async () => {
    const stream = createChunkStream([new Uint8Array([1, 2])]);
    const cursor = createStreamByteCursor(stream);

    await assertRejects(() => cursor.readExact(4, true), RangeError);
    cursor.release();
  });

  test("readChunkUpTo returns bounded chunks and handles non-positive limits", async () => {
    const stream = createChunkStream([new Uint8Array([10, 20, 30, 40]), new Uint8Array([50])]);
    const cursor = createStreamByteCursor(stream);

    expect(await cursor.readChunkUpTo(0)).toEqual(new Uint8Array(0));
    expect(await cursor.readChunkUpTo(-5)).toEqual(new Uint8Array(0));
    expect(cursor.offset).toBe(0);

    expect(await cursor.readChunkUpTo(2)).toEqual(new Uint8Array([10, 20]));
    expect(cursor.offset).toBe(2);

    expect(await cursor.readChunkUpTo(10)).toEqual(new Uint8Array([30, 40]));
    expect(cursor.offset).toBe(4);

    expect(await cursor.readChunkUpTo(10)).toEqual(new Uint8Array([50]));
    expect(cursor.offset).toBe(5);

    await assertRejects(() => cursor.readChunkUpTo(1), RangeError);
    cursor.release();
  });

  test("skip discards bytes across chunk boundaries and throws RangeError on EOF", async () => {
    const stream = createChunkStream([new Uint8Array([1, 2]), new Uint8Array([3, 4, 5])]);
    const cursor = createStreamByteCursor(stream);

    await cursor.skip(0);
    expect(cursor.offset).toBe(0);

    await cursor.skip(3);
    expect(cursor.offset).toBe(3);

    expect(await cursor.readExact(1)).toEqual(new Uint8Array([4]));
    expect(cursor.offset).toBe(4);

    await assertRejects(() => cursor.skip(5), RangeError);
    cursor.release();
    expect(stream.locked).toBe(false);
  });
});
