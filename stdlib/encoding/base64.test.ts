import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base64";
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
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
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Base64",
    vectors: RFC4648_BASE64_VECTORS,
  });

  test("matches RFC 4648 Section 9 binary examples and round-trips padded payloads", () => {
    expect(encodeBytes(new Uint8Array([0x14, 0xfb, 0x9c, 0x03, 0xd9, 0x7e]))).toBe("FPucA9l+");
    expect(encodeBytes(new Uint8Array([0x14, 0xfb, 0x9c, 0x03, 0xd9]))).toBe("FPucA9k=");
    expect(encodeBytes(new Uint8Array([0x14, 0xfb, 0x9c, 0x03]))).toBe("FPucAw==");

    const sample = new Uint8Array([0x00, 0x01, 0x02, 0xfb, 0xff]);
    const encoded = encodeBytes(sample);
    expect(encoded).toBe("AAEC+/8=");
    expect(Array.from(decodeBytes(encoded))).toEqual(Array.from(sample));

    expect(encodeText("hello")).toBe("aGVsbG8=");
    expect(decodeText("aGVsbG8=")).toBe("hello");
  });

  test("createEncodeStream and createDecodeStream ignore embedded ASCII whitespace", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([
        new Uint8Array([104]),
        "el",
        new Uint8Array([108, 111]),
        " world!",
      ]).pipeThrough(createEncodeStream()),
    );
    expect(encoded).toBe(encodeText("hello world!"));

    const decoded = await readStreamBytes(
      createChunkStream<string>([
        encoded.slice(0, 2),
        " \n ",
        encoded.slice(2, 5),
        encoded.slice(5),
      ]).pipeThrough(createDecodeStream()),
    );
    expect(new TextDecoder().decode(decoded)).toBe("hello world!");
  });
});
