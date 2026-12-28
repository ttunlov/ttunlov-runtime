import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
import { deriveHKDF, derivePBKDF2 } from "ttunlov:crypto/key-derivation";
import { decodeBytes, encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// RFC 5869 Test Case 1 (HKDF-SHA-256)
const RFC5869_IKM = decodeBytes("0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b");
const RFC5869_SALT = decodeBytes("000102030405060708090a0b0c");
const RFC5869_INFO = decodeBytes("f0f1f2f3f4f5f6f7f8f9");
const RFC5869_OKM =
  "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865";

// RFC 6070 PBKDF2-HMAC-SHA1 ("password", "salt", c=1, dkLen=20)
const RFC6070_SHA1_DK = "0c60c80f961f0e71f3a9b524af6012062fe037a6";

describe("ttunlov:crypto/key-derivation", () => {
  test("matches RFC 5869 HKDF-SHA-256 test case 1", async () => {
    const derived = await deriveHKDF({
      hash: DIGEST_ALGORITHMS.sha256,
      inputKeyMaterial: RFC5869_IKM,
      salt: RFC5869_SALT,
      info: RFC5869_INFO,
      outputByteLength: 42,
    });
    expect(encodeBytes(derived)).toBe(RFC5869_OKM);
  });

  test("matches RFC 6070 PBKDF2-HMAC-SHA1 test vector", async () => {
    const derived = await derivePBKDF2({
      hash: DIGEST_ALGORITHMS.sha1,
      password: "password",
      salt: new TextEncoder().encode("salt"),
      iterationCount: 1,
      outputByteLength: 20,
    });
    expect(encodeBytes(derived)).toBe(RFC6070_SHA1_DK);
  });

  test("rejects invalid iterationCount and outputByteLength", async () => {
    await expect(
      deriveHKDF({
        hash: DIGEST_ALGORITHMS.sha256,
        inputKeyMaterial: "secret",
        outputByteLength: -1,
      }),
    ).rejects.toThrow(RangeError);

    await expect(
      derivePBKDF2({
        hash: DIGEST_ALGORITHMS.sha256,
        password: "secret",
        salt: new Uint8Array([1, 2, 3]),
        iterationCount: 0,
        outputByteLength: 32,
      }),
    ).rejects.toThrow(RangeError);
  });
});
