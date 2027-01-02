import { fillRandomBytes, randomBytes } from "ttunlov:crypto/random";
import { encodeBytes } from "ttunlov:encoding/hex";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:crypto/random", () => {
  test("generates zero, standard, and >64KiB random byte buffers", () => {
    expect(randomBytes(0).byteLength).toBe(0);

    const sampleA = randomBytes(32);
    const sampleB = randomBytes(32);
    expect(sampleA.byteLength).toBe(32);
    expect(encodeBytes(sampleA)).not.toBe(encodeBytes(sampleB));

    const large = randomBytes(70_000);
    expect(large.byteLength).toBe(70_000);
    // Confirm chunk past 65,536 bytes is populated (not all zeros).
    let tailNonZero = false;
    for (let index = 65_536; index < large.byteLength; index += 1) {
      if (large[index] !== 0) {
        tailNonZero = true;
        break;
      }
    }
    expect(tailNonZero).toBe(true);
  });

  test("fills TypedArray views in-place while respecting subarray bounds", () => {
    const backing = new Uint8Array(24);
    const middle = backing.subarray(4, 20);
    const returned = fillRandomBytes(middle);
    expect(returned).toBe(middle);

    // Surrounding sentinel bytes must remain untouched.
    expect(backing[0]).toBe(0);
    expect(backing[3]).toBe(0);
    expect(backing[20]).toBe(0);
    expect(backing[23]).toBe(0);

    const uint32View = fillRandomBytes(new Uint32Array(8));
    expect(uint32View.length).toBe(8);
  });

  test("validates arguments for randomBytes and fillRandomBytes", () => {
    expect(() => randomBytes(-1)).toThrow(RangeError);
    expect(() => randomBytes(1.5)).toThrow(RangeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => fillRandomBytes("not a view" as never)).toThrow(TypeError);
  });
});
