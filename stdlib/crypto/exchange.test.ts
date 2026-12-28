import {
  deriveSharedSecret,
  EXCHANGE_ALGORITHMS,
  exportPrivateKeyJWK,
  exportPrivateKeyPKCS8,
  exportPublicKeyJWK,
  exportPublicKeyRaw,
  exportPublicKeySPKI,
  generateKeyPair,
  importPrivateKeyJWK,
  importPrivateKeyPKCS8,
  importPublicKeyJWK,
  importPublicKeyRaw,
  importPublicKeySPKI,
} from "ttunlov:crypto/exchange";
import { encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/exchange", () => {
  test("derives matching shared secrets for X25519 and ECDH curves", async () => {
    for (const algorithm of [
      EXCHANGE_ALGORITHMS.x25519,
      EXCHANGE_ALGORITHMS.ecdhP256,
      EXCHANGE_ALGORITHMS.ecdhP384,
      EXCHANGE_ALGORITHMS.ecdhP521,
    ] as const) {
      using alice = await generateKeyPair(algorithm, { isExtractable: true });
      using bob = await generateKeyPair(algorithm, { isExtractable: true });

      const aliceSecret = await deriveSharedSecret(alice.privateKey, bob.publicKey);
      const bobSecret = await deriveSharedSecret(bob.privateKey, alice.publicKey);
      expect(encodeBytes(aliceSecret)).toBe(encodeBytes(bobSecret));

      const truncated = await deriveSharedSecret(alice.privateKey, bob.publicKey, {
        outputByteLength: 16,
      });
      expect(truncated.byteLength).toBe(16);
      expect(encodeBytes(truncated)).toBe(encodeBytes(aliceSecret.subarray(0, 16)));
    }
  });

  test("round-trips raw, SPKI, PKCS#8, and JWK keys", async () => {
    using alice = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519, { isExtractable: true });
    using bob = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);

    const expected = encodeBytes(await deriveSharedSecret(alice.privateKey, bob.publicKey));

    const bobRaw = await exportPublicKeyRaw(bob.publicKey);
    const bobSPKI = await exportPublicKeySPKI(bob.publicKey);
    const bobJWK = await exportPublicKeyJWK(bob.publicKey);
    const alicePKCS8 = await exportPrivateKeyPKCS8(alice.privateKey);
    const aliceJWK = await exportPrivateKeyJWK(alice.privateKey);

    using bobFromRaw = await importPublicKeyRaw(EXCHANGE_ALGORITHMS.x25519, bobRaw);
    using bobFromSPKI = await importPublicKeySPKI(EXCHANGE_ALGORITHMS.x25519, bobSPKI);
    using bobFromJWK = await importPublicKeyJWK(EXCHANGE_ALGORITHMS.x25519, bobJWK);
    using aliceFromPKCS8 = await importPrivateKeyPKCS8(EXCHANGE_ALGORITHMS.x25519, alicePKCS8);
    using aliceFromJWK = await importPrivateKeyJWK(EXCHANGE_ALGORITHMS.x25519, aliceJWK);

    expect(encodeBytes(await deriveSharedSecret(aliceFromPKCS8, bobFromRaw))).toBe(expected);
    expect(encodeBytes(await deriveSharedSecret(aliceFromJWK, bobFromSPKI))).toBe(expected);
    expect(encodeBytes(await deriveSharedSecret(aliceFromJWK, bobFromJWK))).toBe(expected);
  });

  test("rejects mismatched exchange algorithms", async () => {
    using x25519Pair = await generateKeyPair(EXCHANGE_ALGORITHMS.x25519);
    using p256Pair = await generateKeyPair(EXCHANGE_ALGORITHMS.ecdhP256);

    await expect(deriveSharedSecret(x25519Pair.privateKey, p256Pair.publicKey)).rejects.toThrow(
      TypeError,
    );
  });
});
