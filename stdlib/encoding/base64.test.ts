import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base64";
import { collectStreamStrings } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// RFC 4648 Section 10 Base64 test vectors.
const RFC4648_BASE64_VECTORS: readonly (readonly [string, string])[] = [
  ["", ""],
  ["f", "Zg=="],
  ["fo", "Zm8="],
  ["foo", "Zm9v"],
  ["foob", "Zm9vYg=="],
  ["fooba", "Zm9vYmE="],
  ["foobar", "Zm9vYmFy"],
];

describe("ttunlov:encoding/base64", () => {
  test("matches RFC 4648 Section 9 and Section 10 Base64 test vectors", () => {
    for (const [plainText, expectedEncoded] of RFC4648_BASE64_VECTORS) {
      expect(encodeText(plainText)).toBe(expectedEncoded);
      expect(decodeText(expectedEncoded)).toBe(plainText);
    }

    // RFC 4648 Section 9 binary examples.
    expect(encodeBytes(new Uint8Array([0x14, 0xfb, 0x9c, 0x03, 0xd9, 0x7e]))).toBe("FPucA9l+");
    expect(encodeBytes(new Uint8Array([0x14, 0xfb, 0x9c, 0x03, 0xd9]))).toBe("FPucA9k=");
    expect(encodeBytes(new Uint8Array([0x14, 0xfb, 0x9c, 0x03]))).toBe("FPucAw==");
  });

  test("encodeBytes and decodeBytes round-trip empty, binary, and padded payloads", () => {
    expect(encodeBytes(new Uint8Array(0))).toBe("");
    expect(Array.from(decodeBytes(""))).toEqual([]);

    const sample = new Uint8Array([0x00, 0x01, 0x02, 0xfb, 0xff]);
    const encoded = encodeBytes(sample);
    expect(encoded).toBe("AAEC+/8=");
    expect(Array.from(decodeBytes(encoded))).toEqual(Array.from(sample));
  });

  test("encodeText and decodeText round-trip ASCII and multi-byte UTF-8 text", () => {
    expect(encodeText("hello")).toBe("aGVsbG8=");
    expect(decodeText("aGVsbG8=")).toBe("hello");

    const unicode = "héllo 🌍 ttunlov";
    const encoded = encodeText(unicode);
    expect(decodeText(encoded)).toBe(unicode);
  });

  test("createEncodeStream and createDecodeStream buffer arbitrary chunk boundaries cleanly", async () => {
    const inputStream = new ReadableStream<Uint8Array | string>({
      start(controller) {
        controller.enqueue(new Uint8Array([104])); // "h"
        controller.enqueue("el");
        controller.enqueue(new Uint8Array([108, 111])); // "lo"
        controller.enqueue(" world!");
        controller.close();
      },
    });

    const encoded = await collectStreamStrings(inputStream.pipeThrough(createEncodeStream()));
    expect(encoded).toBe(encodeText("hello world!"));

    const decodeInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue(encoded.slice(0, 2));
        controller.enqueue(" \n ");
        controller.enqueue(encoded.slice(2, 5));
        controller.enqueue(encoded.slice(5));
        controller.close();
      },
    });

    const decoded = await readStreamBytes(decodeInput.pipeThrough(createDecodeStream()));
    expect(new TextDecoder().decode(decoded)).toBe("hello world!");
  });
});
