import { AssertionError, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("expect synchronous matchers", () => {
  test("toBe, toEqual, and toStrictEqual with negation", () => {
    expect(42).toBe(42);
    expect(Number.NaN).toBe(Number.NaN);
    expect(0).not.toBe(-0);
    expect({ a: 1, b: [2, 3] }).toEqual({ a: 1, b: [2, 3] });
    expect({ a: 1, b: undefined }).toEqual({ a: 1 });
    expect({ a: 1 }).not.toEqual({ a: 2 });

    expect({ a: 1, b: [2, 3] }).toStrictEqual({ a: 1, b: [2, 3] });
    expect({ a: 1, b: undefined }).not.toStrictEqual({ a: 1 });
    expect(new URL("https://example.test/")).not.toStrictEqual({
      href: "https://example.test/",
    });
    expect(new Uint8Array([1, 2]).buffer).toStrictEqual(new Uint8Array([1, 2]).buffer);
    expect(new Uint8Array([1, 2]).buffer).not.toStrictEqual(new Uint8Array([1, 3]).buffer);
    expect({}).not.toMatchObject({ toString: expect.any(Function) });
    expect({ b: undefined }).toEqual({ b: expect.not.stringContaining("x") });
  });

  test("truthiness, nullish, and NaN matchers", () => {
    expect(true).toBeTruthy();
    expect("ok").toBeTruthy();
    expect(0).toBeFalsy();
    expect("").toBeFalsy();
    expect(null).toBeNull();
    expect(undefined).not.toBeNull();
    expect(undefined).toBeUndefined();
    expect(0).toBeDefined();
    expect(Number.NaN).toBeNaN();
    expect(1).not.toBeNaN();
  });

  test("numeric comparison and floating-point tolerance matchers", () => {
    expect(10).toBeGreaterThan(5);
    expect(10).toBeGreaterThanOrEqual(10);
    expect(3).toBeLessThan(7);
    expect(3).toBeLessThanOrEqual(3);
    expect(0.1 + 0.2).toBeCloseTo(0.3, 5);
    expect(1.5).not.toBeCloseTo(2.0, 2);
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      expect("10" as unknown as number).toBeGreaterThan(5);
    }, AssertionError);
  });

  test("container, property, length, pattern, subset, and instance matchers", () => {
    expect("ttunlov").toContain("unlov");
    expect([1, 2, 3]).toContain(2);
    expect(new Set(["a", "b"])).toContain("a");
    expect([1, 2, 3]).not.toContain(9);

    expect([{ id: 1 }, { id: 2 }]).toContainEqual({ id: 2 });
    expect([{ id: 1 }]).not.toContainEqual({ id: 3 });

    expect({ user: { address: { city: "Boston" } } }).toHaveProperty("user.address.city", "Boston");
    expect({ user: { address: { city: "Boston" } } }).toHaveProperty(["user", "address"]);
    expect({ a: undefined }).toHaveProperty("a", undefined);
    expect({ user: {} }).not.toHaveProperty("user.address.city");

    expect("abc").toHaveLength(3);
    expect([1, 2]).toHaveLength(2);
    expect({ length: 4 }).toHaveLength(4);

    expect("hello world").toMatch("world");
    expect("hello world").toMatch(/^hello/u);
    expect("hello world").not.toMatch(/xyz/u);
    expect("hello world").toStartWith("hello");
    expect("hello world").not.toStartWith("world");
    expect("hello world").toEndWith("world");
    expect("hello world").not.toEndWith("hello");

    expect({ a: 1, b: { c: 2, d: 3 } }).toMatchObject({ b: { c: 2 } });
    expect({ a: 1 }).not.toMatchObject({ a: 2 });

    expect(new RangeError("bad")).toBeInstanceOf(RangeError);
    expect(new Error("ok")).not.toBeInstanceOf(TypeError);
  });

  test("toThrow with string, RegExp, constructor, and negation", () => {
    expect(() => {
      throw new RangeError("out of bounds");
    }).toThrow();
    expect(() => {
      throw new RangeError("out of bounds");
    }).toThrow("bounds");
    expect(() => {
      throw new RangeError("out of bounds");
    }).toThrow(/out of/u);
    expect(() => {
      throw new RangeError("out of bounds");
    }).toThrow(RangeError);
    expect(() => "safe").not.toThrow();
    assertThrows(() => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
      expect("not-a-function" as unknown as () => void).toThrow();
    }, AssertionError);
  });
});

describe("expect asymmetric matchers", () => {
  test("anything, any, arrayContaining, objectContaining, stringContaining, stringMatching, closeTo, and expect.not.*", () => {
    expect({
      count: 42,
      id: "abc-123",
      label: "ttunlov-core",
      meta: { active: true, extra: 9 },
      ratio: 0.1 + 0.2,
      tags: ["fast", "aot", "strict"],
      token: new URL("https://example.test/"),
    }).toEqual({
      count: expect.any(Number),
      id: expect.stringMatching(/^abc-\d+$/u),
      label: expect.stringContaining("unlov"),
      meta: expect.objectContaining({ active: true }),
      ratio: expect.closeTo(0.3, 5),
      tags: expect.arrayContaining(["aot", "fast"]),
      token: expect.any(URL),
    });

    expect({ a: 1, b: "ok" }).toEqual({
      a: expect.anything(),
      b: expect.not.stringContaining("err"),
    });
    expect({ a: null }).not.toEqual({ a: expect.anything() });
    expect({ tags: ["a", "b"] }).toEqual({ tags: expect.not.arrayContaining(["c"]) });
    expect({ meta: { ok: true } }).toEqual({ meta: expect.not.objectContaining({ ok: false }) });
    expect({ label: "stable" }).toEqual({ label: expect.not.stringMatching(/\d+/u) });

    expect([{ id: 1, name: "alpha" }]).toContainEqual(expect.objectContaining({ name: "alpha" }));
    expect({ score: 0.3001 }).toHaveProperty("score", expect.closeTo(0.3, 3));
  });
});

describe("expect async matchers", () => {
  test("resolves and rejects matchers including negation", async () => {
    await expect(Promise.resolve("ok")).resolves.toBe("ok");
    await expect(Promise.resolve("hello world")).resolves.toStartWith("hello");
    await expect(Promise.resolve("hello world")).resolves.toEndWith("world");
    await expect(Promise.resolve({ id: 1, name: "a" })).resolves.toMatchObject({ id: 1 });
    await expect(Promise.resolve({ id: 1 })).resolves.toStrictEqual({ id: 1 });
    await expect(Promise.resolve([{ id: 2 }])).resolves.toContainEqual({ id: 2 });
    await expect(Promise.resolve({ nested: { ok: true } })).resolves.toHaveProperty(
      "nested.ok",
      true,
    );
    await expect(Promise.resolve(5)).resolves.not.toBe(6);

    await expect(Promise.reject(new TypeError("invalid input"))).rejects.toThrow(TypeError);
    await expect(Promise.reject(new TypeError("invalid input"))).rejects.toThrow("invalid");
    await expect(Promise.reject(new TypeError("invalid input"))).rejects.toThrow(/input$/u);
    await expect(Promise.reject(new Error("boom"))).rejects.toBeInstanceOf(Error);
    await expect(Promise.resolve("ok")).resolves.not.toThrow();
  });
});
