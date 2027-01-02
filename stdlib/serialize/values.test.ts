import { reviveNonFiniteFloats, walkReviver } from "ttunlov:serialize/values";
import { isPlainRecord } from "ttunlov:shared/values";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("walkReviver", () => {
  test("visits nested objects and arrays bottom-up ending at root key empty string", () => {
    const visitedKeys: string[] = [];
    const input = {
      first: 1,
      nested: {
        second: 2,
        list: [3, 4],
      },
    };

    const output = walkReviver(input, (key, currentValue) => {
      visitedKeys.push(key);
      return typeof currentValue === "number" ? currentValue * 2 : currentValue;
    });

    expect(output).toEqual({
      first: 2,
      nested: {
        second: 4,
        list: [6, 8],
      },
    });
    expect(visitedKeys.at(-1)).toBe("");
    expect(visitedKeys.indexOf("second")).toBeLessThan(visitedKeys.indexOf("nested"));
    expect(visitedKeys.indexOf("0")).toBeLessThan(visitedKeys.indexOf("list"));
  });

  test("deletes object properties and creates sparse array holes when reviver returns undefined", () => {
    const output = walkReviver({ keep: 1, drop: 2, list: [10, 20] }, (key, currentValue) => {
      let revivedValue: unknown = currentValue;
      if (key === "drop" || key === "0") {
        revivedValue = undefined;
      }
      return revivedValue;
    });

    expect(isPlainRecord(output)).toBe(true);
    if (isPlainRecord(output)) {
      expect(Object.hasOwn(output, "drop")).toBe(false);
      expect(output["keep"]).toBe(1);
      const list = output["list"];
      expect(Array.isArray(list)).toBe(true);
      if (Array.isArray(list)) {
        expect(list).toHaveLength(2);
        expect(0 in list).toBe(false);
        expect(list[1]).toBe(20);
      }
    }
  });

  test("treats objects matching shouldSkip as opaque leaves", () => {
    const opaque = { inner: 10 };
    const visitedKeys: string[] = [];
    const output = walkReviver(
      { opaque, normal: { count: 1 } },
      (key, currentValue) => {
        visitedKeys.push(key);
        if (currentValue === opaque) {
          return "replaced-opaque";
        }
        return currentValue;
      },
      (entry) => entry === opaque,
    );

    expect(output).toEqual({ opaque: "replaced-opaque", normal: { count: 1 } });
    expect(visitedKeys).not.toContain("inner");
    expect(visitedKeys).toContain("count");
  });

  test("handles own __proto__ properties safely without prototype pollution", () => {
    const input: Record<string, unknown> = {};
    Object.defineProperty(input, "__proto__", {
      configurable: true,
      enumerable: true,
      value: { polluted: true },
      writable: true,
    });

    const output = walkReviver(input, (_key, currentValue) => currentValue);
    expect(isPlainRecord(output)).toBe(true);
    if (isPlainRecord(output)) {
      expect(Object.hasOwn(output, "__proto__")).toBe(true);
      expect(Object.getOwnPropertyDescriptor(output, "__proto__")?.value).toEqual({
        polluted: true,
      });
    }
    expect(({} as Readonly<Record<string, unknown>>)["polluted"]).toBeUndefined();
  });
});

describe("reviveNonFiniteFloats", () => {
  test("passes primitives and null through unchanged", () => {
    expect(reviveNonFiniteFloats(null, "$float")).toBeNull();
    expect(reviveNonFiniteFloats(42, "$float")).toBe(42);
    expect(reviveNonFiniteFloats("text", "$float")).toBe("text");
    expect(reviveNonFiniteFloats(true, "$float")).toBe(true);
  });

  test("replaces NaN, Infinity, and -Infinity sentinel objects recursively", () => {
    const input = {
      nan: { $float: "NaN" },
      pos: { $float: "Infinity" },
      neg: { $float: "-Infinity" },
      list: [{ $float: "Infinity" }, 1],
    };

    const output = reviveNonFiniteFloats(input, "$float");

    expect(isPlainRecord(output)).toBe(true);
    if (isPlainRecord(output)) {
      expect(output["nan"]).toBeNaN();
      expect(output["pos"]).toBe(Number.POSITIVE_INFINITY);
      expect(output["neg"]).toBe(Number.NEGATIVE_INFINITY);
      expect(output["list"]).toEqual([Number.POSITIVE_INFINITY, 1]);
    }
  });

  test("leaves non-sentinel objects untouched", () => {
    const input = {
      extraKey: { $float: "Infinity", other: 1 },
      unknownMarker: { $float: "NotAFloat" },
      differentKey: { somethingElse: "NaN" },
    };
    expect(reviveNonFiniteFloats(input, "$float")).toEqual(input);
  });

  test("preserves own __proto__ properties safely", () => {
    const input: Record<string, unknown> = {};
    Object.defineProperty(input, "__proto__", {
      configurable: true,
      enumerable: true,
      value: { $float: "Infinity" },
      writable: true,
    });

    const output = reviveNonFiniteFloats(input, "$float");
    expect(isPlainRecord(output)).toBe(true);
    if (isPlainRecord(output)) {
      expect(Object.hasOwn(output, "__proto__")).toBe(true);
      expect(Object.getOwnPropertyDescriptor(output, "__proto__")?.value).toBe(
        Number.POSITIVE_INFINITY,
      );
    }
  });
});
