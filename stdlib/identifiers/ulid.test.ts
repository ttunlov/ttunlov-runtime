import type { RandomEngine } from "ttunlov:random/types";
import {
  MAX_ULID,
  NIL_ULID,
  compareULID,
  convertULIDToUUID,
  convertUUIDToULID,
  createULIDGenerator,
  formatULID,
  inspectULID,
  isULID,
  parseULID,
  ulid,
  ulidBytes,
} from "ttunlov:identifiers/ulid";
import { MAX_UUID, NIL_UUID } from "ttunlov:identifiers/uuid";
import { createChaCha12Engine } from "ttunlov:random/chacha12";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:identifiers/ulid", () => {
  test("encodes, parses, inspects, and converts Nil, Max, and canonical ULIDs", () => {
    expect(isULID(NIL_ULID)).toBe(true);
    expect(isULID(MAX_ULID)).toBe(true);
    expect(isULID("01ARZ3NDEKTSV4RRFFQ69G5FAV")).toBe(true);
    expect(isULID("01arz3ndektsv4rrffq69g5fav")).toBe(true);
    expect(isULID("80000000000000000000000000")).toBe(false);
    expect(isULID("01ARZ3NDEKTSV4RRFFQ69G5FAI")).toBe(false);
    expect(isULID("too-short")).toBe(false);

    expect(formatULID(parseULID(NIL_ULID))).toBe(NIL_ULID);
    expect(formatULID(parseULID(MAX_ULID))).toBe(MAX_ULID);
    expect(convertULIDToUUID(NIL_ULID)).toBe(NIL_UUID);
    expect(convertULIDToUUID(MAX_ULID)).toBe(MAX_UUID);
    expect(convertUUIDToULID(NIL_UUID)).toBe(NIL_ULID);
    expect(convertUUIDToULID(MAX_UUID)).toBe(MAX_ULID);

    expect(inspectULID(NIL_ULID)).toEqual({
      isNil: true,
      isMax: false,
      timestampMilliseconds: 0,
    });
    expect(inspectULID(MAX_ULID)).toEqual({
      isNil: false,
      isMax: true,
      timestampMilliseconds: 281_474_976_710_655,
    });
    expect(compareULID(NIL_ULID, MAX_ULID)).toBe(-1);
    expect(compareULID(MAX_ULID, NIL_ULID)).toBe(1);
    expect(compareULID(NIL_ULID, NIL_ULID)).toBe(0);
  });

  test("enforces same-millisecond 80-bit monotonicity and throws on overflow", () => {
    const fixedTimestamp = 1_700_000_000_000;
    const generatorA = createULIDGenerator({ engine: createChaCha12Engine({ seed: 7 }) });
    const generatorB = createULIDGenerator({ engine: createChaCha12Engine({ seed: 7 }) });

    const first = generatorA.generate({ timestamp: fixedTimestamp });
    const second = generatorA.generate({ timestamp: fixedTimestamp });
    const third = generatorA.generate({ timestamp: fixedTimestamp });
    expect(first).toBe(generatorB.generate({ timestamp: fixedTimestamp }));
    expect(compareULID(first, second)).toBe(-1);
    expect(compareULID(second, third)).toBe(-1);
    expect(inspectULID(first).timestampMilliseconds).toBe(fixedTimestamp);
    expect(inspectULID(second).timestampMilliseconds).toBe(fixedTimestamp);

    // Exhaust 80-bit random payload (all 0xff) and confirm next same-ms call throws RangeError.
    const maxEngine: RandomEngine = {
      algorithm: "constant-ff",
      nextUint32: () => 0xffff_ffff,
      nextUint64: () => 0xffff_ffff_ffff_ffffn,
      fillBytes(target: Uint8Array): Uint8Array {
        target.fill(0xff);
        return target;
      },
    };
    const overflowGenerator = createULIDGenerator({ engine: maxEngine, monotonic: true });
    const saturated = overflowGenerator.generate({ timestamp: fixedTimestamp });
    expect(saturated.endsWith("ZZZZZZZZZZZZZZZZ")).toBe(true);
    expect(() => overflowGenerator.generate({ timestamp: fixedTimestamp })).toThrow(RangeError);
  });

  test("exposes working top-level defaults and rejects malformed or overflowing inputs", () => {
    const generated = ulid();
    expect(isULID(generated)).toBe(true);
    expect(ulidBytes().byteLength).toBe(16);

    const roundTrippedUUID = convertULIDToUUID(generated);
    expect(convertUUIDToULID(roundTrippedUUID)).toBe(generated);

    expect(() => parseULID("80000000000000000000000000")).toThrow(SyntaxError);
    expect(() => parseULID("01ARZ3NDEKTSV4RRFFQ69G5FAU")).toThrow(SyntaxError);
    expect(() => ulid({ timestamp: -1 })).toThrow(RangeError);
    expect(() => ulid({ timestamp: 281_474_976_710_656 })).toThrow(RangeError);
  });
});
