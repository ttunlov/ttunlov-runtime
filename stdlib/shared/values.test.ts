import {
  deepEqual,
  defineOwnProperty,
  formatTable,
  isBlob,
  matchesSubset,
  prettyPrint,
  TABLE_BORDER_STYLE,
} from "ttunlov:shared/values";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { hasANSI, strip } from "ttunlov:text/ansi";

describe("isBlob", () => {
  test("distinguishes Blob instances from other values", () => {
    expect(isBlob(new Blob(["hello"]))).toBe(true);
    expect(isBlob("hello")).toBe(false);
    expect(isBlob(null)).toBe(false);
    expect(isBlob({})).toBe(false);
  });
});

describe("defineOwnProperty", () => {
  test("defines own enumerable writable configurable property safely including __proto__", () => {
    const target: Record<string, unknown> = {};
    defineOwnProperty(target, "__proto__", { safe: true });
    expect(Object.hasOwn(target, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(target)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(target, "__proto__")?.value).toEqual({ safe: true });
  });
});

describe("deepEqual", () => {
  test("uses Object.is semantics for primitives", () => {
    expect(deepEqual(Number.NaN, Number.NaN)).toBe(true);
    expect(deepEqual(+0, -0)).toBe(false);
    expect(deepEqual("a", "a")).toBe(true);
    expect(deepEqual("a", "b")).toBe(false);
    expect(deepEqual(null, undefined)).toBe(false);
  });

  test("compares Date, RegExp, ArrayBufferView, Array, Set, Map, and objects", () => {
    expect(deepEqual(new Date(1000), new Date(1000))).toBe(true);
    expect(deepEqual(new Date(1000), new Date(2000))).toBe(false);
    expect(deepEqual(/abc/giu, /abc/giu)).toBe(true);
    expect(deepEqual(/abc/gu, /abc/iu)).toBe(false);
    expect(deepEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(deepEqual(new Uint8Array([1, 2]), new Int8Array([1, 2]))).toBe(false);
    expect(deepEqual([1, { a: 2 }], [1, { a: 2 }])).toBe(true);
    expect(deepEqual([1, 2], [1, 3])).toBe(false);
    expect(deepEqual(new Set([1, 2]), new Set([2, 1]))).toBe(true);
    expect(deepEqual(new Set([1, 2]), new Set([1, 3]))).toBe(false);
    expect(deepEqual(new Map([["a", [1, 2]]]), new Map([["a", [1, 2]]]))).toBe(true);
    expect(deepEqual(new Map([["a", 1]]), new Map([["a", 2]]))).toBe(false);
  });

  test("handles circular references without infinite recursion", () => {
    const left: Record<string, unknown> = { name: "node" };
    left["self"] = left;
    const right: Record<string, unknown> = { name: "node" };
    right["self"] = right;
    expect(deepEqual(left, right)).toBe(true);
  });
});

describe("matchesSubset", () => {
  test("matches nested plain object subsets and falls back to deepEqual for non-plain values", () => {
    expect(
      matchesSubset({ id: 1, meta: { role: "admin", active: true } }, { meta: { role: "admin" } }),
    ).toBe(true);
    expect(matchesSubset({ id: 1 }, { id: 2 })).toBe(false);
    expect(matchesSubset({ id: 1 }, { missing: true })).toBe(false);
    expect(matchesSubset([1, 2], [1, 2])).toBe(true);
    expect(matchesSubset([1, 2], [1])).toBe(false);
    expect(matchesSubset("not-object", { a: 1 })).toBe(false);
  });
});

describe("prettyPrint", () => {
  test("formats primitives, special values, collections, and circular references", () => {
    expect(prettyPrint(undefined)).toBe("undefined");
    expect(prettyPrint(null)).toBe("null");
    expect(prettyPrint(true)).toBe("true");
    expect(prettyPrint(-0)).toBe("-0");
    expect(prettyPrint(42n)).toBe("42n");
    expect(prettyPrint("hi")).toBe('"hi"');
    expect(prettyPrint(Symbol("tag"))).toBe("Symbol(tag)");
    expect(prettyPrint(function named() {})).toBe("[Function: named]");
    expect(prettyPrint(new Date("2025-01-01T00:00:00.000Z"))).toBe("2025-01-01T00:00:00.000Z");
    expect(prettyPrint(new Date(Number.NaN))).toBe("Invalid Date");
    expect(prettyPrint(/test/gu)).toBe("/test/gu");
    expect(prettyPrint(new TypeError("bad"))).toBe("TypeError: bad");
    expect(prettyPrint(new Set([1, 2]), { compact: true })).toBe("Set(2) { 1, 2 }");
    expect(prettyPrint(new Map([["k", 1]]), { compact: true })).toBe('Map(1) { "k" => 1 }');
    expect(prettyPrint(new Uint8Array([4, 5]), { compact: true })).toBe("Uint8Array(2) [ 4, 5 ]");

    const circular: Record<string, unknown> = { label: "root" };
    circular["self"] = circular;
    expect(prettyPrint(circular, { compact: true })).toBe('{ label: "root", self: [Circular] }');
  });

  test("respects depth, compact, indent, and useColor options", () => {
    expect(prettyPrint({ a: { b: { c: 1 } } }, { depth: 1, compact: true })).toBe(
      "{ a: [Object] }",
    );
    expect(prettyPrint({ a: 1 }, { compact: false, indent: 4 })).toBe("{\n    a: 1\n}");
    const colored = prettyPrint({ a: 1 }, { compact: true, useColor: true });
    expect(hasANSI(colored)).toBe(true);
    expect(strip(colored)).toBe("{ a: 1 }");
  });
});

describe("formatTable", () => {
  test("returns empty string for null, primitives, empty arrays, and columnless objects", () => {
    expect(formatTable(null)).toBe("");
    expect(formatTable(42)).toBe("");
    expect(formatTable([])).toBe("");
    expect(formatTable([{}])).toBe("");
  });

  test("renders rounded, box, ascii, and none border styles with optional index and columns", () => {
    const rows = [
      { name: "alpha", count: 12 },
      { name: "beta", count: 7 },
    ];
    expect(formatTable(rows)).toContain(TABLE_BORDER_STYLE.rounded === "rounded" ? "╭" : "");
    expect(formatTable(rows, { border: TABLE_BORDER_STYLE.box })).toContain("┌");
    expect(formatTable(rows, { border: TABLE_BORDER_STYLE.ascii })).toContain("+");
    expect(formatTable(rows, { border: TABLE_BORDER_STYLE.none })).toBe(
      "name   count\nalpha  12\nbeta   7",
    );
    expect(
      formatTable(rows, { columns: ["name"], showIndex: true, border: TABLE_BORDER_STYLE.none }),
    ).toBe("(index)  name\n0        alpha\n1        beta");
  });

  test("supports plain record input and primitive array input", () => {
    const recordTable = formatTable(
      { first: { score: 10 }, second: { score: 20 } },
      { showIndex: true, border: TABLE_BORDER_STYLE.none },
    );
    expect(recordTable).toContain("first");
    expect(recordTable).toContain("second");

    const primitiveTable = formatTable(["x", "y"], { border: TABLE_BORDER_STYLE.none });
    expect(primitiveTable).toBe("Values\nx\ny");
  });
});
