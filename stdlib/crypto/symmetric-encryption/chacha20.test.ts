import { generateAESKWKey, wrapKey } from "ttunlov:crypto/symmetric-encryption/aes";
import {
  decrypt,
  encrypt,
  exportKey,
  exportKeyJWK,
  generateKey,
  importKey,
  importKeyJWK,
  unwrapKey,
} from "ttunlov:crypto/symmetric-encryption/chacha20";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const TEXT_DECODER = new TextDecoder();

describe("ttunlov:crypto/symmetric-encryption/chacha20", () => {
  test("round-trips ChaCha20-Poly1305 encryption, key import/export, and AES-KW wrap/unwrap", async () => {
    const iv12 = new Uint8Array(12).fill(7);
    const aad = new TextEncoder().encode("header-aad");

    using key = await generateKey({ isExtractable: true });
    expect(key.keyLengthBits).toBe(256);

    const cipher = await encrypt(
      key,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      "hello chacha",
    );
    const plain = await decrypt(
      key,
      { initializationVector: iv12, additionalAuthenticatedData: aad },
      cipher,
    );
    expect(TEXT_DECODER.decode(plain)).toBe("hello chacha");

    const raw = await exportKey(key);
    const jwk = await exportKeyJWK(key);
    expect(raw.byteLength).toBe(32);

    using fromRaw = await importKey(raw);
    using fromJWK = await importKeyJWK(jwk);
    using kek = await generateAESKWKey({ keyLengthBits: 256 });
    const wrapped = await wrapKey(kek, key);
    using unwrapped = await unwrapKey(kek, wrapped);

    expect(
      TEXT_DECODER.decode(
        await decrypt(
          fromRaw,
          { initializationVector: iv12, additionalAuthenticatedData: aad },
          cipher,
        ),
      ),
    ).toBe("hello chacha");
    expect(
      TEXT_DECODER.decode(
        await decrypt(
          fromJWK,
          { initializationVector: iv12, additionalAuthenticatedData: aad },
          cipher,
        ),
      ),
    ).toBe("hello chacha");
    expect(
      TEXT_DECODER.decode(
        await decrypt(
          unwrapped,
          { initializationVector: iv12, additionalAuthenticatedData: aad },
          cipher,
        ),
      ),
    ).toBe("hello chacha");
  });
});
