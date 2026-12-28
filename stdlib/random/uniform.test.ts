import { createChaCha12Engine } from "ttunlov:random/chacha12";
import {
  createUniformRandom,
  fillRandomBytes,
  random,
  randomBigInt,
  randomBoolean,
  randomBytes,
  randomFloat,
  randomInteger,
} from "ttunlov:random/uniform";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:random/uniform", () => {
  test("produces reproducible uniform floats, integers, bigints, and booleans when seeded", () => {
    const first = createUniformRandom(createChaCha12Engine({ seed: 12345 }));
    const second = createUniformRandom(createChaCha12Engine({ seed: 12345 }));

    for (let iteration = 0; iteration < 25; iteration += 1) {
      const unitValue = first.random();
      expect(unitValue).toBeGreaterThanOrEqual(0);
      expect(unitValue).toBeLessThan(1);
      expect(unitValue).toBe(second.random());

      const integerValue = first.randomInteger(-10, 10);
      expect(Number.isInteger(integerValue)).toBe(true);
      expect(integerValue).toBeGreaterThanOrEqual(-10);
      expect(integerValue).toBeLessThanOrEqual(10);
      expect(integerValue).toBe(second.randomInteger(-10, 10));

      const floatValue = first.randomFloat(-5, 5);
      expect(floatValue).toBeGreaterThanOrEqual(-5);
      expect(floatValue).toBeLessThan(5);
      expect(floatValue).toBe(second.randomFloat(-5, 5));

      expect(first.randomBoolean(0.3)).toBe(second.randomBoolean(0.3));
    }
  });

  test("honors step, excludeMinimum, and excludeMaximum options", () => {
    const rng = createUniformRandom(createChaCha12Engine({ seed: 99 }));

    for (let iteration = 0; iteration < 40; iteration += 1) {
      const steppedInteger = rng.randomInteger(0, 10, { step: 2 });
      expect(steppedInteger % 2).toBe(0);
      expect(steppedInteger).toBeGreaterThanOrEqual(0);
      expect(steppedInteger).toBeLessThanOrEqual(10);

      const openInteger = rng.randomInteger(0, 2, {
        excludeMinimum: true,
        excludeMaximum: true,
      });
      expect(openInteger).toBe(1);

      const steppedFloat = rng.randomFloat(0, 1, { step: 0.25, excludeMaximum: true });
      expect([0, 0.25, 0.5, 0.75]).toContain(steppedFloat);
    }

    expect(rng.randomFloat(3.5, 3.5)).toBe(3.5);
    expect(rng.randomBoolean(0)).toBe(false);
    expect(rng.randomBoolean(1)).toBe(true);
  });

  test("supports unbiased randomBigInt across ranges larger than 64 bits", () => {
    const rng = createUniformRandom(createChaCha12Engine({ seed: 777 }));
    const lowerBound = 1n << 80n;
    const upperBound = (1n << 80n) + (1n << 70n);

    for (let iteration = 0; iteration < 20; iteration += 1) {
      const sampled = rng.randomBigInt(lowerBound, upperBound, { step: 16n });
      expect(sampled >= lowerBound).toBe(true);
      expect(sampled <= upperBound).toBe(true);
      expect((sampled - lowerBound) % 16n).toBe(0n);
    }
  });

  test("generates randomBytes and supports slice bounds on fillRandomBytes", () => {
    const rng = createUniformRandom(createChaCha12Engine({ seed: 42 }));
    const allocated = rng.randomBytes(16);
    expect(allocated.byteLength).toBe(16);

    const target = new Uint8Array(12);
    const returned = rng.fillRandomBytes(target, 4, 8);
    expect(returned).toBe(target);
    expect(target.slice(0, 4)).toEqual(new Uint8Array(4));
    expect(target.slice(8, 12)).toEqual(new Uint8Array(4));
  });

  test("exposes working top-level default exports and validates invalid bounds", () => {
    const unitValue = random();
    expect(unitValue).toBeGreaterThanOrEqual(0);
    expect(unitValue).toBeLessThan(1);

    const floatValue = randomFloat(10, 20);
    expect(floatValue).toBeGreaterThanOrEqual(10);
    expect(floatValue).toBeLessThan(20);

    const integerValue = randomInteger(1, 6);
    expect(integerValue).toBeGreaterThanOrEqual(1);
    expect(integerValue).toBeLessThanOrEqual(6);

    const bigIntValue = randomBigInt(0n, 100n);
    expect(bigIntValue >= 0n && bigIntValue <= 100n).toBe(true);
    expect(typeof randomBoolean()).toBe("boolean");
    expect(randomBytes(8).byteLength).toBe(8);
    expect(fillRandomBytes(new Uint8Array(8)).byteLength).toBe(8);

    expect(() => randomInteger(5, 1)).toThrow(RangeError);
    expect(() => randomInteger(0, 1, { excludeMinimum: true, excludeMaximum: true })).toThrow(
      RangeError,
    );
    expect(() => randomFloat(5, 1)).toThrow(RangeError);
    expect(() => randomBoolean(-0.1)).toThrow(RangeError);
    expect(() => randomBoolean(1.1)).toThrow(RangeError);
    expect(() => randomBytes(-1)).toThrow(RangeError);
  });
});
