import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  encodeText,
} from "ttunlov:encoding/latin1";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/latin1", () => {
  test("maps bytes 0x00..0xFF 1:1 with UTF-16 code units and rejects > 0xFF", () => {
    expect(decodeBytes(new Uint8Array(0))).toBe("");
    expect(Array.from(encodeText(""))).toEqual([]);

    const rawBytes = new Uint8Array([0x00, 0x41, 0x7f, 0x80, 0xff]);
    const binary = decodeBytes(rawBytes);
    expect(binary.length).toBe(5);
    expect(binary.codePointAt(0)).toBe(0x00);
    expect(binary.codePointAt(1)).toBe(0x41);
    expect(binary.codePointAt(2)).toBe(0x7f);
    expect(binary.codePointAt(3)).toBe(0x80);
    expect(binary.codePointAt(4)).toBe(0xff);
    expect(Array.from(encodeText(binary))).toEqual(Array.from(rawBytes));

    const subView = rawBytes.subarray(1, 4);
    const subBinary = decodeBytes(subView);
    expect(subBinary.length).toBe(3);
    expect(subBinary.codePointAt(0)).toBe(0x41);
    expect(subBinary.codePointAt(2)).toBe(0x80);

    expect(() => encodeText("hello 🚀")).toThrow(RangeError);
    expect(() => encodeText("\u0100")).toThrow(RangeError);
  });

  test("streams Latin-1 encode and decode across chunks", async () => {
    const encoded = await readStreamBytes(
      createChunkStream<string>(["AB", "\u0080\u00FF"]).pipeThrough(createEncodeStream()),
    );
    expect(Array.from(encoded)).toEqual([0x41, 0x42, 0x80, 0xff]);

    const decoded = await collectStreamStrings(
      createChunkStream<Uint8Array>([
        new Uint8Array([0x41, 0x42]),
        new Uint8Array([0x80, 0xff]),
      ]).pipeThrough(createDecodeStream()),
    );
    expect(decoded).toBe("AB\u0080\u00FF");
  });
});
