import type { DigestFunction } from "ttunlov:crypto/digest/types";
import { fnv1a256, fnv1a256Sync } from "ttunlov:crypto/digest/fnv1a";
import { sha256, sha512 } from "ttunlov:crypto/digest/sha";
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

function asNonNativeDigest(digest: DigestFunction): DigestFunction {
  const wrapped = (input: Parameters<DigestFunction>[0]): Promise<Uint8Array> => digest(input);
  Object.defineProperty(wrapped, "name", { value: digest.name, configurable: true });
  Object.defineProperty(wrapped, "byteLength", { value: digest.byteLength, enumerable: true });
  Object.defineProperty(wrapped, "blockByteLength", {
    value: digest.blockByteLength,
    enumerable: true,
  });
  Object.defineProperty(wrapped, "isNative", { value: false, enumerable: true });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- test helper attaches callable DigestFunction metadata via Object.defineProperty
  return wrapped as DigestFunction;
}

describe("ttunlov:crypto/message-authentication", () => {
  test("matches RFC 4231 HMAC-SHA-256 test vector for one-shot and synchronous streaming", async () => {
    const rawKey = new TextEncoder().encode("Jefe");
    const message = "what do ya want for nothing?";

    const oneShotTag = await signHMAC(sha256, rawKey, message);
    expect(encodeBytes(oneShotTag)).toBe(RFC4231_TC2_SHA256);
    expect(await verifyHMAC(sha256, rawKey, oneShotTag, message)).toBe(true);

    using mac = createHMAC(sha256, rawKey);
    expect(mac.byteLength).toBe(32);
    mac.update("what do ya want ").update("for nothing?");
    const streamingTag = mac.finalize();
    expect(encodeBytes(streamingTag)).toBe(RFC4231_TC2_SHA256);
    expect(mac.disposed).toBe(true);
    expect(() => mac.update("more")).toThrow(TypeError);
    expect(() => mac.finalize()).toThrow(TypeError);
  });

  test("pure-TS RFC 2104 HMAC matches native SHA-256 and supports non-native digests like FNV-1a", async () => {
    const rawKey = new TextEncoder().encode("Jefe");
    const message = "what do ya want for nothing?";
    const nonNativeSHA256 = asNonNativeDigest(sha256);

    const pureTSTag = await signHMAC(nonNativeSHA256, rawKey, message);
    expect(encodeBytes(pureTSTag)).toBe(RFC4231_TC2_SHA256);

    // Key longer than blockByteLength (64 bytes) exercises RFC 2104 key hashing branch.
    const longKey = new Uint8Array(131).fill(0xaa);
    const nativeLongTag = await signHMAC(sha256, longKey, "Test Using Larger Than Block-Size Key");
    const pureTSLongTag = await signHMAC(
      nonNativeSHA256,
      longKey,
      "Test Using Larger Than Block-Size Key",
    );
    expect(encodeBytes(pureTSLongTag)).toBe(encodeBytes(nativeLongTag));

    // Pure-TS FNV-1a works in signHMAC, verifyHMAC, and sync createHMAC.
    const fnvTag = await signHMAC(fnv1a256, rawKey, message);
    expect(fnvTag.byteLength).toBe(32);
    expect(await verifyHMAC(fnv1a256, rawKey, fnvTag, message)).toBe(true);

    using fnvMac = createHMAC(fnv1a256Sync, rawKey);
    fnvMac.update("what do ya want ").update("for nothing?");
    expect(encodeBytes(fnvMac.finalize())).toBe(encodeBytes(fnvTag));
  });

  test("supports HMACKey lifecycle, raw/JWK import/export, and stream inputs", async () => {
    using generated = await generateHMACKey(sha512, { isExtractable: true });
    expect(generated.hash).toBe(sha512);
    expect(generated.isExtractable).toBe(true);

    const raw = await exportHMACKey(generated);
    const jwk = await exportHMACKeyJWK(generated);

    using fromRaw = await importHMACKey(sha512, raw);
    using fromJWK = await importHMACKeyJWK(sha512, jwk);

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0x61, 0x62]));
        controller.enqueue(new Uint8Array([0x63]));
        controller.close();
      },
    });
    const tag = await signHMAC(sha512, fromRaw, stream);
    expect(await verifyHMAC(sha512, fromJWK, tag, "abc")).toBe(true);
    expect(await verifyHMAC(sha512, fromJWK, tag, "abd")).toBe(false);
  });

  test("compares byte arrays in constant time with timingSafeEqual", () => {
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2]))).toBe(false);
  });
});
