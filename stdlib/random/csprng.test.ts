import { encodeBytes } from "ttunlov:encoding/hex";
import { createCSPRNGEngine } from "ttunlov:random/csprng";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:random/csprng", () => {
  test("produces uint32, uint64, and byte arrays across buffer refills", () => {
    const engine = createCSPRNGEngine();
    expect(engine.algorithm).toBe("csprng");

    const wordA = engine.nextUint32();
    const wordB = engine.nextUint32();
    expect(wordA).toBeGreaterThanOrEqual(0);
    expect(wordA).toBeLessThanOrEqual(0xffff_ffff);
    expect(wordA).not.toBe(wordB);

    const bigA = engine.nextUint64();
    const bigB = engine.nextUint64();
    expect(bigA).not.toBe(bigB);

    // Exhaust past the 4 KiB internal buffer to verify refill works cleanly.
    for (let index = 0; index < 600; index += 1) {
      engine.nextUint64();
    }

    const bytesA = engine.fillBytes(new Uint8Array(32));
    const bytesB = engine.fillBytes(new Uint8Array(32));
    expect(bytesA.byteLength).toBe(32);
    expect(encodeBytes(bytesA)).not.toBe(encodeBytes(bytesB));
  });
});
