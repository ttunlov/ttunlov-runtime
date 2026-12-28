import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base16";
import { collectStreamStrings } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// RFC 4648 Section 10 Base16 test vectors.
const RFC4648_BASE16_VECTORS: readonly (readonly [string, string])[] = [
  ["", ""],
  ["f", "66"],
  ["fo", "666F"],
  ["foo", "666F6F"],
  ["foob", "666F6F62"],
  ["fooba", "666F6F6261"],
  ["foobar", "666F6F626172"],
];

describe("ttunlov:encoding/base16", () => {
  test("matches RFC 4648 Section 10 Base16 test vectors", () => {
    for (const [plainText, expectedEncoded] of RFC4648_BASE16_VECTORS) {
      expect(encodeText(plainText)).toBe(expectedEncoded);
      expect(decodeText(expectedEncoded)).toBe(plainText);
      expect(decodeText(expectedEncoded.toLowerCase())).toBe(plainText);
    }
  });

  test("round-trips binary payloads and rejects invalid Base16 inputs", () => {
    const sample = new Uint8Array([0x00, 0x0f, 0xde, 0xad, 0xbe, 0xef, 0xff]);
    expect(encodeBytes(sample)).toBe("000FDEADBEEFFF");
    expect(Array.from(decodeBytes("000FDEADBEEFFF"))).toEqual(Array.from(sample));

    expect(() => decodeBytes("6")).toThrow(SyntaxError);
    expect(() => decodeBytes("66GG")).toThrow(SyntaxError);
    expect(() => decodeBytes("66 6F")).toThrow(SyntaxError);
  });

  test("streams encode and decode across odd chunk boundaries", async () => {
    const inputStream = new ReadableStream<Uint8Array | string>({
      start(controller) {
        controller.enqueue("foo");
        controller.enqueue(new Uint8Array([0x62, 0x61, 0x72]));
        controller.close();
      },
    });

    const encoded = await collectStreamStrings(inputStream.pipeThrough(createEncodeStream()));
    expect(encoded).toBe("666F6F626172");

    const decodeInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("666");
        controller.enqueue("F6f");
        controller.enqueue("626172");
        controller.close();
      },
    });

    const decoded = await readStreamBytes(decodeInput.pipeThrough(createDecodeStream()));
    expect(new TextDecoder().decode(decoded)).toBe("foobar");
  });
});
