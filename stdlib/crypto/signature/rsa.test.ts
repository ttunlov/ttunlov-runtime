import { sha256 } from "ttunlov:crypto/digest/sha";
import {
  exportSigningKeyJWK,
  exportVerifyingKeyJWK,
  generateRSAPKCS1v15KeyPair,
  generateRSAPSSKeyPair,
  importRSAPKCS1v15SigningKeyJWK,
  importRSAPKCS1v15VerifyingKeyJWK,
  signRSAPKCS1v15,
  signRSAPSS,
  verifyRSAPKCS1v15,
  verifyRSAPSS,
} from "ttunlov:crypto/signature/rsa";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/signature/rsa", () => {
  test("signs and verifies RSASSA-PKCS1-v1_5 and RSA-PSS including JWK round-trip", async () => {
    using pkcs1Pair = await generateRSAPKCS1v15KeyPair({
      hash: sha256,
      modulusLengthBits: 1024,
      isExtractable: true,
    });
    const pkcs1Sig = await signRSAPKCS1v15(pkcs1Pair.privateKey, "rsa pkcs1");
    expect(await verifyRSAPKCS1v15(pkcs1Pair.publicKey, pkcs1Sig, "rsa pkcs1")).toBe(true);

    const privateJWK = await exportSigningKeyJWK(pkcs1Pair.privateKey);
    const publicJWK = await exportVerifyingKeyJWK(pkcs1Pair.publicKey);
    using restoredPrivate = await importRSAPKCS1v15SigningKeyJWK(privateJWK);
    using restoredPublic = await importRSAPKCS1v15VerifyingKeyJWK(publicJWK);
    const jwkSig = await signRSAPKCS1v15(restoredPrivate, "rsa jwk");
    expect(await verifyRSAPKCS1v15(restoredPublic, jwkSig, "rsa jwk")).toBe(true);

    using pssPair = await generateRSAPSSKeyPair({
      hash: sha256,
      modulusLengthBits: 1024,
    });
    const pssSig = await signRSAPSS(pssPair.privateKey, "rsa pss", { saltLengthBytes: 32 });
    expect(await verifyRSAPSS(pssPair.publicKey, pssSig, "rsa pss", { saltLengthBytes: 32 })).toBe(
      true,
    );
  });
});
