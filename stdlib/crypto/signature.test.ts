import type { RawVerifyingKeyAlgorithm, SignatureKeyPair } from "ttunlov:crypto/signature";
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

async function roundTripKeyFormats(
  algorithm: RawVerifyingKeyAlgorithm,
  pair: SignatureKeyPair,
  message: string,
  signature: Readonly<Uint8Array>,
): Promise<void> {
  const raw = await exportVerifyingKeyRaw(pair.publicKey);
  const spki = await exportVerifyingKeySPKI(pair.publicKey);
  const pkcs8 = await exportSigningKeyPKCS8(pair.privateKey);
  const publicJWK = await exportVerifyingKeyJWK(pair.publicKey);
  const privateJWK = await exportSigningKeyJWK(pair.privateKey);

  using fromRaw = await importVerifyingKeyRaw(algorithm, raw);
  using fromSPKI = await importVerifyingKeySPKI(algorithm, spki);
  using fromPKCS8 = await importSigningKeyPKCS8(algorithm, pkcs8);
  using fromPublicJWK = await importVerifyingKeyJWK(algorithm, publicJWK);
  using fromPrivateJWK = await importSigningKeyJWK(algorithm, privateJWK);

  expect(await verify(fromRaw, signature, message)).toBe(true);
  expect(await verify(fromSPKI, signature, message)).toBe(true);
  expect(await verify(fromPublicJWK, signature, message)).toBe(true);

  const signatureFromJWK = await sign(fromPrivateJWK, "signed via jwk");
  expect(await verify(fromRaw, signatureFromJWK, "signed via jwk")).toBe(true);

  const signatureFromPKCS8 = await sign(fromPKCS8, "signed via pkcs8");
  expect(await verify(fromSPKI, signatureFromPKCS8, "signed via pkcs8")).toBe(true);
}

describe("ttunlov:crypto/signature", () => {
  test("signs, verifies, and round-trips raw/SPKI/PKCS#8/JWK for Ed25519", async () => {
    using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519, { isExtractable: true });
    const signature = await sign(pair.privateKey, "hello ed25519");
    expect(await verify(pair.publicKey, signature, "hello ed25519")).toBe(true);
    expect(await verify(pair.publicKey, signature, "tampered")).toBe(false);
    await roundTripKeyFormats(SIGNATURE_ALGORITHMS.ed25519, pair, "hello ed25519", signature);
  });

  test("signs and verifies ECDSA P-256, P-384, and P-521", async () => {
    await Promise.all(
      (
        [
          SIGNATURE_ALGORITHMS.ecdsaP256,
          SIGNATURE_ALGORITHMS.ecdsaP384,
          SIGNATURE_ALGORITHMS.ecdsaP521,
        ] as const
      ).map(async (algorithm) => {
        using pair = await generateKeyPair(algorithm, { isExtractable: true });
        const message = `message for ${algorithm}`;
        const signature = await sign(pair.privateKey, message);
        expect(await verify(pair.publicKey, signature, message)).toBe(true);
        expect(await verify(pair.publicKey, signature, "wrong")).toBe(false);
        await roundTripKeyFormats(algorithm, pair, message, signature);
      }),
    );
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
