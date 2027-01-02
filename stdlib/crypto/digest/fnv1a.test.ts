import {
  createFNV1a64Hasher,
  fnv1a32,
  fnv1a32Sync,
  fnv1a64,
  fnv1a64Sync,
  fnv1a128,
  fnv1a256,
  fnv1a512,
  fnv1a1024,
} from "ttunlov:crypto/digest/fnv1a";
import { encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/digest/fnv1a", () => {
  test("exposes pure-TS metadata on FNV-1a functions", () => {
    expect(fnv1a32.name).toBe("fnv1a-32");
    expect(fnv1a32.byteLength).toBe(4);
    expect(fnv1a32.blockByteLength).toBe(64);
    expect(fnv1a32.isNative).toBe(false);

    expect(fnv1a1024.name).toBe("fnv1a-1024");
    expect(fnv1a1024.byteLength).toBe(128);
    expect(fnv1a1024.blockByteLength).toBe(128);
    expect(fnv1a1024.isNative).toBe(false);
  });

  test("matches RFC 9923 FNV-1a test vectors across 32 through 1024 bits", async () => {
    expect(encodeBytes(await fnv1a32(""))).toBe("811c9dc5");
    expect(encodeBytes(await fnv1a32("a"))).toBe("e40c292c");
    expect(encodeBytes(await fnv1a32("foobar"))).toBe("bf9cf968");

    expect(encodeBytes(await fnv1a64(""))).toBe("cbf29ce484222325");
    expect(encodeBytes(await fnv1a64("a"))).toBe("af63dc4c8601ec8c");
    expect(encodeBytes(await fnv1a64("foobar"))).toBe("85944171f73967e8");

    expect(encodeBytes(await fnv1a128("foobar"))).toBe("343e1662793c64bf6f0d3597ba446f18");
    expect(encodeBytes(await fnv1a256("foobar"))).toBe(
      "b055ea2f306cadad4f0f81c02d3889dc32453dad5ae35b753ba1a91084af3428",
    );
    expect(encodeBytes(await fnv1a512("foobar"))).toBe(
      "b0ec738d9c6fd969d05f0b35f6c0ed53adcacccd8e0000004bf99f58ee4196afb9700e20110830fea5396b76280e47fd022b6e81331ca1a9ced729c364be7788",
    );
    expect(encodeBytes(await fnv1a1024("foobar"))).toBe(
      "00000631175fa7ae643ad08723d312c9fd024adb91f77f6b19587197a22bcdf23727166c4572d0b985d5ae00000000000000000000000000000000000000000000000000000000000000000000000000000000000000004270d11ef418ef08b8a49e1e825e547eb39937f819222f3b7fc92a0e4707900888847a554bacec98b0",
    );

    using streaming64 = createFNV1a64Hasher();
    expect(streaming64.byteLength).toBe(8);
    streaming64.update("foo").update("bar");
    expect(encodeBytes(streaming64.finalize())).toBe("85944171f73967e8");
    expect(streaming64.disposed).toBe(true);
    expect(() => streaming64.update("x")).toThrow(TypeError);
  });

  test("computes synchronous FNV-1a digests", () => {
    expect(encodeBytes(fnv1a32Sync("foobar"))).toBe("bf9cf968");
    expect(encodeBytes(fnv1a64Sync(new Uint8Array([0x61])))).toBe("af63dc4c8601ec8c");
  });
});
