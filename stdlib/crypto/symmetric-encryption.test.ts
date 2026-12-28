import {
  decrypt,
  encrypt,
  exportSymmetricKey,
  exportSymmetricKeyJWK,
  generateSymmetricKey,
  importSymmetricKey,
  importSymmetricKeyJWK,
  SYMMETRIC_ALGORITHMS,
  unwrapKey,
  wrapKey,
} from "ttunlov:crypto/symmetric-encryption";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const TEXT_DECODER = new TextDecoder();

describe("ttunlov:crypto/symmetric-encryption", () => {
  test("round-trips AES-GCM, AES-CBC, AES-CTR, and ChaCha20-Poly1305", async () => {
    const iv12 = new Uint8Array(12).fill(7);
    const iv16 = new Uint8Array(16).fill(9);
    const aad = new TextEncoder().encode("header-aad");

    using gcmKey = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, {
      keyLengthBits: 256,
    });
    const gcmCipher = await encrypt(
      gcmKey,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      "hello gcm",
    );
    const gcmPlain = await decrypt(
      gcmKey,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      gcmCipher,
    );
    expect(TEXT_DECODER.decode(gcmPlain)).toBe("hello gcm");

    using cbcKey = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesCBC, {
      keyLengthBits: 128,
    });
    const cbcCipher = await encrypt(cbcKey, { initializationVector: iv16 }, "hello cbc");
    const cbcPlain = await decrypt(cbcKey, { initializationVector: iv16 }, cbcCipher);
    expect(TEXT_DECODER.decode(cbcPlain)).toBe("hello cbc");

    using ctrKey = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesCTR, {
      keyLengthBits: 192,
    });
    const ctrCipher = await encrypt(ctrKey, { counter: iv16, counterLengthBits: 64 }, "hello ctr");
    const ctrPlain = await decrypt(ctrKey, { counter: iv16, counterLengthBits: 64 }, ctrCipher);
    expect(TEXT_DECODER.decode(ctrPlain)).toBe("hello ctr");

    using chachaKey = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.chaCha20Poly1305);
    const chachaCipher = await encrypt(
      chachaKey,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      "hello chacha",
    );
    const chachaPlain = await decrypt(
      chachaKey,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      chachaCipher,
    );
    expect(TEXT_DECODER.decode(chachaPlain)).toBe("hello chacha");
  });

  test("exports and imports raw and JWK keys and wraps/unwraps with AES-KW", async () => {
    using kek = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesKW, { keyLengthBits: 256 });
    using dek = await generateSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, {
      keyLengthBits: 256,
      isExtractable: true,
    });

    const raw = await exportSymmetricKey(dek);
    const jwk = await exportSymmetricKeyJWK(dek);
    expect(raw.byteLength).toBe(32);
    expect(jwk["kty"]).toBe("oct");

    using fromRaw = await importSymmetricKey(SYMMETRIC_ALGORITHMS.aesGCM, raw);
    using fromJWK = await importSymmetricKeyJWK(SYMMETRIC_ALGORITHMS.aesGCM, jwk);

    const wrapped = await wrapKey(kek, dek);
    using unwrapped = await unwrapKey(kek, wrapped, SYMMETRIC_ALGORITHMS.aesGCM);

    const iv = new Uint8Array(12).fill(3);
    const cipher = await encrypt(fromRaw, { initializationVector: iv }, "wrapped-secret");
    expect(TEXT_DECODER.decode(await decrypt(fromJWK, { initializationVector: iv }, cipher))).toBe(
      "wrapped-secret",
    );
    expect(
      TEXT_DECODER.decode(await decrypt(unwrapped, { initializationVector: iv }, cipher)),
    ).toBe("wrapped-secret");
  });
});
