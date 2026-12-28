import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/percent";
import { collectStreamStrings } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/percent", () => {
  test("encodeBytes and decodeBytes follow RFC 3986 unreserved characters and reject malformed escapes", () => {
    const unreserved = "AZaz09-._~";
    expect(encodeText(unreserved)).toBe(unreserved);
    expect(encodeText("hello world!+/=")).toBe("hello%20world%21%2B%2F%3D");
    expect(decodeText("hello%20world%21%2b%2f%3d")).toBe("hello world!+/=");

    const binary = new Uint8Array([0x00, 0x20, 0x41, 0xff]);
    expect(encodeBytes(binary)).toBe("%00%20A%FF");
    expect(Array.from(decodeBytes("%00%20A%ff"))).toEqual(Array.from(binary));

    expect(() => decodeBytes("abc%")).toThrow(URIError);
    expect(() => decodeBytes("abc%2")).toThrow(URIError);
    expect(() => decodeBytes("abc%ZZ")).toThrow(URIError);
  });

  test("encodeText and decodeText round-trip multi-byte UTF-8 strings", () => {
    const text = "café 🚀 /path?a=1&b=2";
    const encoded = encodeText(text);
    expect(encoded).toBe("caf%C3%A9%20%F0%9F%9A%80%20%2Fpath%3Fa%3D1%26b%3D2");
    expect(decodeText(encoded)).toBe(text);
  });

  test("createEncodeStream and createDecodeStream buffer split %XX escapes and reject truncated trailing escapes", async () => {
    const inputStream = new ReadableStream<Uint8Array | string>({
      start(controller) {
        controller.enqueue("hi ");
        controller.enqueue(new Uint8Array([0x21, 0xff]));
        controller.close();
      },
    });

    const encoded = await collectStreamStrings(inputStream.pipeThrough(createEncodeStream()));
    expect(encoded).toBe("hi%20%21%FF");

    const decodeInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("hi%");
        controller.enqueue("20%2");
        controller.enqueue("1%f");
        controller.enqueue("f");
        controller.close();
      },
    });

    const decoded = await readStreamBytes(decodeInput.pipeThrough(createDecodeStream()));
    expect(Array.from(decoded)).toEqual([0x68, 0x69, 0x20, 0x21, 0xff]);

    const truncatedInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("ok%2");
        controller.close();
      },
    });
    let threwURIError = false;
    try {
      await readStreamBytes(truncatedInput.pipeThrough(createDecodeStream()));
    } catch (error) {
      threwURIError = error instanceof URIError;
    }
    expect(threwURIError).toBe(true);
  });
});
