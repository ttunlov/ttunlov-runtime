import {
  exportSigningKeyJWK,
  exportSigningKeyPKCS8,
  exportVerifyingKeyJWK,
  exportVerifyingKeyRaw,
  exportVerifyingKeySPKI,
  generateP256KeyPair,
  generateP384KeyPair,
  generateP521KeyPair,
  importP256SigningKeyJWK,
  importP256SigningKeyPKCS8,
  importP256VerifyingKeyJWK,
  importP256VerifyingKeyRaw,
  importP256VerifyingKeySPKI,
  importP384SigningKeyJWK,
  importP384SigningKeyPKCS8,
  importP384VerifyingKeyJWK,
  importP384VerifyingKeyRaw,
  importP384VerifyingKeySPKI,
  importP521SigningKeyJWK,
  importP521SigningKeyPKCS8,
  importP521VerifyingKeyJWK,
  importP521VerifyingKeyRaw,
  importP521VerifyingKeySPKI,
  sign,
  verify,
} from "ttunlov:crypto/signature/ecdsa";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/signature/ecdsa", () => {
  test("signs, verifies, and round-trips key formats for ECDSA P-256, P-384, and P-521", async () => {
    const curves = [
      {
        label: "p-256",
        generate: generateP256KeyPair,
        importPKCS8: importP256SigningKeyPKCS8,
        importPrivateJWK: importP256SigningKeyJWK,
        importSPKI: importP256VerifyingKeySPKI,
        importRaw: importP256VerifyingKeyRaw,
        importPublicJWK: importP256VerifyingKeyJWK,
      },
      {
        label: "p-384",
        generate: generateP384KeyPair,
        importPKCS8: importP384SigningKeyPKCS8,
        importPrivateJWK: importP384SigningKeyJWK,
        importSPKI: importP384VerifyingKeySPKI,
        importRaw: importP384VerifyingKeyRaw,
        importPublicJWK: importP384VerifyingKeyJWK,
      },
      {
        label: "p-521",
        generate: generateP521KeyPair,
        importPKCS8: importP521SigningKeyPKCS8,
        importPrivateJWK: importP521SigningKeyJWK,
        importSPKI: importP521VerifyingKeySPKI,
        importRaw: importP521VerifyingKeyRaw,
        importPublicJWK: importP521VerifyingKeyJWK,
      },
    ] as const;

    await Promise.all(
      curves.map(async (curve) => {
        using pair = await curve.generate({ isExtractable: true });
        expect(pair.privateKey.curve).toBe(curve.label);
        expect(pair.publicKey.curve).toBe(curve.label);

        const message = `message for ${curve.label}`;
        const signature = await sign(pair.privateKey, message);
        expect(await verify(pair.publicKey, signature, message)).toBe(true);
        expect(await verify(pair.publicKey, signature, "wrong")).toBe(false);

        const raw = await exportVerifyingKeyRaw(pair.publicKey);
        const spki = await exportVerifyingKeySPKI(pair.publicKey);
        const pkcs8 = await exportSigningKeyPKCS8(pair.privateKey);
        const publicJWK = await exportVerifyingKeyJWK(pair.publicKey);
        const privateJWK = await exportSigningKeyJWK(pair.privateKey);

        using fromRaw = await curve.importRaw(raw);
        using fromSPKI = await curve.importSPKI(spki);
        using fromPKCS8 = await curve.importPKCS8(pkcs8);
        using fromPublicJWK = await curve.importPublicJWK(publicJWK);
        using fromPrivateJWK = await curve.importPrivateJWK(privateJWK);

        expect(await verify(fromRaw, signature, message)).toBe(true);
        expect(await verify(fromSPKI, signature, message)).toBe(true);
        expect(await verify(fromPublicJWK, signature, message)).toBe(true);

        const jwkSig = await sign(fromPrivateJWK, "signed via jwk");
        expect(await verify(fromRaw, jwkSig, "signed via jwk")).toBe(true);

        const pkcs8Sig = await sign(fromPKCS8, "signed via pkcs8");
        expect(await verify(fromSPKI, pkcs8Sig, "signed via pkcs8")).toBe(true);
      }),
    );
  });
});
