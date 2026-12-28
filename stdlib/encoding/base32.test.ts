import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base32";
import { collectStreamStrings } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// RFC 4648 Section 10 Base32 test vectors.
const RFC4648_BASE32_VECTORS: readonly (readonly [string, string])[] = [
  ["", ""],
  ["f", "MY======"],
  ["fo", "MZXQ===="],
  ["foo", "MZXW6==="],
  ["foob", "MZXW6YQ="],
  ["fooba", "MZXW6YTB"],
  ["foobar", "MZXW6YTBOI======"],
];

describe("ttunlov:encoding/base32", () => {
  test("matches RFC 4648 Section 10 Base32 test vectors", () => {
    for (const [plainText, expectedEncoded] of RFC4648_BASE32_VECTORS) {
      expect(encodeText(plainText)).toBe(expectedEncoded);
      expect(decodeText(expectedEncoded)).toBe(plainText);
      expect(decodeText(expectedEncoded.toLowerCase())).toBe(plainText);
      expect(decodeText(expectedEncoded.replace(/=+$/u, ""))).toBe(plainText);
    }
  });

  test("round-trips arbitrary binary bytes and rejects non-canonical or invalid inputs", () => {
    const sample = new Uint8Array([0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff]);
    const encoded = encodeBytes(sample);
    expect(Array.from(decodeBytes(encoded))).toEqual(Array.from(sample));

    // Non-alphabet characters (RFC 4648 Section 3.3).
    expect(() => decodeBytes("MZXW6018")).toThrow(SyntaxError);
    expect(() => decodeBytes("MZXW 6===")).toThrow(SyntaxError);
    // Invalid lengths and padding (RFC 4648 Section 6).
    expect(() => decodeBytes("M")).toThrow(SyntaxError);
    expect(() => decodeBytes("MZX")).toThrow(SyntaxError);
    expect(() => decodeBytes("MZXW6Y")).toThrow(SyntaxError);
    expect(() => decodeBytes("MY==")).toThrow(SyntaxError);
    expect(() => decodeBytes("M=======")).toThrow(SyntaxError);
    expect(() => decodeBytes("MY=A====")).toThrow(SyntaxError);
    // Non-zero trailing pad bits (RFC 4648 Section 3.5: "MZ======" has pad bit 1).
    expect(() => decodeBytes("MZ======")).toThrow(SyntaxError);
  });

  test("streams encode and decode across arbitrary chunk boundaries", async () => {
    const inputStream = new ReadableStream<Uint8Array | string>({
      start(controller) {
        controller.enqueue("f");
        controller.enqueue("oo");
        controller.enqueue(new Uint8Array([0x62, 0x61]));
        controller.enqueue("r");
        controller.close();
      },
    });

    const encoded = await collectStreamStrings(inputStream.pipeThrough(createEncodeStream()));
    expect(encoded).toBe("MZXW6YTBOI======");

    const decodeInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("MZX");
        controller.enqueue("W6YT");
        controller.enqueue("BOI======");
        controller.close();
      },
    });

    const decoded = await readStreamBytes(decodeInput.pipeThrough(createDecodeStream()));
    expect(new TextDecoder().decode(decoded)).toBe("foobar");
  });
});
