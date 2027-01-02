import { createHasher, DIGEST_ALGORITHMS, digest, digestSync } from "ttunlov:crypto/digest";
import { encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const ABC_SHA1 = "a9993e364706816aba3e25717850c26c9cd0d89d";
const ABC_SHA256 = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const ABC_SHA384 =
  "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7";
const ABC_SHA512 =
  "ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f";

describe("ttunlov:crypto/digest", () => {
  test("computes NIST KAT digests for SHA-1, SHA-256, SHA-384, and SHA-512", async () => {
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha1, "abc"))).toBe(ABC_SHA1);
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha256, "abc"))).toBe(ABC_SHA256);
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha384, "abc"))).toBe(ABC_SHA384);
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha512, "abc"))).toBe(ABC_SHA512);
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

    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha256, bytes))).toBe(ABC_SHA256);
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha256, buffer))).toBe(ABC_SHA256);
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha256, blob))).toBe(ABC_SHA256);
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.sha256, stream))).toBe(ABC_SHA256);
  });

  test("streams incrementally with createHasher and supports chaining and disposal", async () => {
    using hasher = createHasher(DIGEST_ALGORITHMS.sha256);
    expect(hasher.algorithm).toBe(DIGEST_ALGORITHMS.sha256);
    expect(hasher.byteLength).toBe(32);
    expect(hasher.disposed).toBe(false);

    hasher
      .update("a")
      .update(new Uint8Array([0x62]))
      .update("")
      .update("c");
    const result = await hasher.finalize();

    expect(encodeBytes(result)).toBe(ABC_SHA256);
    expect(hasher.disposed).toBe(true);
    expect(() => hasher.update("x")).toThrow(TypeError);
    await expect(hasher.finalize()).rejects.toThrow(TypeError);
  });

  test("disposes unused hashers idempotently", () => {
    const hasher = createHasher(DIGEST_ALGORITHMS.sha512);
    expect(hasher.byteLength).toBe(64);
    expect(hasher.disposed).toBe(false);

    hasher[Symbol.dispose]();
    expect(hasher.disposed).toBe(true);
    hasher[Symbol.dispose]();
    expect(() => hasher.update("nope")).toThrow(TypeError);
  });

  test("rejects unsupported digest algorithms with TypeError", async () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => createHasher("unknown-hash" as never)).toThrow(TypeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    await expect(digest("unknown-hash" as never, "abc")).rejects.toThrow(TypeError);
  });

  test("computes RFC 1321 MD5 digests via digest, digestSync, and createHasher", async () => {
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.md5, ""))).toBe(
      "d41d8cd98f00b204e9800998ecf8427e",
    );
    expect(encodeBytes(digestSync(DIGEST_ALGORITHMS.md5, "abc"))).toBe(
      "900150983cd24fb0d6963f7d28e17f72",
    );
    using hasher = createHasher(DIGEST_ALGORITHMS.md5);
    expect(hasher.byteLength).toBe(16);
    hasher.update("a").update("bc");
    expect(encodeBytes(await hasher.finalize())).toBe("900150983cd24fb0d6963f7d28e17f72");
  });

  test("matches RFC 9923 FNV-1a test vectors across 32, 64, 128, 256, 512, and 1024 bits", async () => {
    // Official RFC 9923 Section 8.3 expected digests for "", "a", and "foobar".
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a32, ""))).toBe("811c9dc5");
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a32, "a"))).toBe("e40c292c");
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a32, "foobar"))).toBe("bf9cf968");

    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a64, ""))).toBe("cbf29ce484222325");
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a64, "a"))).toBe("af63dc4c8601ec8c");
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a64, "foobar"))).toBe("85944171f73967e8");

    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a128, "foobar"))).toBe(
      "343e1662793c64bf6f0d3597ba446f18",
    );
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a256, "foobar"))).toBe(
      "b055ea2f306cadad4f0f81c02d3889dc32453dad5ae35b753ba1a91084af3428",
    );
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a512, "foobar"))).toBe(
      "b0ec738d9c6fd969d05f0b35f6c0ed53adcacccd8e0000004bf99f58ee4196afb9700e20110830fea5396b76280e47fd022b6e81331ca1a9ced729c364be7788",
    );
    expect(encodeBytes(await digest(DIGEST_ALGORITHMS.fnv1a1024, "foobar"))).toBe(
      "00000631175fa7ae643ad08723d312c9fd024adb91f77f6b19587197a22bcdf23727166c4572d0b985d5ae00000000000000000000000000000000000000000000000000000000000000000000000000000000000000004270d11ef418ef08b8a49e1e825e547eb39937f819222f3b7fc92a0e4707900888847a554bacec98b0",
    );

    using streaming64 = createHasher(DIGEST_ALGORITHMS.fnv1a64);
    expect(streaming64.byteLength).toBe(8);
    streaming64.update("foo").update("bar");
    expect(encodeBytes(await streaming64.finalize())).toBe("85944171f73967e8");
    expect(streaming64.disposed).toBe(true);
    expect(() => streaming64.update("x")).toThrow(TypeError);
  });

  test("computes synchronous in-memory digests with digestSync", () => {
    expect(encodeBytes(digestSync(DIGEST_ALGORITHMS.sha256, "abc"))).toBe(ABC_SHA256);
    expect(encodeBytes(digestSync(DIGEST_ALGORITHMS.fnv1a32, "foobar"))).toBe("bf9cf968");
    expect(encodeBytes(digestSync(DIGEST_ALGORITHMS.fnv1a64, new Uint8Array([0x61])))).toBe(
      "af63dc4c8601ec8c",
    );
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => digestSync("unknown-hash" as never, "abc")).toThrow(TypeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => digestSync(DIGEST_ALGORITHMS.sha256, 123 as never)).toThrow(TypeError);
  });
});
