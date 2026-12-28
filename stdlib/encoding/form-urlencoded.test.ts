import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodePairs,
  decodeText,
  encodeBytes,
  encodePairs,
  encodeText,
} from "ttunlov:encoding/form-urlencoded";
import { collectStreamStrings } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/form-urlencoded", () => {
  test("encodeBytes and decodeBytes follow WHATWG form-urlencoded rules for spaces, *, and ~", () => {
    const unencoded = "AZaz09*-._";
    expect(encodeText(unencoded)).toBe(unencoded);
    expect(encodeText("hello world~+/=")).toBe("hello+world%7E%2B%2F%3D");
    expect(decodeText("hello+world%7e%2b%2f%3d")).toBe("hello world~+/=");

    const binary = new Uint8Array([0x00, 0x20, 0x2a, 0x7e, 0xff]);
    expect(encodeBytes(binary)).toBe("%00+*%7E%FF");
    expect(Array.from(decodeBytes("%00+*%7e%ff"))).toEqual(Array.from(binary));
  });

  test("encodeText and decodeText round-trip UTF-8 and decode malformed percent sequences leniently", () => {
    const text = "café 🚀 key=value & more";
    const encoded = encodeText(text);
    expect(encoded).toBe("caf%C3%A9+%F0%9F%9A%80+key%3Dvalue+%26+more");
    expect(decodeText(encoded)).toBe(text);

    expect(decodeText("abc%")).toBe("abc%");
    expect(decodeText("abc%2")).toBe("abc%2");
    expect(decodeText("abc%ZZ+ok")).toBe("abc%ZZ ok");
    expect(Array.from(decodeBytes("a%2g"))).toEqual([0x61, 0x25, 0x32, 0x67]);
  });

  test("createEncodeStream and createDecodeStream handle split chunks and lenient trailing escapes", async () => {
    const inputStream = new ReadableStream<Uint8Array | string>({
      start(controller) {
        controller.enqueue("hi ");
        controller.enqueue(new Uint8Array([0x2a, 0x7e, 0xff]));
        controller.close();
      },
    });

    const encoded = await collectStreamStrings(inputStream.pipeThrough(createEncodeStream()));
    expect(encoded).toBe("hi+*%7E%FF");

    const decodeInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("hi+%");
        controller.enqueue("2a%7");
        controller.enqueue("e%f");
        controller.enqueue("f");
        controller.close();
      },
    });

    const decoded = await readStreamBytes(decodeInput.pipeThrough(createDecodeStream()));
    expect(Array.from(decoded)).toEqual([0x68, 0x69, 0x20, 0x2a, 0x7e, 0xff]);

    const truncatedInput = new ReadableStream<string>({
      start(controller) {
        controller.enqueue("ok+%2");
        controller.close();
      },
    });
    const truncatedDecoded = await readStreamBytes(
      truncatedInput.pipeThrough(createDecodeStream()),
    );
    expect(new TextDecoder().decode(truncatedDecoded)).toBe("ok %2");
  });

  test("encodePairs and decodePairs round-trip WHATWG query pairs and edge cases", () => {
    expect(encodePairs([])).toBe("");
    expect(decodePairs("")).toEqual([]);
    expect(decodePairs("?")).toEqual([]);

    const pairs: [string, string][] = [
      ["q", "hello world"],
      ["symbol", "a&b=c~"],
      ["q", "café"],
      ["flag", ""],
    ];
    const encoded = encodePairs(pairs);
    expect(encoded).toBe("q=hello+world&symbol=a%26b%3Dc%7E&q=caf%C3%A9&flag=");
    expect(decodePairs(encoded)).toEqual(pairs);
    expect(decodePairs("?" + encoded)).toEqual(pairs);

    const mapInput = new Map<string, string>([
      ["alpha", "1 2"],
      ["beta", "3+4"],
    ]);
    expect(encodePairs(mapInput)).toBe("alpha=1+2&beta=3%2B4");

    expect(decodePairs("&&flag&eq=a=b&&")).toEqual([
      ["flag", ""],
      ["eq", "a=b"],
    ]);
  });
});
