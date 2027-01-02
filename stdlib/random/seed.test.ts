import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import { createChaCha12Engine } from "ttunlov:random/chacha12";
import { resolveSeed } from "ttunlov:random/seed";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:random/seed", () => {
  test("resolves numbers, bigints, and numeric strings identically", () => {
    const fromNumber = resolveSeed(42);
    const fromFloat = resolveSeed(42.9);
    const fromBigInt = resolveSeed(42n);
    const fromNumericString = resolveSeed("  42  ");

    expect(fromNumber.byteLength).toBe(32);
    expect(fromNumber[31]).toBe(42);
    expect(fromNumber[0]).toBe(0);
    expect(fromFloat).toEqual(fromNumber);
    expect(fromBigInt).toEqual(fromNumber);
    expect(fromNumericString).toEqual(fromNumber);
  });

  test("normalizes Uint8Array inputs by copying, padding, or hashing", () => {
    const exact = new Uint8Array(32);
    exact[0] = 0xab;
    exact[31] = 0xcd;
    const copied = resolveSeed(exact);
    expect(copied).toEqual(exact);
    exact[0] = 0x00;
    expect(copied[0]).toBe(0xab);

    const short = new Uint8Array([0x12, 0x34]);
    const padded = resolveSeed(short, { byteLength: 8 });
    expect(padded).toEqual(new Uint8Array([0, 0, 0, 0, 0, 0, 0x12, 0x34]));

    const oversized = new Uint8Array(40);
    oversized.fill(0x5a);
    const hashed = resolveSeed(oversized, { byteLength: 16 });
    expect(hashed.byteLength).toBe(16);
    expect(hashed).toEqual(digestSync(DIGEST_ALGORITHMS.fnv1a128, oversized));
  });

  test("hashes arbitrary strings synchronously with FNV-1a and respects custom hash", () => {
    const defaultHashed = resolveSeed("dungeon-level-3");
    expect(defaultHashed.byteLength).toBe(32);
    expect(defaultHashed).toEqual(digestSync(DIGEST_ALGORITHMS.fnv1a256, "dungeon-level-3"));

    const trimmedHashed = resolveSeed("  dungeon-level-3  ");
    expect(trimmedHashed).toEqual(defaultHashed);

    const shaHashed = resolveSeed("dungeon-level-3", {
      byteLength: 32,
      hash: DIGEST_ALGORITHMS.sha256,
    });
    expect(shaHashed).toEqual(digestSync(DIGEST_ALGORITHMS.sha256, "dungeon-level-3"));
  });

  test("resolves Temporal ISO strings and Temporal objects deterministically", () => {
    const fromDateString = resolveSeed("2026-05-01");
    expect(fromDateString.byteLength).toBe(32);

    const fromInstantString = resolveSeed("2026-05-01T00:00:00Z");
    expect(fromInstantString).toEqual(fromDateString);

    if (typeof Temporal !== "undefined") {
      const fromPlainDate = resolveSeed(Temporal.PlainDate.from("2026-05-01"));
      const fromInstant = resolveSeed(Temporal.Instant.from("2026-05-01T00:00:00Z"));
      const fromYearMonth = resolveSeed(Temporal.PlainYearMonth.from("2026-05"));
      expect(fromPlainDate).toEqual(fromDateString);
      expect(fromInstant).toEqual(fromDateString);
      expect(fromYearMonth).toEqual(fromDateString);

      const fromDurationString = resolveSeed("PT1H");
      expect(fromDurationString.byteLength).toBe(32);
    }

    const engineA = createChaCha12Engine({ seed: resolveSeed("2026-05-01") });
    const engineB = createChaCha12Engine({ seed: resolveSeed("2026-05-01") });
    expect(engineA.nextUint64()).toBe(engineB.nextUint64());
  });

  test("rejects invalid byteLength, non-finite numbers, and unsupported types", () => {
    expect(() => resolveSeed(1, { byteLength: 0 })).toThrow(RangeError);
    expect(() => resolveSeed(1, { byteLength: -4 })).toThrow(RangeError);
    expect(() => resolveSeed(1, { byteLength: 1.5 })).toThrow(RangeError);
    expect(() => resolveSeed(Number.NaN)).toThrow(RangeError);
    expect(() => resolveSeed(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    expect(() => resolveSeed({} as unknown as string)).toThrow(TypeError);
  });
});
