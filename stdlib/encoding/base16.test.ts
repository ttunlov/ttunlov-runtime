import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base16";
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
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
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Base16",
    invalidInputError: SyntaxError,
    invalidInputs: ["6", "66GG", "66 6F"],
    vectors: RFC4648_BASE16_VECTORS,
  });

  test("decodes lowercase vectors and round-trips binary payloads", () => {
    for (const [plainText, expectedEncoded] of RFC4648_BASE16_VECTORS) {
      expect(decodeText(expectedEncoded.toLowerCase())).toBe(plainText);
    }

    const sample = new Uint8Array([0x00, 0x0f, 0xde, 0xad, 0xbe, 0xef, 0xff]);
    expect(encodeBytes(sample)).toBe("000FDEADBEEFFF");
    expect(Array.from(decodeBytes("000FDEADBEEFFF"))).toEqual(Array.from(sample));
  });

  test("streams encode and decode across odd chunk boundaries", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([
        "foo",
        new Uint8Array([0x62, 0x61, 0x72]),
      ]).pipeThrough(createEncodeStream()),
    );
    expect(encoded).toBe("666F6F626172");

    const decoded = await readStreamBytes(
      createChunkStream<string>(["666", "F6f", "626172"]).pipeThrough(createDecodeStream()),
    );
    expect(new TextDecoder().decode(decoded)).toBe("foobar");
  });
});
