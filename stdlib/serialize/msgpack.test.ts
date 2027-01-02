import type { MsgPackExtension } from "ttunlov:serialize/msgpack";
import { createExtension, decode, encode, isExtension } from "ttunlov:serialize/msgpack";
import { isPlainRecord } from "ttunlov:shared/values";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("MsgPack createExtension and isExtension", () => {
  test("creates frozen extension values with copied payload bytes", () => {
    const original = new Uint8Array([1, 2, 3]);
    const extension: MsgPackExtension = createExtension(10, original);
    original[0] = 99;

    expect(isExtension(extension)).toBe(true);
    expect(extension.type).toBe(10);
    expect(Array.from(extension.data)).toEqual([1, 2, 3]);
    expect(Object.isFrozen(extension)).toBe(true);
  });

  test("accepts boundary signed 8-bit type codes -128 and 127", () => {
    expect(createExtension(-128, new Uint8Array([0])).type).toBe(-128);
    expect(createExtension(127, new Uint8Array([0])).type).toBe(127);
    expect(createExtension(-1, new Uint8Array([0, 0, 0, 0])).type).toBe(-1);
  });

  test("rejects out-of-range or non-integer extension types", () => {
    assertThrows(() => createExtension(-129, new Uint8Array(0)), RangeError);
    assertThrows(() => createExtension(128, new Uint8Array(0)), RangeError);
    assertThrows(() => createExtension(1.5, new Uint8Array(0)), RangeError);
    assertThrows(() => createExtension(Number.NaN, new Uint8Array(0)), RangeError);
  });

  test("returns false for non-branded objects and primitives", () => {
    expect(isExtension({ type: 1, data: new Uint8Array(0) })).toBe(false);
    expect(isExtension(null)).toBe(false);
    expect(isExtension(undefined)).toBe(false);
    expect(isExtension("extension")).toBe(false);
  });
});

describe("MsgPack encode and decode round-trips", () => {
  test("round-trips null, booleans, and integers across all fixint and width boundaries", () => {
    const samples: readonly unknown[] = [
      null,
      false,
      true,
      0,
      127,
      128,
      0xff,
      0x100,
      0xffff,
      0x10000,
      0xffffffff,
      0x100000000,
      Number.MAX_SAFE_INTEGER,
      -1,
      -32,
      -33,
      -128,
      -129,
      -32768,
      -32769,
      -2147483648,
      -2147483649,
      Number.MIN_SAFE_INTEGER,
    ];
    for (const sample of samples) {
      expect(decode(encode(sample))).toEqual(sample);
    }
  });

  test("round-trips floats including negative zero, NaN, and infinities", () => {
    expect(Object.is(decode(encode(-0)), -0)).toBe(true);
    expect(decode(encode(Math.E))).toBe(Math.E);
    expect(decode(encode(Number.NaN))).toBeNaN();
    expect(decode(encode(Number.POSITIVE_INFINITY))).toBe(Number.POSITIVE_INFINITY);
    expect(decode(encode(Number.NEGATIVE_INFINITY))).toBe(Number.NEGATIVE_INFINITY);
  });

  test("round-trips strings across fixstr, str8, and str16 lengths with unicode", () => {
    expect(decode(encode(""))).toBe("");
    expect(decode(encode("héllo 🌍 日本語"))).toBe("héllo 🌍 日本語");
    expect(decode(encode("a".repeat(40)))).toBe("a".repeat(40));
    expect(decode(encode("b".repeat(300)))).toBe("b".repeat(300));
  });

  test("round-trips binary buffers across bin8 and bin16 lengths", () => {
    const small = new Uint8Array([0, 127, 128, 255]);
    const decodedSmall = decode(encode(small));
    expect(decodedSmall).toBeInstanceOf(Uint8Array);
    if (decodedSmall instanceof Uint8Array) {
      expect(Array.from(decodedSmall)).toEqual([0, 127, 128, 255]);
    }

    const backingBuffer = new ArrayBuffer(2);
    new Uint8Array(backingBuffer).set([4, 5]);
    const decodedBuffer = decode(encode(backingBuffer));
    expect(decodedBuffer).toBeInstanceOf(Uint8Array);
    if (decodedBuffer instanceof Uint8Array) {
      expect(Array.from(decodedBuffer)).toEqual([4, 5]);
    }

    const medium = new Uint8Array(300);
    medium.fill(0xab);
    const decodedMedium = decode(encode(medium));
    expect(decodedMedium).toBeInstanceOf(Uint8Array);
    if (decodedMedium instanceof Uint8Array) {
      expect(decodedMedium.byteLength).toBe(300);
      expect(decodedMedium[0]).toBe(0xab);
      expect(decodedMedium[299]).toBe(0xab);
    }
  });

  test("round-trips extensions across fixext (1,2,4,8,16) and variable ext (0,3,300)", () => {
    const sizes = [0, 1, 2, 3, 4, 8, 16, 300];
    for (const size of sizes) {
      const payload = new Uint8Array(size);
      for (let index = 0; index < size; index += 1) {
        payload[index] = index & 0xff;
      }
      const extension = createExtension(size % 2 === 0 ? 7 : -7, payload);
      const decoded = decode(encode(extension));
      expect(isExtension(decoded)).toBe(true);
      if (isExtension(decoded)) {
        expect(decoded.type).toBe(extension.type);
        expect(Array.from(decoded.data)).toEqual(Array.from(payload));
      }
    }
  });

  test("round-trips arrays and maps across fix and 16-bit header sizes", () => {
    const largeArray = Array.from({ length: 20 }, (_unused, index) => index);
    expect(decode(encode(largeArray))).toEqual(largeArray);

    const largeMap: Record<string, number> = {};
    for (let index = 0; index < 20; index += 1) {
      largeMap[`key_${index}`] = index;
    }
    expect(decode(encode(largeMap))).toEqual(largeMap);
  });

  test("supports toJSON, replacer function, replacer allowlist, and reviver", () => {
    const record = {
      name: "item",
      hidden: "omit",
      custom: {
        toJSON(): string {
          return "converted";
        },
      },
      extra: createExtension(10, new Uint8Array([1, 2])),
    };

    expect(decode(encode(record, ["name", "custom"]))).toEqual({
      name: "item",
      custom: "converted",
    });

    const filtered = decode(
      encode({ count: 3, drop: undefined }, (key, currentValue) =>
        key === "count" ? Number(currentValue) * 4 : currentValue,
      ),
    );
    expect(filtered).toEqual({ count: 12 });

    const revived = decode(
      encode({ ext: createExtension(5, new Uint8Array([42])), bye: 1 }),
      (key, currentValue) => {
        let revivedValue: unknown = currentValue;
        if (key === "bye") {
          revivedValue = undefined;
        } else if (isExtension(currentValue) && currentValue.type === 5) {
          revivedValue = `ext:${currentValue.data[0] ?? 0}`;
        }
        return revivedValue;
      },
    );
    expect(revived).toEqual({ ext: "ext:42" });
  });

  test("converts omitted array elements to null and preserves own __proto__ keys", () => {
    expect(decode(encode([1, undefined, () => "x", Symbol("s"), 2]))).toEqual([
      1,
      null,
      null,
      null,
      2,
    ]);

    const source: Record<string, unknown> = {};
    Object.defineProperty(source, "__proto__", {
      configurable: true,
      enumerable: true,
      value: { safe: true },
      writable: true,
    });
    const decoded = decode(encode(source));
    expect(isPlainRecord(decoded)).toBe(true);
    if (isPlainRecord(decoded)) {
      expect(Object.hasOwn(decoded, "__proto__")).toBe(true);
      expect(Object.getOwnPropertyDescriptor(decoded, "__proto__")?.value).toEqual({ safe: true });
    }
    expect(({} as Readonly<Record<string, unknown>>)["safe"]).toBeUndefined();
  });
});

