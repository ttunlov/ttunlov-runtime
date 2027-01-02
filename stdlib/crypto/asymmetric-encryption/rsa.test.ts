import {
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
} from "ttunlov:crypto/asymmetric-encryption/rsa";
import { fnv1a256 } from "ttunlov:crypto/digest/fnv1a";
import { sha256 } from "ttunlov:crypto/digest/sha";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const TEXT_DECODER = new TextDecoder();

describe("ttunlov:crypto/asymmetric-encryption/rsa", () => {
  test("encrypts, decrypts, and round-trips SPKI/PKCS#8 and JWK for RSA-OAEP", async () => {
    using pair = await generateKeyPair({
      hash: sha256,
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

    using fromSPKI = await importPublicKeySPKI(spki);
    using fromPKCS8 = await importPrivateKeyPKCS8(pkcs8);
    using fromPublicJWK = await importPublicKeyJWK(publicJWK);
    using fromPrivateJWK = await importPrivateKeyJWK(privateJWK);

    const derCipher = await encrypt(fromSPKI, "via der");
    expect(TEXT_DECODER.decode(await decrypt(fromPKCS8, derCipher))).toBe("via der");

    const jwkCipher = await encrypt(fromPublicJWK, "via jwk");
    expect(TEXT_DECODER.decode(await decrypt(fromPrivateJWK, jwkCipher))).toBe("via jwk");
  });

  test("rejects non-native digest functions with TypeError", async () => {
    await expect(generateKeyPair({ hash: fnv1a256 })).rejects.toThrow(TypeError);
  });
});
