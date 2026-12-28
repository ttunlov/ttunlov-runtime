import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
import {
  exportSigningKeyJWK,
  exportSigningKeyPKCS8,
  exportVerifyingKeyJWK,
  exportVerifyingKeyRaw,
  exportVerifyingKeySPKI,
  generateKeyPair,
  importSigningKeyJWK,
  importSigningKeyPKCS8,
  importVerifyingKeyJWK,
  importVerifyingKeyRaw,
  importVerifyingKeySPKI,
  sign,
  SIGNATURE_ALGORITHMS,
  verify,
} from "ttunlov:crypto/signature";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/signature", () => {
  test("signs, verifies, and round-trips raw/SPKI/PKCS#8/JWK for Ed25519", async () => {
    using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519, { isExtractable: true });
    const signature = await sign(pair.privateKey, "hello ed25519");
    expect(await verify(pair.publicKey, signature, "hello ed25519")).toBe(true);
    expect(await verify(pair.publicKey, signature, "tampered")).toBe(false);

    const raw = await exportVerifyingKeyRaw(pair.publicKey);
    const spki = await exportVerifyingKeySPKI(pair.publicKey);
    const pkcs8 = await exportSigningKeyPKCS8(pair.privateKey);
    const publicJWK = await exportVerifyingKeyJWK(pair.publicKey);
    const privateJWK = await exportSigningKeyJWK(pair.privateKey);

    using fromRaw = await importVerifyingKeyRaw(SIGNATURE_ALGORITHMS.ed25519, raw);
    using fromSPKI = await importVerifyingKeySPKI(SIGNATURE_ALGORITHMS.ed25519, spki);
    using fromPKCS8 = await importSigningKeyPKCS8(SIGNATURE_ALGORITHMS.ed25519, pkcs8);
    using fromPublicJWK = await importVerifyingKeyJWK(SIGNATURE_ALGORITHMS.ed25519, publicJWK);
    using fromPrivateJWK = await importSigningKeyJWK(SIGNATURE_ALGORITHMS.ed25519, privateJWK);

    expect(await verify(fromRaw, signature, "hello ed25519")).toBe(true);
    expect(await verify(fromSPKI, signature, "hello ed25519")).toBe(true);
    expect(await verify(fromPublicJWK, signature, "hello ed25519")).toBe(true);

    const sigFromJWK = await sign(fromPrivateJWK, "signed via jwk");
    expect(await verify(fromRaw, sigFromJWK, "signed via jwk")).toBe(true);

    const sigFromPKCS8 = await sign(fromPKCS8, "signed via pkcs8");
    expect(await verify(fromSPKI, sigFromPKCS8, "signed via pkcs8")).toBe(true);
  });

  test("signs and verifies ECDSA P-256, P-384, and P-521", async () => {
    for (const algorithm of [
      SIGNATURE_ALGORITHMS.ecdsaP256,
      SIGNATURE_ALGORITHMS.ecdsaP384,
      SIGNATURE_ALGORITHMS.ecdsaP521,
    ] as const) {
      using pair = await generateKeyPair(algorithm, { isExtractable: true });
      const signature = await sign(pair.privateKey, `message for ${algorithm}`);
      expect(await verify(pair.publicKey, signature, `message for ${algorithm}`)).toBe(true);
      expect(await verify(pair.publicKey, signature, "wrong")).toBe(false);

      const publicJWK = await exportVerifyingKeyJWK(pair.publicKey);
      using restored = await importVerifyingKeyJWK(algorithm, publicJWK);
      expect(await verify(restored, signature, `message for ${algorithm}`)).toBe(true);
    }
  });

  test("signs and verifies RSASSA-PKCS1-v1_5 and RSA-PSS including JWK round-trip", async () => {
    using pkcs1Pair = await generateKeyPair(SIGNATURE_ALGORITHMS.rsaPKCS1v15, {
      hash: DIGEST_ALGORITHMS.sha256,
      modulusLengthBits: 1024,
      isExtractable: true,
    });
    const pkcs1Sig = await sign(pkcs1Pair.privateKey, "rsa pkcs1");
    expect(await verify(pkcs1Pair.publicKey, pkcs1Sig, "rsa pkcs1")).toBe(true);

    const privateJWK = await exportSigningKeyJWK(pkcs1Pair.privateKey);
    const publicJWK = await exportVerifyingKeyJWK(pkcs1Pair.publicKey);
    using restoredPrivate = await importSigningKeyJWK(SIGNATURE_ALGORITHMS.rsaPKCS1v15, privateJWK);
    using restoredPublic = await importVerifyingKeyJWK(SIGNATURE_ALGORITHMS.rsaPKCS1v15, publicJWK);
    const jwkSig = await sign(restoredPrivate, "rsa jwk");
    expect(await verify(restoredPublic, jwkSig, "rsa jwk")).toBe(true);

    using pssPair = await generateKeyPair(SIGNATURE_ALGORITHMS.rsaPSS, {
      hash: DIGEST_ALGORITHMS.sha256,
      modulusLengthBits: 1024,
    });
    const pssSig = await sign(pssPair.privateKey, "rsa pss", { saltLengthBytes: 32 });
    expect(await verify(pssPair.publicKey, pssSig, "rsa pss", { saltLengthBytes: 32 })).toBe(true);
  });
});
