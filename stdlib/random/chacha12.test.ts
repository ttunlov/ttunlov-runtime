import { createChaCha12Engine } from "ttunlov:random/chacha12";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// Expected values from `reference-materials/random/rand/src/rngs/std.rs`
// (draft-strombergson-chacha-test-vectors-01, 256-bit zero key, zero IV, 12 rounds).
const STROMBERGSON_CHACHA12_ZERO_KEY_U128: readonly bigint[] = [
  0xd583265f12ce1f8153f955076a9af49bn,
  0x5f15ae2ea589007e1474e049bbc32904n,
  0x798cfaac3428e82cc0e37ad279f86405n,
  0xbe2613412fe80b611969dea02c9f623an,
  0x3d17e08c3371fc86fe743e204188d50bn,
  0xb489c04c21851515cccbbd19b7eb28c6n,
  0x43c88c1b97b802c611f14ca1cd8d2542n,
  0x1693e617b0a64427c0515190ca461ee9n,
];

describe("ttunlov:random/chacha12", () => {
  test("matches Strombergson ChaCha12 test vectors (all-zero 32-byte key)", () => {
    const engine = createChaCha12Engine({ seed: new Uint8Array(32) });
    expect(engine.algorithm).toBe("chacha12");
    expect(engine.seedByteLength).toBe(32);
    expect(engine.stateByteLength).toBe(112);

    const bytes = engine.fillBytes(new Uint8Array(128));
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < STROMBERGSON_CHACHA12_ZERO_KEY_U128.length; index += 1) {
      const low = view.getBigUint64(index * 16, true);
      const high = view.getBigUint64(index * 16 + 8, true);
      const actual = low | (high << 64n);
      expect(actual).toBe(STROMBERGSON_CHACHA12_ZERO_KEY_U128[index]);
    }
  });

  test("matches rand::rngs::StdRng (ChaCha12Rng) construction and fork vectors", () => {
    const seed = new Uint8Array([
      1, 0, 0, 0, 23, 0, 0, 0, 200, 1, 0, 0, 210, 30, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0,
    ]);
    const parent = createChaCha12Engine({ seed });
    expect(parent.nextUint64()).toBe(10719222850664546238n);

    const child = parent.fork();
    expect(child.nextUint64()).toBe(14064965282130556830n);
  });

  test("supports state serialization, restoration, cloning, and numeric seeds", () => {
    const engine = createChaCha12Engine({ seed: 42 });
    engine.nextUint32();
    engine.nextUint32();
    const snapshot = engine.getState();
    expect(snapshot.byteLength).toBe(112);

    const cloned = engine.clone();
    const restored = createChaCha12Engine({ state: snapshot });
    const first = engine.nextUint64();
    expect(cloned.nextUint64()).toBe(first);
    expect(restored.nextUint64()).toBe(first);

    engine.setState(snapshot);
    expect(engine.nextUint64()).toBe(first);
  });

  test("auto-seeds and rejects invalid options", () => {
    const autoA = createChaCha12Engine();
    const autoB = createChaCha12Engine();
    expect(autoA.nextUint64()).not.toBe(autoB.nextUint64());

    expect(() => createChaCha12Engine({ seed: 1, state: new Uint8Array(112) })).toThrow(TypeError);
    expect(() => createChaCha12Engine({ seed: new Uint8Array(33) })).toThrow(RangeError);
    expect(() => createChaCha12Engine({ state: new Uint8Array(16) })).toThrow(RangeError);
  });
});
