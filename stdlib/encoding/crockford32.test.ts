import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createDecodeStream,
  createEncodeStream,
  decodeBytes,
  decodeText,
  encodeBytes,
  encodeText,
} from "ttunlov:encoding/crockford32";
import { runByteCodecContractTests } from "ttunlov:test/_internal/contracts";
import { collectStreamStrings, createChunkStream } from "ttunlov:test/_internal/streams";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// draft-crockford-davis-base32-for-humans-01 Appendix B.1 & B.2 test vectors.
const CROCKFORD32_VECTORS: readonly (readonly [string, string])[] = [
  ["", ""],
  ["f", "CR"],
  ["fo", "CSQG"],
  ["foo", "CSQPY"],
  ["foob", "CSQPYRG"],
  ["fooba", "CSQPYRK1"],
  ["foobar", "CSQPYRK1E8"],
  ["test", "EHJQ6X0"],
];

describe("ttunlov:encoding/crockford32", () => {
  runByteCodecContractTests({
    createDecodeStream,
    createEncodeStream,
    decodeBytes,
    decodeText,
    encodeBytes,
    encodeText,
    formatName: "Crockford Base32",
    invalidInputError: SyntaxError,
    invalidInputs: [
      // 'U' is forbidden in payload data (reserved for checksum value 36).
      "CSQPU",
      "CSQP=",
      // Invalid lengths (remainder 1, 3, or 6 mod 8).
      "C",
      "CSQ",
      "CSQPYR",
      // Non-zero trailing pad bits ("CS" has trailing bit 1 for 1-byte output).
      "CS",
    ],
    vectors: CROCKFORD32_VECTORS,
  });

  test("decodes lowercase, hyphens, and ambiguous symbol aliases", () => {
    for (const [plainText, expectedEncoded] of CROCKFORD32_VECTORS) {
      expect(decodeText(expectedEncoded.toLowerCase())).toBe(plainText);
    }

    // Hyphens and ambiguous symbol aliases (I/i/L/l -> 1, O/o -> 0).
    expect(decodeText("CSQPY-RK1E8")).toBe("foobar");
    expect(decodeText("csqpyrkle8")).toBe("foobar");
    expect(decodeText("csqpyrkie8")).toBe("foobar");
    expect(decodeText("ehjq6xo")).toBe("test");
  });

  test("supports modulo-37 check symbols on encode and decode", () => {
    expect(encodeText("foobar", { checksum: true })).toBe("CSQPYRK1E86");
    expect(decodeText("CSQPYRK1E86", { checksum: true })).toBe("foobar");
    expect(decodeText("CSQPY-RK1E8-6", { checksum: true })).toBe("foobar");

    expect(encodeText("test", { checksum: true })).toBe("EHJQ6X0V");
    expect(decodeText("EHJQ6X0V", { checksum: true })).toBe("test");

    // 123456789 (0x075BCD15) -> checksum 36 ('U')
    const integerBytes = new Uint8Array([0x07, 0x5b, 0xcd, 0x15]);
    expect(encodeBytes(integerBytes, { checksum: true })).toBe("0XDWT58U");
    expect(Array.from(decodeBytes("0XDWT58U", { checksum: true }))).toEqual(
      Array.from(integerBytes),
    );
    expect(Array.from(decodeBytes("0xdwt58u", { checksum: true }))).toEqual(
      Array.from(integerBytes),
    );

    // Empty payload with checksum emits "0" (0 % 37 === 0).
    expect(encodeBytes(new Uint8Array(0), { checksum: true })).toBe("0");
    expect(Array.from(decodeBytes("0", { checksum: true }))).toEqual([]);

    // Mismatched or missing check symbol.
    expect(() => decodeBytes("", { checksum: true })).toThrow(SyntaxError);
    expect(() => decodeBytes("CSQPYRK1E87", { checksum: true })).toThrow(SyntaxError);
    expect(() => decodeBytes("CSQPYRK1E8!", { checksum: true })).toThrow(SyntaxError);
  });

  test("round-trips arbitrary binary bytes", () => {
    const sample = new Uint8Array([0x00, 0x01, 0x7f, 0x80, 0xfe, 0xff]);
    expect(Array.from(decodeBytes(encodeBytes(sample)))).toEqual(Array.from(sample));
  });

  test("streams encode and decode across arbitrary chunk boundaries with checksums", async () => {
    const encodedWithChecksum = await collectStreamStrings(
      createChunkStream<Uint8Array | string>([
        "f",
        "oo",
        new Uint8Array([0x62, 0x61]),
        "r",
      ]).pipeThrough(createEncodeStream({ checksum: true })),
    );
    expect(encodedWithChecksum).toBe("CSQPYRK1E86");

    const decoded = await readStreamBytes(
      createChunkStream<string>(["csq", "py-rk", "le86"]).pipeThrough(
        createDecodeStream({ checksum: true }),
      ),
    );
    expect(new TextDecoder().decode(decoded)).toBe("foobar");
  });
});
