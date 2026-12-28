import {
  ASYMMETRIC_ENCRYPTION_ALGORITHMS,
  decrypt,
  encrypt,
  exportPrivateKeyJWK,
  exportPrivateKeyPKCS8,
  exportPublicKeyJWK,
  exportPublicKeySPKI,
  generateKeyPair,
  importPrivateKeyJWK,
  importPrivateKeyPKCS8,
  importPublicKeyJWK,
  importPublicKeySPKI,
} from "ttunlov:crypto/asymmetric-encryption";
import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const TEXT_DECODER = new TextDecoder();

describe("ttunlov:crypto/asymmetric-encryption", () => {
  test("encrypts, decrypts, and round-trips SPKI/PKCS#8 and JWK for RSA-OAEP", async () => {
    using pair = await generateKeyPair(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, {
      hash: DIGEST_ALGORITHMS.sha256,
      modulusLengthBits: 1024,
      isExtractable: true,
    });

    const ciphertext = await encrypt(pair.publicKey, "hello oaep", { label: "ctx" });
    const plaintext = await decrypt(pair.privateKey, ciphertext, { label: "ctx" });
    expect(TEXT_DECODER.decode(plaintext)).toBe("hello oaep");

    const spki = await exportPublicKeySPKI(pair.publicKey);
    const pkcs8 = await exportPrivateKeyPKCS8(pair.privateKey);
    const publicJWK = await exportPublicKeyJWK(pair.publicKey);
    const privateJWK = await exportPrivateKeyJWK(pair.privateKey);
    expect(publicJWK["kty"]).toBe("RSA");
    expect(privateJWK["kty"]).toBe("RSA");

    using fromSPKI = await importPublicKeySPKI(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, spki);
    using fromPKCS8 = await importPrivateKeyPKCS8(ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP, pkcs8);
    using fromPublicJWK = await importPublicKeyJWK(
      ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP,
      publicJWK,
    );
    using fromPrivateJWK = await importPrivateKeyJWK(
      ASYMMETRIC_ENCRYPTION_ALGORITHMS.rsaOAEP,
      privateJWK,
    );

    const derCipher = await encrypt(fromSPKI, "via der");
    expect(TEXT_DECODER.decode(await decrypt(fromPKCS8, derCipher))).toBe("via der");

    const jwkCipher = await encrypt(fromPublicJWK, "via jwk");
    expect(TEXT_DECODER.decode(await decrypt(fromPrivateJWK, jwkCipher))).toBe("via jwk");
  });
});
