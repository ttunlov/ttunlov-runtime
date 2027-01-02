import {
  createSHA1Hasher,
  createSHA256Hasher,
  createSHA512Hasher,
  sha1,
  sha256,
  sha256Sync,
  sha384,
  sha512,
} from "ttunlov:crypto/digest/sha";
import { encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const ABC_SHA1 = "a9993e364706816aba3e25717850c26c9cd0d89d";
const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const ABC_SHA384 =
  "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7";
const ABC_SHA512 =
  "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f";

describe("ttunlov:crypto/digest/sha", () => {
  test("exposes digest metadata on callable functions", () => {
    expect(sha1.name).toBe("sha-1");
    expect(sha1.byteLength).toBe(20);
    expect(sha1.blockByteLength).toBe(64);
    expect(sha1.isNative).toBe(true);

    expect(sha256.name).toBe("sha-256");
    expect(sha256.byteLength).toBe(32);
    expect(sha256.blockByteLength).toBe(64);
    expect(sha256.isNative).toBe(true);

    expect(sha384.name).toBe("sha-384");
    expect(sha384.byteLength).toBe(48);
    expect(sha384.blockByteLength).toBe(128);
    expect(sha384.isNative).toBe(true);

    expect(sha512.name).toBe("sha-512");
    expect(sha512.byteLength).toBe(64);
    expect(sha512.blockByteLength).toBe(128);
    expect(sha512.isNative).toBe(true);
  });

  test("computes NIST KAT digests for SHA-1, SHA-256, SHA-384, and SHA-512", async () => {
    expect(encodeBytes(await sha1("abc"))).toBe(ABC_SHA1);
    expect(encodeBytes(await sha256("abc"))).toBe(ABC_SHA256);
    expect(encodeBytes(await sha384("abc"))).toBe(ABC_SHA384);
    expect(encodeBytes(await sha512("abc"))).toBe(ABC_SHA512);
  });

  test("hashes Uint8Array, ArrayBuffer, Blob, and ReadableStream inputs identically", async () => {
    const bytes = new Uint8Array([0x61, 0x62, 0x63]);
    const buffer = bytes.buffer.slice(0);
    const blob = new Blob([bytes]);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([0x61]));
        controller.enqueue(new Uint8Array([0x62, 0x63]));
        controller.close();
      },
    });

    expect(encodeBytes(await sha256(bytes))).toBe(ABC_SHA256);
    expect(encodeBytes(await sha256(buffer))).toBe(ABC_SHA256);
    expect(encodeBytes(await sha256(blob))).toBe(ABC_SHA256);
    expect(encodeBytes(await sha256(stream))).toBe(ABC_SHA256);
  });

  test("streams incrementally with synchronous finalize and disposal guards", () => {
    using hasher = createSHA256Hasher();
    expect(hasher.byteLength).toBe(32);
    expect(hasher.disposed).toBe(false);

    hasher
      .update("a")
      .update(new Uint8Array([0x62]))
      .update("")
      .update("c");
    const result = hasher.finalize();

    expect(encodeBytes(result)).toBe(ABC_SHA256);
    expect(hasher.disposed).toBe(true);
    expect(() => hasher.update("x")).toThrow(TypeError);
    expect(() => hasher.finalize()).toThrow(TypeError);
  });

  test("disposes unused hashers idempotently", () => {
    const hasher = createSHA512Hasher();
    expect(hasher.byteLength).toBe(64);
    expect(hasher.disposed).toBe(false);

    hasher[Symbol.dispose]();
    expect(hasher.disposed).toBe(true);
    hasher[Symbol.dispose]();
    expect(() => hasher.update("nope")).toThrow(TypeError);

    using sha1Hasher = createSHA1Hasher();
    sha1Hasher.update("abc");
    expect(encodeBytes(sha1Hasher.finalize())).toBe(ABC_SHA1);
  });

  test("computes synchronous in-memory digests and rejects invalid inputs", () => {
    expect(encodeBytes(sha256Sync("abc"))).toBe(ABC_SHA256);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => sha256Sync(123 as never)).toThrow(TypeError);
  });
});
