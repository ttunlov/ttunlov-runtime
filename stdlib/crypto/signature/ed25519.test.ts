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
  verify,
} from "ttunlov:crypto/signature/ed25519";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/signature/ed25519", () => {
  test("signs, verifies, and round-trips raw/SPKI/PKCS#8/JWK for Ed25519", async () => {
    using pair = await generateKeyPair({ isExtractable: true });
    const signature = await sign(pair.privateKey, "hello ed25519");
    expect(await verify(pair.publicKey, signature, "hello ed25519")).toBe(true);
    expect(await verify(pair.publicKey, signature, "tampered")).toBe(false);

    const raw = await exportVerifyingKeyRaw(pair.publicKey);
    const spki = await exportVerifyingKeySPKI(pair.publicKey);
    const pkcs8 = await exportSigningKeyPKCS8(pair.privateKey);
    const publicJWK = await exportVerifyingKeyJWK(pair.publicKey);
    const privateJWK = await exportSigningKeyJWK(pair.privateKey);

    using fromRaw = await importVerifyingKeyRaw(raw);
    using fromSPKI = await importVerifyingKeySPKI(spki);
    using fromPKCS8 = await importSigningKeyPKCS8(pkcs8);
    using fromPublicJWK = await importVerifyingKeyJWK(publicJWK);
    using fromPrivateJWK = await importSigningKeyJWK(privateJWK);

    expect(await verify(fromRaw, signature, "hello ed25519")).toBe(true);
    expect(await verify(fromSPKI, signature, "hello ed25519")).toBe(true);
    expect(await verify(fromPublicJWK, signature, "hello ed25519")).toBe(true);

    const signatureFromJWK = await sign(fromPrivateJWK, "signed via jwk");
    expect(await verify(fromRaw, signatureFromJWK, "signed via jwk")).toBe(true);

    const signatureFromPKCS8 = await sign(fromPKCS8, "signed via pkcs8");
    expect(await verify(fromSPKI, signatureFromPKCS8, "signed via pkcs8")).toBe(true);
  });
});
