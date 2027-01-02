import type { CBORTag } from "ttunlov:serialize/cbor";
import { createTag, decode, encode, isTag } from "ttunlov:serialize/cbor";
import { isPlainRecord } from "ttunlov:shared/values";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("CBOR createTag and isTag", () => {
  test("creates frozen tagged values recognized by isTag", () => {
    const tagged: CBORTag = createTag(0, "2026-12-22T02:00:00Z");
    expect(isTag(tagged)).toBe(true);
    expect(tagged.tag).toBe(0);
    expect(tagged.value).toBe("2026-12-22T02:00:00Z");
    expect(Object.isFrozen(tagged)).toBe(true);
  });

  test("rejects negative, fractional, non-finite, and unsafe tag numbers", () => {
    assertThrows(() => createTag(-1, "invalid"), RangeError);
    assertThrows(() => createTag(1.5, "invalid"), RangeError);
    assertThrows(() => createTag(Number.POSITIVE_INFINITY, "invalid"), RangeError);
    assertThrows(() => createTag(Number.NaN, "invalid"), RangeError);
    assertThrows(() => createTag(Number.MAX_SAFE_INTEGER + 1, "invalid"), RangeError);
  });

  test("returns false for non-branded plain objects and primitives", () => {
    expect(isTag({ tag: 0, value: "spoof" })).toBe(false);
    expect(isTag(null)).toBe(false);
    expect(isTag(undefined)).toBe(false);
    expect(isTag(42)).toBe(false);
    expect(isTag("tag")).toBe(false);
  });
});

