import { createXorshift128PlusEngine } from "ttunlov:random/xorshift128plus";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function lanesToBytes(lanes: readonly bigint[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(lanes.length * 8);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < lanes.length; index += 1) {
    view.setBigUint64(index * 8, lanes[index] ?? 0n, true);
  }
  return bytes;
}

describe("ttunlov:random/xorshift128plus", () => {
  test("matches Vigna xorshift128+ reference transition on known state", () => {
    const initialState = lanesToBytes([1n, 2n]);
    const engine = createXorshift128PlusEngine({ state: initialState });
    expect(engine.algorithm).toBe("xorshift128+");
    expect(engine.seedByteLength).toBe(16);
    expect(engine.stateByteLength).toBe(16);

    // Step 1: result = 2 + 1 = 3; next state = [2, 0x800023]
    expect(engine.nextUint64()).toBe(3n);
    // Step 2: result = 0x800023 + 2 = 0x800025
    expect(engine.nextUint64()).toBe(0x0080_0025n);
  });

  test("expands numeric seeds via SplitMix64, including seed 0, and supports clone/fork/state", () => {
    const engine = createXorshift128PlusEngine({ seed: 0 });
    const first = engine.nextUint64();
    expect(first).not.toBe(0n);

    const snapshot = engine.getState();
    const cloned = engine.clone();
    const nextFromParent = engine.nextUint64();
    expect(cloned.nextUint64()).toBe(nextFromParent);

    const child = engine.fork();
    expect(child.nextUint64()).not.toBe(engine.nextUint64());

    engine.setState(snapshot);
    expect(engine.nextUint64()).toBe(nextFromParent);
  });

  test("fills arbitrary byte lengths and rejects all-zero states", () => {
    const engine = createXorshift128PlusEngine({ seed: 999n });
    const bytes = engine.fillBytes(new Uint8Array(13));
    expect(bytes.byteLength).toBe(13);
    expect(engine.nextUint32()).toBeGreaterThanOrEqual(0);

    expect(() => createXorshift128PlusEngine({ seed: new Uint8Array(16) })).toThrow(RangeError);
    expect(() => createXorshift128PlusEngine({ state: new Uint8Array(16) })).toThrow(RangeError);
    expect(() => createXorshift128PlusEngine({ seed: 1, state: new Uint8Array(16) })).toThrow(
      TypeError,
    );
  });
});
