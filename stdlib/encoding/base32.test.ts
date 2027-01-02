import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/base32";
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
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
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Base32",
    invalidInputError: SyntaxError,
    invalidInputs: [
      // Non-alphabet characters (RFC 4648 Section 3.3).
      "MZXW6018",
      "MZXW 6===",
      // Invalid lengths and padding (RFC 4648 Section 6).
      "M",
      "MZX",
      "MZXW6Y",
      "MY==",
      "M=======",
      "MY=A====",
      // Non-zero trailing pad bits (RFC 4648 Section 3.5: "MZ======" has pad bit 1).
      "MZ======",
    ],
    vectors: RFC4648_BASE32_VECTORS,
  });

  test("decodes lowercase and unpadded vectors and round-trips arbitrary binary bytes", () => {
    for (const [plainText, expectedEncoded] of RFC4648_BASE32_VECTORS) {
      expect(decodeText(expectedEncoded.toLowerCase())).toBe(plainText);
      expect(decodeText(expectedEncoded.replace(/=+$/u, ""))).toBe(plainText);
    }

    const sample = new Uint8Array([0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff]);
    const encoded = encodeBytes(sample);
    expect(Array.from(decodeBytes(encoded))).toEqual(Array.from(sample));
  });

  test("streams encode and decode across arbitrary chunk boundaries", async () => {
    const encoded = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([
        "f",
        "oo",
        new Uint8Array([0x62, 0x61]),
        "r",
      ]).pipeThrough(createEncodeStream()),
    );
    expect(encoded).toBe("MZXW6YTBOI======");

    const decoded = await readStreamBytes(
      createChunkStream<string>(["MZX", "W6YT", "BOI======"]).pipeThrough(createDecodeStream()),
    );
    expect(new TextDecoder().decode(decoded)).toBe("foobar");
  });
});
