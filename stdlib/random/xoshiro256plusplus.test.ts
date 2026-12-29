import { createXoshiro256PlusPlusEngine } from "ttunlov:random/xoshiro256plusplus";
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

describe("ttunlov:random/xoshiro256plusplus", () => {
  test("matches xoshiro256++ 1.0 reference transition on known state", () => {
    const initialState = lanesToBytes([1n, 2n, 3n, 4n]);
    const engine = createXoshiro256PlusPlusEngine({ state: initialState });
    expect(engine.algorithm).toBe("xoshiro256++");
    expect(engine.seedByteLength).toBe(32);
    expect(engine.stateByteLength).toBe(32);

    // Step 1: rotl(1 + 4, 23) + 1 = (5 << 23) + 1 = 0x2800001
    expect(engine.nextUint64()).toBe(0x0280_0001n);
    // Step 2: rotl(7 + (6 << 45), 23) + 7 = 0x3800067
    expect(engine.nextUint64()).toBe(0x0380_0067n);
  });

  test("expands numeric seeds via SplitMix64, including seed 0, and supports clone/fork/state", () => {
    const engine = createXoshiro256PlusPlusEngine({ seed: 0 });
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
    const engine = createXoshiro256PlusPlusEngine({ seed: 12345n });
    const oddBytes = engine.fillBytes(new Uint8Array(19));
    expect(oddBytes.byteLength).toBe(19);
    expect(engine.nextUint32()).toBeGreaterThanOrEqual(0);

    expect(() => createXoshiro256PlusPlusEngine({ seed: new Uint8Array(32) })).toThrow(RangeError);
    expect(() => createXoshiro256PlusPlusEngine({ state: new Uint8Array(32) })).toThrow(RangeError);
    expect(() => createXoshiro256PlusPlusEngine({ seed: 1, state: new Uint8Array(32) })).toThrow(
      TypeError,
    );
  });
});
