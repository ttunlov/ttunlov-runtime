import {
  decryptAESCBC,
  decryptAESCTR,
  decryptAESGCM,
  encryptAESCBC,
  encryptAESCTR,
  encryptAESGCM,
  exportAESKey,
  exportAESKeyJWK,
  generateAESCBCKey,
  generateAESCTRKey,
  generateAESGCMKey,
  generateAESKWKey,
  importAESGCMKey,
  importAESGCMKeyJWK,
  unwrapAESGCMKey,
  wrapKey,
} from "ttunlov:crypto/symmetric-encryption/aes";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const TEXT_DECODER = new TextDecoder();

describe("ttunlov:crypto/symmetric-encryption/aes", () => {
  test("round-trips AES-GCM, AES-CBC, and AES-CTR", async () => {
    const iv12 = new Uint8Array(12).fill(7);
    const iv16 = new Uint8Array(16).fill(9);
    const aad = new TextEncoder().encode("header-aad");

    using gcmKey = await generateAESGCMKey({ keyLengthBits: 256 });
    const gcmCipher = await encryptAESGCM(
      gcmKey,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      "hello gcm",
    );
    const gcmPlain = await decryptAESGCM(
      gcmKey,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      gcmCipher,
    );
    expect(TEXT_DECODER.decode(gcmPlain)).toBe("hello gcm");

    using cbcKey = await generateAESCBCKey({ keyLengthBits: 128 });
    const cbcCipher = await encryptAESCBC(cbcKey, { initializationVector: iv16 }, "hello cbc");
    const cbcPlain = await decryptAESCBC(cbcKey, { initializationVector: iv16 }, cbcCipher);
    expect(TEXT_DECODER.decode(cbcPlain)).toBe("hello cbc");

    using ctrKey = await generateAESCTRKey({ keyLengthBits: 192 });
    const ctrCipher = await encryptAESCTR(
      ctrKey,
      { counter: iv16, counterLengthBits: 64 },
      "hello ctr",
    );
    const ctrPlain = await decryptAESCTR(
      ctrKey,
      { counter: iv16, counterLengthBits: 64 },
      ctrCipher,
    );
    expect(TEXT_DECODER.decode(ctrPlain)).toBe("hello ctr");
  });

  test("exports and imports raw and JWK keys and wraps/unwraps with AES-KW", async () => {
    using kek = await generateAESKWKey({ keyLengthBits: 256 });
    using dek = await generateAESGCMKey({ keyLengthBits: 256, isExtractable: true });

    const raw = await exportAESKey(dek);
    const jwk = await exportAESKeyJWK(dek);
    expect(raw.byteLength).toBe(32);
    expect(jwk["kty"]).toBe("oct");

    using fromRaw = await importAESGCMKey(raw);
    using fromJWK = await importAESGCMKeyJWK(jwk);

    const wrapped = await wrapKey(kek, dek);
    using unwrapped = await unwrapAESGCMKey(kek, wrapped);

    const iv = new Uint8Array(12).fill(3);
    const cipher = await encryptAESGCM(fromRaw, { initializationVector: iv }, "wrapped-secret");
    expect(
      TEXT_DECODER.decode(await decryptAESGCM(fromJWK, { initializationVector: iv }, cipher)),
    ).toBe("wrapped-secret");
    expect(
      TEXT_DECODER.decode(await decryptAESGCM(unwrapped, { initializationVector: iv }, cipher)),
    ).toBe("wrapped-secret");
  });
});
