import { DIGEST_ALGORITHMS } from "ttunlov:crypto/digest";
import {
  createHMAC,
  exportHMACKey,
  exportHMACKeyJWK,
  generateHMACKey,
  importHMACKey,
  importHMACKeyJWK,
  signHMAC,
  timingSafeEqual,
  verifyHMAC,
} from "ttunlov:crypto/message-authentication";
import { encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// RFC 4231 Test Case 2 (HMAC-SHA-256 with key "Jefe", data "what do ya want for nothing?")
const RFC4231_TC2_SHA256 = "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843";

describe("ttunlov:crypto/message-authentication", () => {
  test("matches RFC 4231 HMAC-SHA-256 test vector for one-shot and streaming", async () => {
    const rawKey = new TextEncoder().encode("Jefe");
    const message = "what do ya want for nothing?";

    const oneShotTag = await signHMAC(DIGEST_ALGORITHMS.sha256, rawKey, message);
    expect(encodeBytes(oneShotTag)).toBe(RFC4231_TC2_SHA256);
    expect(await verifyHMAC(DIGEST_ALGORITHMS.sha256, rawKey, oneShotTag, message)).toBe(true);

    using mac = createHMAC(DIGEST_ALGORITHMS.sha256, rawKey);
    expect(mac.byteLength).toBe(32);
    mac.update("what do ya want ").update("for nothing?");
    const streamingTag = await mac.finalize();
    expect(encodeBytes(streamingTag)).toBe(RFC4231_TC2_SHA256);
    expect(mac.disposed).toBe(true);
    expect(() => mac.update("more")).toThrow(TypeError);
  });

  test("supports HMACKey lifecycle, raw/JWK import/export, and stream inputs", async () => {
    using generated = await generateHMACKey(DIGEST_ALGORITHMS.sha512, { isExtractable: true });
    expect(generated.algorithm).toBe(DIGEST_ALGORITHMS.sha512);
    expect(generated.isExtractable).toBe(true);

    const raw = await exportHMACKey(generated);
    const jwk = await exportHMACKeyJWK(generated);

    using fromRaw = await importHMACKey(DIGEST_ALGORITHMS.sha512, raw);
    using fromJWK = await importHMACKeyJWK(DIGEST_ALGORITHMS.sha512, jwk);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0x61, 0x62]));
        controller.enqueue(new Uint8Array([0x63]));
        controller.close();
      },
    });
    const tag = await signHMAC(DIGEST_ALGORITHMS.sha512, fromRaw, stream);
    expect(await verifyHMAC(DIGEST_ALGORITHMS.sha512, fromJWK, tag, "abc")).toBe(true);
    expect(await verifyHMAC(DIGEST_ALGORITHMS.sha512, fromJWK, tag, "abd")).toBe(false);
  });

  test("compares byte arrays in constant time with timingSafeEqual", () => {
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2]))).toBe(false);
  });
});
