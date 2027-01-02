import type {
  AssertFalse,
  AssertTrue,
  AssertType,
  Has,
  IsAny,
  IsExact,
  IsNever,
  IsNullable,
  IsUnknown,
  NotHas,
} from "ttunlov:test/asserts";
import {
  assert,
  assertAlmostEquals,
  assertArray,
  assertArrayIncludes,
  assertEquals,
  assertExists,
  assertFalse,
  assertGreater,
  assertGreaterOrEqual,
  assertInstanceOf,
  AssertionError,
  assertIsError,
  assertLess,
  assertLessOrEqual,
  assertMatch,
  assertNotEquals,
  assertNotInstanceOf,
  assertNotMatch,
  assertNotStrictEquals,
  assertObjectMatch,
  assertPlainRecord,
  assertRejects,
  assertStrictEquals,
  assertStringIncludes,
  assertThrows,
  assertType,
  fail,
  unimplemented,
  unreachable,
} from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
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

describe("type-narrowing assertions", () => {
  test("assert, assertFalse, and assertExists", () => {
    assert(true);
    assertThrows(() => {
      assert(false, "custom failure");
    }, "custom failure");

    assertFalse(false);
    assertFalse(0);
    assertFalse("");
    assertFalse(null);
    assertFalse(undefined);
    assertThrows(() => {
      assertFalse(1);
    }, AssertionError);

    const nullableValue: string | null | undefined = "ready";
    assertExists(nullableValue);
    expect(nullableValue.length).toBe(5);
    assertThrows(() => {
      assertExists(null);
    }, AssertionError);
    assertThrows(() => {
      assertExists(undefined);
    }, AssertionError);
  });

  test("assertStrictEquals, assertNotStrictEquals, assertInstanceOf, assertNotInstanceOf, and assertIsError", () => {
    const unknownValue: unknown = 42;
    assertStrictEquals(unknownValue, 42);
    assertStrictEquals(Number.NaN, Number.NaN);
    assertThrows(() => {
      assertStrictEquals(0, -0);
    }, AssertionError);

    assertNotStrictEquals({ a: 1 }, { a: 1 });
    assertThrows(() => {
      assertNotStrictEquals("x", "x");
    }, AssertionError);

    const candidateURL: unknown = new URL("https://example.test/");
    assertInstanceOf(candidateURL, URL);
    expect(candidateURL.hostname).toBe("example.test");
    assertThrows(() => {
      assertInstanceOf("not-a-url", URL);
    }, AssertionError);

    assertNotInstanceOf(new Error("ok"), TypeError);
    assertThrows(() => {
      assertNotInstanceOf(new TypeError("bad"), TypeError);
    }, AssertionError);

    const caught: unknown = new RangeError("out of bounds");
    assertIsError(caught, RangeError);
    assertIsError(caught, "bounds");
    assertIsError(caught, /out of/u);
    expect(caught.message).toBe("out of bounds");
    assertThrows(() => {
      assertIsError("not-an-error");
    }, AssertionError);
    assertThrows(() => {
      assertIsError(new TypeError("wrong"), RangeError);
    }, AssertionError);

    const parsedRecord: unknown = JSON.parse('{"ok":true}');
    assertPlainRecord(parsedRecord);
    expect(parsedRecord["ok"]).toBe(true);
    assertThrows(() => {
      assertPlainRecord([1, 2]);
    }, AssertionError);
    assertThrows(() => {
      assertPlainRecord(null);
    }, AssertionError);

    const parsedArray: unknown = JSON.parse("[1,2,3]");
    assertArray(parsedArray);
    expect(parsedArray).toHaveLength(3);
    assertThrows(() => {
      assertArray({ a: 1 });
    }, AssertionError);
  });
});

describe("structural, collection, string, and numeric assertions", () => {
  test("assertEquals, assertNotEquals, assertObjectMatch, and assertArrayIncludes", () => {
    assertEquals([1, { a: 2 }], [1, { a: 2 }]);
    assertThrows(() => {
      assertEquals(1, 2);
    }, AssertionError);

    assertNotEquals([1, 2], [1, 3]);
    assertThrows(() => {
      assertNotEquals({ a: 1 }, { a: 1 });
    }, AssertionError);

    assertObjectMatch({ a: 1, b: { c: 2, d: 3 } }, { b: { c: 2 } });
    assertThrows(() => {
      assertObjectMatch({ a: 1 }, { a: 2 });
    }, AssertionError);

    assertArrayIncludes([{ id: 1 }, { id: 2 }, { id: 3 }], [{ id: 2 }, { id: 1 }]);
    assertThrows(() => {
      assertArrayIncludes([1, 2], [2, 3]);
    }, AssertionError);
  });

  test("assertStringIncludes, assertMatch, and assertNotMatch", () => {
    assertStringIncludes("hello world", "world");
    assertThrows(() => {
      assertStringIncludes("hello", "xyz");
    }, AssertionError);

    assertMatch("ttunlov-1.0.0", /^ttunlov-\d+/u);
    assertThrows(() => {
      assertMatch("ttunlov", /\d+/u);
    }, AssertionError);

    assertNotMatch("hello", /\d+/u);
    assertThrows(() => {
      assertNotMatch("abc123", /\d+/u);
    }, AssertionError);
  });

  test("assertAlmostEquals and numeric ordering assertions", () => {
    assertAlmostEquals(0.1 + 0.2, 0.3);
    assertAlmostEquals(3.14, 3.145, { tolerance: 0.01 });
    assertAlmostEquals(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
    assertThrows(() => {
      assertAlmostEquals(1.0, 2.0);
    }, AssertionError);
    assertThrows(() => {
      assertAlmostEquals(Number.NaN, 1.0);
    }, AssertionError);
    assertThrows(() => {
      assertAlmostEquals(1.0, 2.0, { tolerance: Number.NaN });
    }, RangeError);

    assertGreater(10, 5);
    assertGreater(10n, 5n);
    assertGreaterOrEqual(10, 10);
    assertLess(3, 7);
    assertLessOrEqual(3n, 3n);
    assertThrows(() => {
      assertGreater(5, 5);
    }, AssertionError);
    assertThrows(() => {
      assertLess(5, 5);
    }, AssertionError);
  });

  test("assertThrows, assertRejects, and control-flow sentinels", async () => {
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

    assertThrows(() => {
      fail("explicit fail");
    }, "explicit fail");
    assertThrows(() => {
      unreachable("impossible branch");
    }, "impossible branch");
    assertThrows(() => {
      unimplemented("todo branch");
    }, "todo branch");
  });
});

describe("compile-time type assertions", () => {
  test("assertType and type-level predicates compile cleanly", () => {
    assertType<IsExact<string | number, string | number>>(true);
    assertType<IsExact<string | undefined, string>>(false);
    assertType<IsAny<unknown>>(false);
    assertType<IsNever<never>>(true);
    assertType<IsNever<string>>(false);
    assertType<IsUnknown<unknown>>(true);
    assertType<IsUnknown<string>>(false);
    assertType<IsNullable<string | null>>(true);
    assertType<IsNullable<string>>(false);
    assertType<IsExact<{ readonly a: string }, { a: string }>>(false);
    assertType<Has<string | number, string>>(true);
    assertType<NotHas<string | number, boolean>>(true);

    const checkTrue: AssertTrue<IsExact<number, number>> = true;
    const checkFalse: AssertFalse<IsNever<number>> = false;
    const checkPair: AssertType<Has<string | number, number>, true> = true;
    expect(checkTrue).toBe(true);
    expect(checkFalse).toBe(false);
    expect(checkPair).toBe(true);
  });
});
