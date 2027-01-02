import { createMD5Hasher, md5, md5Sync } from "ttunlov:crypto/digest/md5";
import { encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/digest/md5", () => {
  test("computes RFC 1321 MD5 digests via md5, md5Sync, and createMD5Hasher", async () => {
    expect(md5.name).toBe("md5");
    expect(md5.byteLength).toBe(16);
    expect(md5.blockByteLength).toBe(64);
    expect(md5.isNative).toBe(true);

    expect(encodeBytes(await md5(""))).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(encodeBytes(md5Sync("abc"))).toBe("900150983cd24fb0d6963f7d28e17f72");

    using hasher = createMD5Hasher();
    expect(hasher.byteLength).toBe(16);
    hasher.update("a").update("bc");
    expect(encodeBytes(hasher.finalize())).toBe("900150983cd24fb0d6963f7d28e17f72");
  });
});
