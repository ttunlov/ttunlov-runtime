import {
  clamp,
  clampInt16,
  clampInt32,
  clampInt8,
  clampUint16,
  clampUint32,
  clampUint8,
} from "ttunlov:math/clamp";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:math/clamp", () => {
  test("clamp bounds numeric values, preserves NaN, and throws on reversed bounds", () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(42, 0, 10)).toBe(10);
    expect(clamp(0, 0, 0)).toBe(0);
    expect(clamp(Number.NEGATIVE_INFINITY, -5, 5)).toBe(-5);
    expect(clamp(Number.POSITIVE_INFINITY, -5, 5)).toBe(5);
    expect(Number.isNaN(clamp(Number.NaN, 0, 10))).toBe(true);
    expect(() => clamp(5, 10, 0)).toThrow(RangeError);
  });

  test("signed integer clamp wrappers round, bound, and map non-finite inputs to 0", () => {
    expect(clampInt8(-200)).toBe(-128);
    expect(clampInt8(200)).toBe(127);
    expect(clampInt8(12.6)).toBe(13);
    expect(clampInt8(Number.NaN)).toBe(0);
    expect(clampInt8(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampInt8(Number.NEGATIVE_INFINITY)).toBe(0);

    expect(clampInt16(-40_000)).toBe(-32_768);
    expect(clampInt16(40_000)).toBe(32_767);
    expect(clampInt16(-3.6)).toBe(-4);
    expect(clampInt16(Number.NaN)).toBe(0);
    expect(clampInt16(Number.POSITIVE_INFINITY)).toBe(0);

    expect(clampInt32(-3_000_000_000)).toBe(-2_147_483_648);
    expect(clampInt32(3_000_000_000)).toBe(2_147_483_647);
    expect(clampInt32(42.4)).toBe(42);
    expect(clampInt32(Number.NaN)).toBe(0);
    expect(clampInt32(Number.NEGATIVE_INFINITY)).toBe(0);
  });

  test("unsigned integer clamp wrappers round, bound, and map non-finite inputs to 0", () => {
    expect(clampUint8(-1)).toBe(0);
    expect(clampUint8(300)).toBe(255);
    expect(clampUint8(10.5)).toBe(11);
    expect(clampUint8(Number.NaN)).toBe(0);
    expect(clampUint8(Number.POSITIVE_INFINITY)).toBe(0);

    expect(clampUint16(-10)).toBe(0);
    expect(clampUint16(70_000)).toBe(65_535);
    expect(clampUint16(99.4)).toBe(99);
    expect(clampUint16(Number.NaN)).toBe(0);
    expect(clampUint16(Number.NEGATIVE_INFINITY)).toBe(0);

    expect(clampUint32(-5)).toBe(0);
    expect(clampUint32(5_000_000_000)).toBe(4_294_967_295);
    expect(clampUint32(123.7)).toBe(124);
    expect(clampUint32(Number.NaN)).toBe(0);
    expect(clampUint32(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
