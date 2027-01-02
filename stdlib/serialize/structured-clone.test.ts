import {
  clone,
  deserialize,
  serialize,
  StructuredCloneError,
} from "ttunlov:serialize/structured-clone";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:serialize/structured-clone", () => {
  test("round-trips primitives, special numbers, and BigInt", () => {
    expect(clone(null)).toBe(null);
    const undefinedInput: unknown = undefined;
    expect(clone(undefinedInput)).toBe(undefined);
    expect(clone(true)).toBe(true);
    expect(clone(false)).toBe(false);
    expect(clone("hello")).toBe("hello");
    expect(clone(42)).toBe(42);
    expect(Number.isNaN(clone(Number.NaN))).toBe(true);
    expect(clone(Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(clone(Number.NEGATIVE_INFINITY)).toBe(Number.NEGATIVE_INFINITY);
    expect(clone(123456789012345678901234567890n)).toBe(123456789012345678901234567890n);
  });

  test("round-trips Date, RegExp, and Error instances", () => {
    const originalDate = new Date("2026-01-02T03:04:05.678Z");
    const clonedDate = clone(originalDate);
    expect(clonedDate).toBeInstanceOf(Date);
    expect(clonedDate.getTime()).toBe(originalDate.getTime());
    expect(clonedDate).not.toBe(originalDate);

    const originalRegex = /foo[0-9]+/giu;
    const clonedRegex = clone(originalRegex);
    expect(clonedRegex).toBeInstanceOf(RegExp);
    expect(clonedRegex.source).toBe(originalRegex.source);
    expect(clonedRegex.flags).toBe(originalRegex.flags);

    const originalError = new TypeError("bad input");
    const clonedError = clone(originalError);
    expect(clonedError).toBeInstanceOf(Error);
    expect(clonedError.name).toBe("TypeError");
    expect(clonedError.message).toBe("bad input");
  });

  test("round-trips ArrayBuffer, TypedArrays, and DataView slices", () => {
    const rawBuffer = new Uint8Array([10, 20, 30, 40, 50]).buffer;
    const clonedBuffer = clone(rawBuffer);
    expect(clonedBuffer).toBeInstanceOf(ArrayBuffer);
    expect(clonedBuffer).not.toBe(rawBuffer);
    expect(Array.from(new Uint8Array(clonedBuffer))).toEqual([10, 20, 30, 40, 50]);

    const sliceView = new Uint8Array(rawBuffer, 1, 3);
    const clonedSlice = clone(sliceView);
    expect(clonedSlice).toBeInstanceOf(Uint8Array);
    expect(Array.from(clonedSlice)).toEqual([20, 30, 40]);

    const int32View = new Int32Array([-1, 0, 2147483647]);
    const clonedInt32 = clone(int32View);
    expect(clonedInt32).toBeInstanceOf(Int32Array);
    expect(Array.from(clonedInt32)).toEqual([-1, 0, 2147483647]);

    const dataView = new DataView(new Uint8Array([0x01, 0x02, 0x03, 0x04]).buffer, 1, 2);
    const clonedDataView = clone(dataView);
    expect(clonedDataView).toBeInstanceOf(DataView);
    expect(clonedDataView.byteLength).toBe(2);
    expect(clonedDataView.getUint8(0)).toBe(0x02);
    expect(clonedDataView.getUint8(1)).toBe(0x03);
  });

  test("round-trips Array, Map, Set, plain objects, and circular references", () => {
    interface Node {
      label: string;
      self?: Node;
    }

    const cyclic: Node = { label: "root" };
    cyclic.self = cyclic;

    const payload = {
      items: [1, undefined, "three"],
      lookup: new Map<unknown, unknown>([
        ["k", { nested: true }],
        [1, "one"],
      ]),
      unique: new Set<unknown>(["a", 2n]),
      cyclic,
    };

    const restored = clone(payload);
    expect(restored.items).toEqual([1, undefined, "three"]);
    expect(restored.lookup).toBeInstanceOf(Map);
    expect(restored.lookup.get("k")).toEqual({ nested: true });
    expect(restored.lookup.get(1)).toBe("one");
    expect(restored.unique).toBeInstanceOf(Set);
    expect(restored.unique.has("a")).toBe(true);
    expect(restored.unique.has(2n)).toBe(true);
    expect(restored.cyclic.label).toBe("root");
    expect(restored.cyclic.self).toBe(restored.cyclic);
    expect(restored.cyclic).not.toBe(cyclic);
  });

  test("rejects functions, symbols, duplicate transferables, and detached buffers", () => {
    expect(() => serialize(() => 1)).toThrow(StructuredCloneError);
    expect(() => serialize(Symbol("secret"))).toThrow(StructuredCloneError);
    expect(() => serialize({ ok: true }, { transfer: [null] })).toThrow(StructuredCloneError);
    expect(() => serialize({ ok: true }, { transfer: ["not-an-object"] })).toThrow(
      StructuredCloneError,
    );

    const transferableBuffer = new Uint8Array([1, 2, 3]).buffer;
    expect(() =>
      serialize(transferableBuffer, { transfer: [transferableBuffer, transferableBuffer] }),
    ).toThrow(StructuredCloneError);

    const encoded = serialize(transferableBuffer, { transfer: [transferableBuffer] });
    const restored = deserialize<ArrayBuffer>(encoded);
    expect(Array.from(new Uint8Array(restored))).toEqual([1, 2, 3]);
    expect(transferableBuffer.byteLength).toBe(0);
    expect(() => serialize(transferableBuffer)).toThrow(StructuredCloneError);
  });

  test("does not detach buffers when serialization fails", () => {
    const buffer = new Uint8Array([7, 8, 9]).buffer;
    expect(() => serialize({ buffer, invalid: () => {} }, { transfer: [buffer] })).toThrow(
      StructuredCloneError,
    );
    expect(buffer.byteLength).toBe(3);
  });

  test("supports pluggable transferable encode/decode hooks", () => {
    class CustomToken {
      readonly identifier: number;
      constructor(identifier: number) {
        this.identifier = identifier;
      }
    }

    const token = new CustomToken(99);
    const encoded = serialize(
      { token },
      {
        encodeTransferable(candidate: unknown) {
          if (candidate instanceof CustomToken) {
            return { kind: "custom-token", data: candidate.identifier };
          }
          return null;
        },
      },
    );

    expect(() => deserialize(encoded)).toThrow(StructuredCloneError);

    const restored = deserialize<{ token: CustomToken }>(encoded, {
      decodeTransferable(kind: string, data: unknown): unknown {
        if (kind === "custom-token") {
          return new CustomToken(Number(data));
        }
        throw new StructuredCloneError(`Unknown kind: ${kind}`);
      },
    });
    expect(restored.token).toBeInstanceOf(CustomToken);
    expect(restored.token.identifier).toBe(99);
  });

  test("rejects malformed JSON payloads with StructuredCloneError", () => {
    expect(() => deserialize("{not valid json")).toThrow(StructuredCloneError);
  });
});
