import type { DigestFunction } from "ttunlov:crypto/digest/types";
import { fnv1a256 } from "ttunlov:crypto/digest/fnv1a";
import { sha1, sha256 } from "ttunlov:crypto/digest/sha";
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
// RFC 6070 PBKDF2-HMAC-SHA1 ("password", "salt", c=2, dkLen=20)
const RFC6070_SHA1_C2_DK = "ea6c014dc72d6f8ccd1ed92ace1d41f0d8de8957";

function asNonNativeDigest(digest: DigestFunction): DigestFunction {
  const wrapped = (input: Parameters<DigestFunction>[0]): Promise<Uint8Array> => digest(input);
  Object.defineProperty(wrapped, "name", { value: digest.name, configurable: true });
  Object.defineProperty(wrapped, "byteLength", { value: digest.byteLength, enumerable: true });
  Object.defineProperty(wrapped, "blockByteLength", {
    value: digest.blockByteLength,
    enumerable: true,
  });
  Object.defineProperty(wrapped, "isNative", { value: false, enumerable: true });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper attaches callable DigestFunction metadata via Object.defineProperty
  return wrapped as DigestFunction;
}

describe("ttunlov:crypto/key-derivation", () => {
  test("matches RFC 5869 HKDF-SHA-256 test case 1 on both native and pure-TS paths", async () => {
    const derivedNative = await deriveHKDF({
      hash: sha256,
      inputKeyMaterial: RFC5869_IKM,
      salt: RFC5869_SALT,
      info: RFC5869_INFO,
      outputByteLength: 42,
    });
    expect(encodeBytes(derivedNative)).toBe(RFC5869_OKM);

    const derivedPureTS = await deriveHKDF({
      hash: asNonNativeDigest(sha256),
      inputKeyMaterial: RFC5869_IKM,
      salt: RFC5869_SALT,
      info: RFC5869_INFO,
      outputByteLength: 42,
    });
    expect(encodeBytes(derivedPureTS)).toBe(RFC5869_OKM);
  });

  test("matches RFC 6070 / RFC 2898 PBKDF2-HMAC-SHA1 vectors on both native and pure-TS paths", async () => {
    const derivedNative = await derivePBKDF2({
      hash: sha1,
      password: "password",
      salt: new TextEncoder().encode("salt"),
      iterationCount: 1,
      outputByteLength: 20,
    });
    expect(encodeBytes(derivedNative)).toBe(RFC6070_SHA1_DK);

    const derivedPureTS = await derivePBKDF2({
      hash: asNonNativeDigest(sha1),
      password: "password",
      salt: new TextEncoder().encode("salt"),
      iterationCount: 2,
      outputByteLength: 20,
    });
    expect(encodeBytes(derivedPureTS)).toBe(RFC6070_SHA1_C2_DK);
  });

  test("supports non-native digests such as FNV-1a in HKDF and PBKDF2", async () => {
    const hkdfKey = await deriveHKDF({
      hash: fnv1a256,
      inputKeyMaterial: "ikm",
      salt: new Uint8Array([1, 2, 3, 4]),
      info: "context",
      outputByteLength: 48,
    });
    expect(hkdfKey.byteLength).toBe(48);

    const pbkdf2Key = await derivePBKDF2({
      hash: fnv1a256,
      password: "password",
      salt: new Uint8Array([5, 6, 7, 8]),
      iterationCount: 4,
      outputByteLength: 40,
    });
    expect(pbkdf2Key.byteLength).toBe(40);
  });

  test("rejects invalid iterationCount and outputByteLength", async () => {
    await expect(
      deriveHKDF({
        hash: sha256,
        inputKeyMaterial: "secret",
        outputByteLength: -1,
      }),
    ).rejects.toThrow(RangeError);

    await expect(
      derivePBKDF2({
        hash: sha256,
        password: "secret",
        salt: new Uint8Array([1, 2, 3]),
        iterationCount: 0,
        outputByteLength: 32,
      }),
    ).rejects.toThrow(RangeError);
  });
});