describe("CBOR encode and decode round-trips", () => {
  test("round-trips null, booleans, and integers across all argument widths", () => {
    const samples: readonly unknown[] = [
      null,
      false,
      true,
      0,
      23,
      24,
      0xff,
      0x100,
      0xffff,
      0x10000,
      0xffffffff,
      0x100000000,
      Number.MAX_SAFE_INTEGER,
      -1,
      -24,
      -25,
      -256,
      -257,
      -65536,
      -65537,
      -4294967296,
      -4294967297,
      Number.MIN_SAFE_INTEGER,
    ];
    for (const sample of samples) {
      expect(decode(encode(sample))).toEqual(sample);
    }
  });

  test("round-trips floating-point numbers including negative zero, NaN, and infinities", () => {
    expect(Object.is(decode(encode(-0)), -0)).toBe(true);
    expect(decode(encode(Math.PI))).toBe(Math.PI);
    expect(decode(encode(Number.NaN))).toBeNaN();
    expect(decode(encode(Number.POSITIVE_INFINITY))).toBe(Number.POSITIVE_INFINITY);
    expect(decode(encode(Number.NEGATIVE_INFINITY))).toBe(Number.NEGATIVE_INFINITY);
  });

  test("round-trips UTF-8 text strings including empty, multi-byte, and long strings", () => {
    const longString = "a".repeat(300);
    const unicodeString = "héllo 🌍 日本語 café";
    expect(decode(encode(""))).toBe("");
    expect(decode(encode(unicodeString))).toBe(unicodeString);
    expect(decode(encode(longString))).toBe(longString);
  });

  test("round-trips byte strings from Uint8Array and ArrayBuffer", () => {
    const sourceBytes = new Uint8Array([0, 1, 127, 128, 255]);
    const decodedFromView = decode(encode(sourceBytes));
    expect(decodedFromView).toBeInstanceOf(Uint8Array);
    if (decodedFromView instanceof Uint8Array) {
      expect(Array.from(decodedFromView)).toEqual([0, 1, 127, 128, 255]);
    }

    const backingBuffer = new ArrayBuffer(3);
    new Uint8Array(backingBuffer).set([10, 20, 30]);
    const decodedFromBuffer = decode(encode(backingBuffer));
    expect(decodedFromBuffer).toBeInstanceOf(Uint8Array);
    if (decodedFromBuffer instanceof Uint8Array) {
      expect(Array.from(decodedFromBuffer)).toEqual([10, 20, 30]);
    }

    const emptyBytes = decode(encode(new Uint8Array(0)));
    expect(emptyBytes).toBeInstanceOf(Uint8Array);
    if (emptyBytes instanceof Uint8Array) {
      expect(emptyBytes.byteLength).toBe(0);
    }
  });

  test("round-trips nested arrays, objects, and semantic tags", () => {
    const payload = {
      active: true,
      nested: {
        emptyArray: [],
        emptyObject: {},
        items: [1, "two", null, createTag(42, { inner: "value" })],
      },
      timestamp: createTag(1, 1700000000),
      raw: new Uint8Array([7, 8, 9]),
    };

    const decoded = decode(encode(payload));
    expect(isPlainRecord(decoded)).toBe(true);
    if (isPlainRecord(decoded)) {
      expect(decoded["active"]).toBe(true);
      const timestampTag = decoded["timestamp"];
      expect(isTag(timestampTag)).toBe(true);
      if (isTag(timestampTag)) {
        expect(timestampTag.tag).toBe(1);
        expect(timestampTag.value).toBe(1700000000);
      }
      const rawBytes = decoded["raw"];
      expect(rawBytes).toBeInstanceOf(Uint8Array);
      if (rawBytes instanceof Uint8Array) {
        expect(Array.from(rawBytes)).toEqual([7, 8, 9]);
      }
    }
  });

  test("supports toJSON, replacer function, replacer allowlist, and reviver", () => {
    const withToJSON = {
      label: "entry",
      secret: "omit",
      custom: {
        toJSON(): string {
          return "converted";
        },
      },
    };

    const encodedAllowlist = encode(withToJSON, ["label", "custom"]);
    expect(decode(encodedAllowlist)).toEqual({
      label: "entry",
      custom: "converted",
    });

    const encodedFiltered = encode(
      { count: 2, ignored: undefined, fn: (): void => {}, sym: Symbol("x") },
      (key, currentValue) => (key === "count" ? Number(currentValue) * 10 : currentValue),
    );
    expect(decode(encodedFiltered)).toEqual({ count: 20 });

    const revived = decode(
      encode({ keep: createTag(9, 123), drop: "bye" }),
      (key, currentValue) => {
        let revivedValue: unknown = currentValue;
        if (key === "drop") {
          revivedValue = undefined;
        } else if (isTag(currentValue) && currentValue.tag === 9) {
          revivedValue = `tag:${String(currentValue.value)}`;
        }
        return revivedValue;
      },
    );
    expect(revived).toEqual({ keep: "tag:123" });
  });

  test("converts omitted array elements to null during encoding", () => {
    const encoded = encode([1, undefined, () => "x", Symbol("y"), 2]);
    expect(decode(encoded)).toEqual([1, null, null, null, 2]);
  });

  test("safely preserves own __proto__ property when decoding maps", () => {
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

describe("CBOR decoding special wire formats", () => {
  test("decodes indefinite-length byte strings, text strings, arrays, and maps", () => {
    // Indefinite byte string: 0x5f [0x42 0x01 0x02] [0x41 0x03] 0xff
    const indefiniteBytes = new Uint8Array([0x5f, 0x42, 0x01, 0x02, 0x41, 0x03, 0xff]);
    const decodedIndefiniteBytes = decode(indefiniteBytes);
    expect(decodedIndefiniteBytes).toBeInstanceOf(Uint8Array);
    if (decodedIndefiniteBytes instanceof Uint8Array) {
      expect(Array.from(decodedIndefiniteBytes)).toEqual([1, 2, 3]);
    }

    // Indefinite text string: 0x7f "st" "ream" 0xff
    const indefiniteText = new Uint8Array([
      0x7f, 0x62, 0x73, 0x74, 0x64, 0x72, 0x65, 0x61, 0x6d, 0xff,
    ]);
    expect(decode(indefiniteText)).toBe("stream");

    // Indefinite array: 0x9f 1 2 0xff
    const indefiniteArray = new Uint8Array([0x9f, 0x01, 0x02, 0xff]);
    expect(decode(indefiniteArray)).toEqual([1, 2]);

    // Indefinite map: 0xbf "a" 1 "b" 2 0xff
    const indefiniteMap = new Uint8Array([0xbf, 0x61, 0x61, 0x01, 0x61, 0x62, 0x02, 0xff]);
    expect(decode(indefiniteMap)).toEqual({ a: 1, b: 2 });
  });

  test("decodes float16, float32, undefined, and simple values", () => {
    // float16: 1.5 => 0xf9 0x3e 0x00, +Infinity => 0xf9 0x7c 0x00, NaN => 0xf9 0x7e 0x00
    expect(decode(new Uint8Array([0xf9, 0x3e, 0x00]))).toBe(1.5);
    expect(decode(new Uint8Array([0xf9, 0x7c, 0x00]))).toBe(Number.POSITIVE_INFINITY);
    expect(decode(new Uint8Array([0xf9, 0x7e, 0x00]))).toBeNaN();

    // float16 subnormal: 0xf9 0x00 0x01 => 2^-24
    expect(decode(new Uint8Array([0xf9, 0x00, 0x01]))).toBe(2 ** -24);

    // float32: 1.5 => 0xfa 0x3f 0xc0 0x00 0x00
    expect(decode(new Uint8Array([0xfa, 0x3f, 0xc0, 0x00, 0x00]))).toBe(1.5);

    // undefined (0xf7), unassigned simple (0xe0), 1-byte simple >= 32 (0xf8 0x20)
    expect(decode(new Uint8Array([0xf7]))).toBeNull();
    expect(decode(new Uint8Array([0xe0]))).toBeNull();
    expect(decode(new Uint8Array([0xf8, 0x20]))).toBeNull();
  });

  test("coerces non-string scalar map keys to strings", () => {
    // Map { 1: "one", true: "yes", null: "empty" }
    const bytes = new Uint8Array([
      0xa3, 0x01, 0x63, 0x6f, 0x6e, 0x65, 0xf5, 0x63, 0x79, 0x65, 0x73, 0xf6, 0x65, 0x65, 0x6d,
      0x70, 0x74, 0x79,
    ]);
    expect(decode(bytes)).toEqual({
      "1": "one",
      true: "yes",
      null: "empty",
    });
  });
});

describe("CBOR error handling", () => {
  test("throws TypeError for undefined root, BigInt without replacer, and circular structures", () => {
    assertThrows(() => encode(undefined), TypeError);
    assertThrows(() => encode(123n), TypeError);

    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    assertThrows(() => encode(circular), TypeError);
  });

  test("throws SyntaxError for empty buffer, truncated input, and trailing bytes", () => {
    assertThrows(() => decode(new Uint8Array(0)), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0x63, 0x61])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0x01, 0x02])), SyntaxError);
  });

  test("throws SyntaxError for invalid UTF-8, invalid simple values, and unterminated indefinite containers", () => {
    assertThrows(() => decode(new Uint8Array([0x62, 0xc3, 0x28])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0xf8, 0x10])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0x9f, 0x01])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0xdf, 0x01])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0x5f, 0x61, 0x61, 0xff])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0x1c])), SyntaxError);
    assertThrows(() => decode(new Uint8Array([0xfc])), SyntaxError);
  });

  test("throws SyntaxError for integers exceeding safe integer range and excessive nesting", () => {
    // uint64 2^64 - 1
    assertThrows(
      () => decode(new Uint8Array([0x1b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])),
      SyntaxError,
    );
    // negint beyond MIN_SAFE_INTEGER
    assertThrows(
      () => decode(new Uint8Array([0x3b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])),
      SyntaxError,
    );
    // deeply nested arrays (depth 260 > 256)
    const nested = new Uint8Array(261);
    nested.fill(0x81, 0, 260);
    nested[260] = 0x00;
    assertThrows(() => decode(nested), SyntaxError);
  });

  test("throws SyntaxError for non-scalar map keys", () => {
    // Map { [1]: "bad" }
    assertThrows(
      () => decode(new Uint8Array([0xa1, 0x81, 0x01, 0x63, 0x62, 0x61, 0x64])),
      SyntaxError,
    );
  });
});
