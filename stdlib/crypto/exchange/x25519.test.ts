import {
  deriveSharedSecret,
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
} from "ttunlov:crypto/exchange/x25519";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/exchange/x25519", () => {
  test("derives matching shared secrets and round-trips raw/SPKI/PKCS#8/JWK keys", async () => {
    using alice = await generateKeyPair({ isExtractable: true });
    using bob = await generateKeyPair({ isExtractable: true });

    const aliceSecret = await deriveSharedSecret(alice.privateKey, bob.publicKey);
    const bobSecret = await deriveSharedSecret(bob.privateKey, alice.publicKey);
    expect(aliceSecret).toEqual(bobSecret);

    const truncated = await deriveSharedSecret(alice.privateKey, bob.publicKey, {
      outputByteLength: 16,
    });
    expect(truncated.byteLength).toBe(16);
    expect(truncated).toEqual(aliceSecret.subarray(0, 16));

    const bobRaw = await exportPublicKeyRaw(bob.publicKey);
    const bobSPKI = await exportPublicKeySPKI(bob.publicKey);
    const bobJWK = await exportPublicKeyJWK(bob.publicKey);
    const alicePKCS8 = await exportPrivateKeyPKCS8(alice.privateKey);
    const aliceJWK = await exportPrivateKeyJWK(alice.privateKey);

    using bobFromRaw = await importPublicKeyRaw(bobRaw);
    using bobFromSPKI = await importPublicKeySPKI(bobSPKI);
    using bobFromJWK = await importPublicKeyJWK(bobJWK);
    using aliceFromPKCS8 = await importPrivateKeyPKCS8(alicePKCS8);
    using aliceFromJWK = await importPrivateKeyJWK(aliceJWK);

    expect(await deriveSharedSecret(aliceFromPKCS8, bobFromRaw)).toEqual(aliceSecret);
    expect(await deriveSharedSecret(aliceFromJWK, bobFromSPKI)).toEqual(aliceSecret);
    expect(await deriveSharedSecret(aliceFromJWK, bobFromJWK)).toEqual(aliceSecret);
  });
});