describe("MsgPack special wire decoding and errors", () => {
  test("decodes float32 and coerces scalar map keys to strings", () => {
    // float32 1.5 => 0xca 0x3f 0xc0 0x00 0x00
    expect(decode(new Uint8Array([0xca, 0x3f, 0xc0, 0x00, 0x00]))).toBe(1.5);

    // fixmap(3): 1 -> "one", true -> "yes", null -> "empty"
    const bytes = new Uint8Array([
      0x83, 0x01, 0xa3, 0x6f, 0x6e, 0x65, 0xc3, 0xa3, 0x79, 0x65, 0x73, 0xc0, 0xa5, 0x65, 0x6d,
      0x70, 0x74, 0x79,
    ]);
    expect(decode(bytes)).toEqual({
      "1": "one",
      true: "yes",
      null: "empty",
    });
  });

  test("throws TypeError for undefined root, BigInt without replacer, and circular structures", () => {
    assertThrows(() => encode(undefined), TypeError);
    assertThrows(() => encode(100n), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => encode(circular), TypeError);
  });

  test("throws SyntaxError for empty buffer, reserved 0xc1, truncated bytes, and trailing bytes", () => {
    assertThrows(() => decode(new Uint8Array(0)), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0xc1])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0xa3, 0x61])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0x01, 0x02])), SyntaxError);
  });

  test("throws SyntaxError for invalid UTF-8, unsafe 64-bit integers, non-scalar map keys, and deep nesting", () => {
    assertThrows(() => decode(new Uint8Array([0xa2, 0xc3, 0x28])), SyntaxError);
    // uint64 2^64 - 1
    assertThrows(
      () => decode(new Uint8Array([0xcf, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])),
      SyntaxError,
    );
    // int64 below MIN_SAFE_INTEGER
    assertThrows(
      () => decode(new Uint8Array([0xd3, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])),
      SyntaxError,
    );
    // map with array key
    assertThrows(
      () => decode(new Uint8Array([0x81, 0x91, 0x01, 0xa3, 0x62, 0x61, 0x64])),
      SyntaxError,
    );
    // nesting depth > 256
    const nested = new Uint8Array(261);
    nested.fill(0x91, 0, 260);
    nested[260] = 0x00;
    assertThrows(() => decode(nested), SyntaxError);
  });
});
