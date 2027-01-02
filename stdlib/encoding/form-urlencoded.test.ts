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
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:encoding/form-urlencoded", () => {
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Form URL-encoded",
    vectors: [
      ["AZaz09*-._", "AZaz09*-._"],
      ["hello world~+/=", "hello+world%7E%2B%2F%3D"],
      ["café 🚀 key=value & more", "caf%C3%A9+%F0%9F%9A%80+key%3Dvalue+%26+more"],
    ],
  });

  test("decodes lowercase escapes, raw bytes, and malformed percent sequences leniently", () => {
    expect(decodeText("hello+world%7e%2b%2f%3d")).toBe("hello world~+/=");

    const binary = new Uint8Array([0x00, 0x20, 0x2a, 0x7e, 0xff]);
    expect(encodeBytes(binary)).toBe("%00+*%7E%FF");
    expect(Array.from(decodeBytes("%00+*%7e%ff"))).toEqual(Array.from(binary));

    expect(decodeText("abc%")).toBe("abc%");
    expect(decodeText("abc%2")).toBe("abc%2");
    expect(decodeText("abc%ZZ+ok")).toBe("abc%ZZ ok");
    expect(Array.from(decodeBytes("a%2g"))).toEqual([0x61, 0x25, 0x32, 0x67]);
  });

  test("createEncodeStream and createDecodeStream handle split chunks and lenient trailing escapes", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([
        "hi ",
        new Uint8Array([0x2a, 0x7e, 0xff]),
      ]).pipeThrough(createEncodeStream()),
    );
    expect(encoded).toBe("hi+*%7E%FF");

    const decoded = await readStreamBytes(
      createChunkStream<string>(["hi+%", "2a%7", "e%f", "f"]).pipeThrough(createDecodeStream()),
    );
    expect(Array.from(decoded)).toEqual([0x68, 0x69, 0x20, 0x2a, 0x7e, 0xff]);

    const truncatedDecoded = await readStreamBytes(
      createChunkStream<string>(["ok+%2"]).pipeThrough(createDecodeStream()),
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
