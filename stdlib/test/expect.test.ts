import {
  assert,
  assertEquals,
  AssertionError,
  assertNotEquals,
  assertRejects,
  assertThrows,
  expect,
} from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("AssertionError", () => {
  test("carries actual, expected, operator, and default operator", () => {
    const error = new AssertionError("mismatch", {
      actual: 1,
      expected: 2,
      operator: "toBe",
    });
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(AssertionError);
    expect(error.name).toBe("AssertionError");
    expect(error.message).toBe("mismatch");
    expect(error.actual).toBe(1);
    expect(error.expected).toBe(2);
    expect(error.operator).toBe("toBe");

    const defaultError = new AssertionError("oops");
    expect(defaultError.operator).toBe("assert");
  });
});

describe("expect synchronous matchers", () => {
  test("toBe and toEqual with negation", () => {
    expect(42).toBe(42);
    expect(Number.NaN).toBe(Number.NaN);
    expect(0).not.toBe(-0);
    expect({ a: 1, b: [2, 3] }).toEqual({ a: 1, b: [2, 3] });
    expect({ a: 1 }).not.toEqual({ a: 2 });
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

  test("container, length, pattern, subset, and instance matchers", () => {
    expect("ttunlov").toContain("unlov");
    expect([1, 2, 3]).toContain(2);
    expect(new Set(["a", "b"])).toContain("a");
    expect([1, 2, 3]).not.toContain(9);

    expect("abc").toHaveLength(3);
    expect([1, 2]).toHaveLength(2);
    expect({ length: 4 }).toHaveLength(4);

    expect("hello world").toMatch("world");
    expect("hello world").toMatch(/^hello/u);
    expect("hello world").not.toMatch(/xyz/u);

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

describe("expect async matchers", () => {
  test("resolves and rejects matchers including negation", async () => {
    await expect(Promise.resolve("ok")).resolves.toBe("ok");
    await expect(Promise.resolve({ id: 1, name: "a" })).resolves.toMatchObject({ id: 1 });
    await expect(Promise.resolve(5)).resolves.not.toBe(6);

    await expect(Promise.reject(new TypeError("invalid input"))).rejects.toThrow(TypeError);
    await expect(Promise.reject(new TypeError("invalid input"))).rejects.toThrow("invalid");
    await expect(Promise.reject(new TypeError("invalid input"))).rejects.toThrow(/input$/u);
    await expect(Promise.reject(new Error("boom"))).rejects.toBeInstanceOf(Error);
    await expect(Promise.resolve("ok")).resolves.not.toThrow();
  });
});

describe("assertion helpers", () => {
  test("assert, assertEquals, and assertNotEquals", () => {
    assert(true);
    assertThrows(() => {
      assert(false, "custom failure");
    }, "custom failure");

    assertEquals([1, { a: 2 }], [1, { a: 2 }]);
    assertThrows(() => {
      assertEquals(1, 2);
    }, AssertionError);

    assertNotEquals([1, 2], [1, 3]);
    assertThrows(() => {
      assertNotEquals({ a: 1 }, { a: 1 });
    }, AssertionError);
  });

  test("assertThrows and assertRejects return thrown or rejected values", async () => {
    const thrown = assertThrows(() => {
      throw new SyntaxError("bad token");
    }, SyntaxError);
    expect(thrown).toBeInstanceOf(SyntaxError);

    assertThrows(() => {
      assertThrows(() => "no error");
    }, AssertionError);

    const rejected = await assertRejects(() => Promise.reject(new Error("async boom")), /boom/u);
    expect(rejected).toBeInstanceOf(Error);

    await assertRejects(async () => {
      await assertRejects(() => Promise.resolve("resolved"));
    }, AssertionError);
  });
});
