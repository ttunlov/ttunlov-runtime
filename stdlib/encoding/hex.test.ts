import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/hex";
import { collectStreamStrings } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/hex", () => {
  test("encodeBytes and decodeBytes round-trip lowercase/uppercase hex and reject invalid inputs", () => {
    expect(encodeBytes(new Uint8Array(0))).toBe("");
    expect(Array.from(decodeBytes(""))).toEqual([]);

    const sample = new Uint8Array([0x00, 0x0a, 0xde, 0xad, 0xbe, 0xef]);
    expect(encodeBytes(sample)).toBe("000adeadbeef");
    expect(Array.from(decodeBytes("000ADEADBEEF"))).toEqual(Array.from(sample));

    expect(() => decodeBytes("abc")).toThrow(SyntaxError);
    expect(() => decodeBytes("zz")).toThrow(SyntaxError);
    expect(() => decodeBytes("1g")).toThrow(SyntaxError);
  });

  test("encodeText and decodeText round-trip ASCII and multi-byte UTF-8 text", () => {
    expect(encodeText("hi")).toBe("6869");
    expect(decodeText("6869")).toBe("hi");

    const unicode = "café 🚀";
    const encoded = encodeText(unicode);
    expect(decodeText(encoded)).toBe(unicode);
  });

  test("createEncodeStream and createDecodeStream handle split nibbles and reject trailing odd nibbles", async () => {
    const inputStream = new ReadableStream<Uint8Array | string>({
      start(controller) {
        controller.enqueue(new Uint8Array([0x00, 0xfe]));
        controller.enqueue("ok");
        controller.close();
      },
    });

    const encoded = await collectStreamStrings(inputStream.pipeThrough(createEncodeStream()));
    expect(encoded).toBe("00fe6f6b");

    const decodeInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("0");
        controller.enqueue("0F");
        controller.enqueue("e6f6");
        controller.enqueue("B");
        controller.close();
      },
    });

    const decoded = await readStreamBytes(decodeInput.pipeThrough(createDecodeStream()));
    expect(Array.from(decoded)).toEqual([0x00, 0xfe, 0x6f, 0x6b]);

    const oddInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("abc");
        controller.close();
      },
    });
    let threwSyntaxError = false;
    try {
      await readStreamBytes(oddInput.pipeThrough(createDecodeStream()));
    } catch (error) {
      threwSyntaxError = error instanceof SyntaxError;
    }
    expect(threwSyntaxError).toBe(true);
  });
});
