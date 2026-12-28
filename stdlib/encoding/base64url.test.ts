import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base64url";
import { collectStreamStrings } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/base64url", () => {
  test("encodeBytes and decodeBytes use URL-safe alphabet without padding and reject + or /", () => {
    expect(encodeBytes(new Uint8Array(0))).toBe("");
    expect(Array.from(decodeBytes(""))).toEqual([]);

    const sample = new Uint8Array([0x00, 0x01, 0x02, 0xfb, 0xff]);
    const encoded = encodeBytes(sample);
    expect(encoded).toBe("AAEC-_8");
    expect(Array.from(decodeBytes(encoded))).toEqual(Array.from(sample));
    expect(Array.from(decodeBytes("AAEC-_8="))).toEqual(Array.from(sample));

    expect(() => decodeBytes("AAEC+/8=")).toThrow(SyntaxError);
  });

  test("encodeText and decodeText round-trip ASCII and multi-byte UTF-8 text", () => {
    expect(encodeText("hello")).toBe("aGVsbG8");
    expect(decodeText("aGVsbG8")).toBe("hello");

    const unicode = "héllo 🌍 url-safe";
    const encoded = encodeText(unicode);
    expect(encoded.includes("=")).toBe(false);
    expect(decodeText(encoded)).toBe(unicode);
  });

  test("createEncodeStream and createDecodeStream buffer arbitrary chunk boundaries cleanly", async () => {
    const inputStream = new ReadableStream<Uint8Array | string>({
      start(controller) {
        controller.enqueue(new Uint8Array([0x00, 0x01]));
        controller.enqueue(new Uint8Array([0x02, 0xfb, 0xff]));
        controller.close();
      },
    });

    const encoded = await collectStreamStrings(inputStream.pipeThrough(createEncodeStream()));
    expect(encoded).toBe("AAEC-_8");

    const decodeInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("AA");
        controller.enqueue("EC-");
        controller.enqueue("_8");
        controller.close();
      },
    });

    const decoded = await readStreamBytes(decodeInput.pipeThrough(createDecodeStream()));
    expect(Array.from(decoded)).toEqual([0x00, 0x01, 0x02, 0xfb, 0xff]);
  });
});
