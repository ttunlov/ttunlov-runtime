/**
 * Runtime assertion helpers and control-flow sentinels for `ttunlov:test/asserts`.
 *
 * @module ttunlov:test/_asserts/runtime
 * @internal
 */
import type { ExpectedErrorMatcher } from "ttunlov:test/_internal/assertions";
import { deepEqual, isPlainRecord, matchesSubset } from "ttunlov:shared/values";
import {
  AssertionError,
  captureThrown,
  formatValue,
  matchesExpectedError,
} from "ttunlov:test/_internal/assertions";

const DEFAULT_ALMOST_EQUALS_TOLERANCE = 1e-7;

/**
 * Configuration options for `assertAlmostEquals()`.
 *
 * @example
 * ```ts
 * import type { AssertAlmostEqualsOptions } from "ttunlov:test/asserts";
 * import { assertAlmostEquals } from "ttunlov:test/asserts";
 *
 * const options: AssertAlmostEqualsOptions = { tolerance: 0.01 };
 * assertAlmostEquals(0.1 + 0.2, 0.3, options);
 * ```
 */
export interface AssertAlmostEqualsOptions {
  /**
   * Optional custom failure message.
   */
  readonly message?: string;
  /**
   * Maximum allowed absolute difference between `actual` and `expected`.
   *
   * @default `1e-7`
   */
  readonly tolerance?: number;
}

function assertDeepEquality<T>(
  actual: T,
  expected: T,
  isNegated: boolean,
  message: string | undefined,
): void {
  const isEqual = deepEqual(actual, expected);
  if (isNegated ? isEqual : !isEqual) {
    const relation = isNegated ? " not to equal " : " to equal ";
    throw new AssertionError(
      message ?? "Expected " + formatValue(actual) + relation + formatValue(expected),
      {
        actual,
        expected,
        operator: isNegated ? "assertNotEquals" : "assertEquals",
      },
    );
  }
}

function assertErrorMatched(
  didFail: boolean,
  caughtError: unknown,
  expectedError: ExpectedErrorMatcher | undefined,
  message: string | undefined,
  defaultMessage: string,
  operator: "assertThrows" | "assertRejects",
): unknown {
  if (!didFail || !matchesExpectedError(caughtError, expectedError)) {
    throw new AssertionError(message ?? defaultMessage, {
      actual: caughtError,
      expected: expectedError,
      operator,
    });
  }
  return caughtError;
}

function assertNumericOrder<T extends number | bigint>(
  actual: T,
  expected: T,
  passed: boolean,
  operator: string,
  relation: string,
  message: string | undefined,
): void {
  if (!passed) {
    throw new AssertionError(
      message ?? "Expected " + formatValue(actual) + " " + relation + " " + formatValue(expected),
      {
        actual,
        expected,
        operator,
      },
    );
  }
}

/**
 * Asserts truthiness and narrows TypeScript types (`asserts condition`).
 *
 * @param condition Expression expected to be truthy.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `condition` is falsy.
 *
 * @example
 * ```ts
 * import { assert } from "ttunlov:test/asserts";
 * import { expect } from "ttunlov:test/expect";
 *
 * const value: string | null = "ttunlov";
 * assert(value !== null);
 * expect(value.length).toBe(7);
 * ```
 */
export function assert(condition: unknown, message?: string): asserts condition {
  const isTruthy = Boolean(condition);
  if (!isTruthy) {
    throw new AssertionError(message ?? "Assertion failed", {
      actual: condition,
      expected: true,
      operator: "assert",
    });
  }
}

/**
 * Asserts that `expression` is falsy and narrows its TypeScript type.
 *
 * @param expression Expression expected to be falsy.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `expression` is truthy.
 *
 * @example
 * ```ts
 * import { assertFalse } from "ttunlov:test/asserts";
 *
 * assertFalse(false);
 * assertFalse(0);
 * ```
 */
export function assertFalse(
  expression: unknown,
  message?: string,
): asserts expression is false | 0 | "" | null | undefined {
  const isTruthy = Boolean(expression);
  if (isTruthy) {
    throw new AssertionError(
      message ?? "Expected falsy value, received " + formatValue(expression),
      {
        actual: expression,
        expected: false,
        operator: "assertFalse",
      },
    );
  }
}

/**
 * Asserts that `actual` is neither `null` nor `undefined`, narrowing it to
 * `NonNullable<T>`.
 *
 * @param actual Value expected to be non-nullish.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` is `null` or `undefined`.
 *
 * @example
 * ```ts
 * import { assertExists } from "ttunlov:test/asserts";
 *
 * const candidate: string | undefined = "ready";
 * assertExists(candidate);
 * console.log(candidate.toUpperCase());
 * ```
 */
export function assertExists<T>(actual: T, message?: string): asserts actual is NonNullable<T> {
  if (actual === null || actual === undefined) {
    throw new AssertionError(
      message ?? "Expected value to exist, received " + formatValue(actual),
      {
        actual,
        operator: "assertExists",
      },
    );
  }
}

/**
 * Asserts deep structural equality between `actual` and `expected`.
 *
 * @param actual Observed value.
 * @param expected Expected value.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` and `expected` are not deeply equal.
 *
 * @example
 * ```ts
 * import { assertEquals } from "ttunlov:test/asserts";
 *
 * assertEquals({ a: 1, b: [2, 3] }, { a: 1, b: [2, 3] });
 * ```
 */
export function assertEquals<T>(actual: T, expected: T, message?: string): void {
  assertDeepEquality(actual, expected, false, message);
}

/**
 * Asserts `actual` and `unexpected` are not deeply equal.
 *
 * @param actual Observed value.
 * @param unexpected Value that `actual` must not deeply equal.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` and `unexpected` are deeply equal.
 *
 * @example
 * ```ts
 * import { assertNotEquals } from "ttunlov:test/asserts";
 *
 * assertNotEquals([1, 2], [1, 3]);
 * ```
 */
export function assertNotEquals<T>(actual: T, unexpected: T, message?: string): void {
  assertDeepEquality(actual, unexpected, true, message);
}

/**
 * Asserts strict identity using `Object.is(actual, expected)` and narrows
 * `actual` to `T`.
 *
 * @param actual Observed value.
 * @param expected Expected value.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `Object.is(actual, expected)` is `false`.
 *
 * @example
 * ```ts
 * import { assertStrictEquals } from "ttunlov:test/asserts";
 *
 * const value: unknown = 42;
 * assertStrictEquals(value, 42);
 * ```
 */
export function assertStrictEquals<T>(
  actual: unknown,
  expected: T,
  message?: string,
): asserts actual is T {
  if (!Object.is(actual, expected)) {
    throw new AssertionError(
      message ?? "Expected " + formatValue(actual) + " to strictly equal " + formatValue(expected),
      {
        actual,
        expected,
        operator: "assertStrictEquals",
      },
    );
  }
}

/**
 * Asserts that `actual` and `unexpected` are not strictly identical under
 * `Object.is()`.
 *
 * @param actual Observed value.
 * @param unexpected Value that `actual` must not strictly equal.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `Object.is(actual, unexpected)` is `true`.
 *
 * @example
 * ```ts
 * import { assertNotStrictEquals } from "ttunlov:test/asserts";
 *
 * assertNotStrictEquals({ a: 1 }, { a: 1 });
 * ```
 */
export function assertNotStrictEquals<T>(actual: T, unexpected: T, message?: string): void {
  if (Object.is(actual, unexpected)) {
    throw new AssertionError(
      message ??
        "Expected " + formatValue(actual) + " not to strictly equal " + formatValue(unexpected),
      {
        actual,
        expected: unexpected,
        operator: "assertNotStrictEquals",
      },
    );
  }
}

/**
 * Asserts that `actual` is an instance of `expectedConstructor` and narrows its
 * TypeScript type.
 *
 * @param actual Value to test.
 * @param expectedConstructor Expected constructor or class.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` is not an instance of `expectedConstructor`.
 *
 * @example
 * ```ts
 * import { assertInstanceOf } from "ttunlov:test/asserts";
 *
 * const value: unknown = new URL("https://example.test/");
 * assertInstanceOf(value, URL);
 * console.log(value.hostname);
 * ```
 */
export function assertInstanceOf<Constructor extends new (...argumentsList: never[]) => unknown>(
  actual: unknown,
  expectedConstructor: Constructor,
  message?: string,
): asserts actual is InstanceType<Constructor> {
  if (!(actual instanceof expectedConstructor)) {
    throw new AssertionError(
      message ??
        "Expected " + formatValue(actual) + " to be instance of " + expectedConstructor.name,
      {
        actual,
        expected: expectedConstructor,
        operator: "assertInstanceOf",
      },
    );
  }
}

/**
 * Asserts that `actual` is not an instance of `unexpectedConstructor`.
 *
 * @param actual Value to test.
 * @param unexpectedConstructor Constructor that `actual` must not inherit from.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual instanceof unexpectedConstructor` is `true`.
 *
 * @example
 * ```ts
 * import { assertNotInstanceOf } from "ttunlov:test/asserts";
 *
 * assertNotInstanceOf(new Error("ok"), TypeError);
 * ```
 */
export function assertNotInstanceOf(
  actual: unknown,
  unexpectedConstructor: new (...argumentsList: never[]) => unknown,
  message?: string,
): void {
  if (actual instanceof unexpectedConstructor) {
    throw new AssertionError(
      message ??
        "Expected " + formatValue(actual) + " not to be instance of " + unexpectedConstructor.name,
      {
        actual,
        expected: unexpectedConstructor,
        operator: "assertNotInstanceOf",
      },
    );
  }
}

/**
 * Asserts that `error` is an `Error` instance (optionally matching
 * `expectedError`) and narrows `error` to `ErrorType`.
 *
 * @param error Caught value to validate.
 * @param expectedError Optional substring, `RegExp`, or `Error` constructor.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `error` is not an `Error` or does not match `expectedError`.
 *
 * @example
 * ```ts
 * import { assertIsError } from "ttunlov:test/asserts";
 *
 * const caught: unknown = new RangeError("out of bounds");
 * assertIsError(caught, RangeError);
 * console.log(caught.message);
 * ```
 */
export function assertIsError<ErrorType extends Error>(
  error: unknown,
  expectedConstructor: new (...argumentsList: never[]) => ErrorType,
  message?: string,
): asserts error is ErrorType;
export function assertIsError(
  error: unknown,
  expectedError?: ExpectedErrorMatcher,
  message?: string,
): asserts error is Error;
export function assertIsError(
  error: unknown,
  expectedError?: ExpectedErrorMatcher,
  message?: string,
): asserts error is Error {
  if (!(error instanceof Error) || !matchesExpectedError(error, expectedError)) {
    const suffix = expectedError === undefined ? "" : " matching " + formatValue(expectedError);
    throw new AssertionError(
      message ?? "Expected Error" + suffix + ", received " + formatValue(error),
      {
        actual: error,
        expected: expectedError ?? Error,
        operator: "assertIsError",
      },
    );
  }
}

/**
 * Asserts that `actual` is a plain key-value record (`Object.prototype` or
 * `null` prototype, excluding arrays and class instances) and narrows it to
 * `Record<string, unknown>`.
 *
 * @param actual Value to test.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` is not a plain record.
 *
 * @example
 * ```ts
 * import { assertPlainRecord } from "ttunlov:test/asserts";
 *
 * const parsed: unknown = JSON.parse('{"ok":true}');
 * assertPlainRecord(parsed);
 * console.log(parsed["ok"]);
 * ```
 */
export function assertPlainRecord(
  actual: unknown,
  message?: string,
): asserts actual is Record<string, unknown> {
  if (!isPlainRecord(actual)) {
    throw new AssertionError(message ?? "Expected plain record, received " + formatValue(actual), {
      actual,
      operator: "assertPlainRecord",
    });
  }
}

/**
 * Asserts that `actual` is an array and narrows it to `readonly unknown[]`.
 *
 * @param actual Value to test.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` is not an array.
 *
 * @example
 * ```ts
 * import { assertArray } from "ttunlov:test/asserts";
 *
 * const parsed: unknown = JSON.parse("[1,2,3]");
 * assertArray(parsed);
 * console.log(parsed.length);
 * ```
 */
export function assertArray(
  actual: unknown,
  message?: string,
): asserts actual is readonly unknown[] {
  if (!Array.isArray(actual)) {
    throw new AssertionError(message ?? "Expected array, received " + formatValue(actual), {
      actual,
      operator: "assertArray",
    });
  }
}

/**
 * Asserts that `actual` is a plain object matching every key-value pair in
 * `expectedSubset` recursively.
 *
 * @param actual Observed object.
 * @param expectedSubset Expected subset of properties.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` does not match `expectedSubset`.
 *
 * @example
 * ```ts
 * import { assertObjectMatch } from "ttunlov:test/asserts";
 *
 * assertObjectMatch({ a: 1, b: { c: 2, d: 3 } }, { b: { c: 2 } });
 * ```
 */
export function assertObjectMatch(
  actual: Readonly<Record<string, unknown>>,
  expectedSubset: Readonly<Record<string, unknown>>,
  message?: string,
): void {
  if (!matchesSubset(actual, expectedSubset)) {
    throw new AssertionError(
      message ??
        "Expected " + formatValue(actual) + " to match object " + formatValue(expectedSubset),
      {
        actual,
        expected: expectedSubset,
        operator: "assertObjectMatch",
      },
    );
  }
}

/**
 * Asserts that `actual` contains every element in `expectedItems` using deep
 * structural equality.
 *
 * @param actual Array to search.
 * @param expectedItems Elements expected to appear in `actual`.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When any item in `expectedItems` is missing from `actual`.
 *
 * @example
 * ```ts
 * import { assertArrayIncludes } from "ttunlov:test/asserts";
 *
 * assertArrayIncludes([{ id: 1 }, { id: 2 }], [{ id: 2 }]);
 * ```
 */
export function assertArrayIncludes<T>(
  actual: readonly T[],
  expectedItems: readonly T[],
  message?: string,
): void {
  for (const expectedItem of expectedItems) {
    const found = actual.some((entry) => deepEqual(entry, expectedItem));
    if (!found) {
      throw new AssertionError(
        message ?? "Expected " + formatValue(actual) + " to include " + formatValue(expectedItems),
        {
          actual,
          expected: expectedItems,
          operator: "assertArrayIncludes",
        },
      );
    }
  }
}

/**
 * Asserts that `actual` contains `expectedSubstring`.
 *
 * @param actual Observed string.
 * @param expectedSubstring Substring expected to appear in `actual`.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual` does not include `expectedSubstring`.
 *
 * @example
 * ```ts
 * import { assertStringIncludes } from "ttunlov:test/asserts";
 *
 * assertStringIncludes("hello world", "world");
 * ```
 */
export function assertStringIncludes(
  actual: string,
  expectedSubstring: string,
  message?: string,
): void {
  if (!actual.includes(expectedSubstring)) {
    throw new AssertionError(
      message ??
        "Expected " + formatValue(actual) + " to include " + formatValue(expectedSubstring),
      {
        actual,
        expected: expectedSubstring,
        operator: "assertStringIncludes",
      },
    );
  }
}

/**
 * Asserts that `actual` matches regular expression `pattern`.
 *
 * @param actual Observed string.
 * @param pattern Regular expression to test.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `pattern.test(actual)` is `false`.
 *
 * @example
 * ```ts
 * import { assertMatch } from "ttunlov:test/asserts";
 *
 * assertMatch("ttunlov-1.0.0", /^ttunlov-\d+/u);
 * ```
 */
export function assertMatch(actual: string, pattern: RegExp, message?: string): void {
  if (!pattern.test(actual)) {
    throw new AssertionError(
      message ?? "Expected " + formatValue(actual) + " to match " + formatValue(pattern),
      {
        actual,
        expected: pattern,
        operator: "assertMatch",
      },
    );
  }
}

/**
 * Asserts that `actual` does not match regular expression `pattern`.
 *
 * @param actual Observed string.
 * @param pattern Regular expression that `actual` must not match.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `pattern.test(actual)` is `true`.
 *
 * @example
 * ```ts
 * import { assertNotMatch } from "ttunlov:test/asserts";
 *
 * assertNotMatch("hello", /\d+/u);
 * ```
 */
export function assertNotMatch(actual: string, pattern: RegExp, message?: string): void {
  if (pattern.test(actual)) {
    throw new AssertionError(
      message ?? "Expected " + formatValue(actual) + " not to match " + formatValue(pattern),
      {
        actual,
        expected: pattern,
        operator: "assertNotMatch",
      },
    );
  }
}

/**
 * Asserts that numeric `actual` and `expected` are within `options.tolerance`
 * (default `1e-7`).
 *
 * @param actual Observed number.
 * @param expected Target number.
 * @param options Optional tolerance and custom failure message.
 * @throws `AssertionError` When `Math.abs(actual - expected) > tolerance` or either operand is `NaN`.
 *
 * @example
 * ```ts
 * import { assertAlmostEquals } from "ttunlov:test/asserts";
 *
 * assertAlmostEquals(0.1 + 0.2, 0.3);
 * assertAlmostEquals(3.14, 3.14159, { tolerance: 0.01 });
 * ```
 */
export function assertAlmostEquals(
  actual: number,
  expected: number,
  options?: AssertAlmostEqualsOptions,
): void {
  const tolerance = options?.tolerance ?? DEFAULT_ALMOST_EQUALS_TOLERANCE;
  if (Number.isNaN(tolerance) || tolerance < 0) {
    throw new RangeError("Tolerance must be a non-negative number");
  }
  if (Object.is(actual, expected)) {
    return;
  }
  const difference = Math.abs(actual - expected);
  if (Number.isNaN(difference) || difference > tolerance) {
    throw new AssertionError(
      options?.message ??
        "Expected " +
          String(actual) +
          " to be within " +
          String(tolerance) +
          " of " +
          String(expected),
      {
        actual,
        expected,
        operator: "assertAlmostEquals",
      },
    );
  }
}

/**
 * Asserts that `actual` is strictly greater than `expected`.
 *
 * @param actual Observed number or bigint.
 * @param expected Lower bound.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual <= expected`.
 *
 * @example
 * ```ts
 * import { assertGreater } from "ttunlov:test/asserts";
 *
 * assertGreater(10, 5);
 * ```
 */
export function assertGreater<T extends number | bigint>(
  actual: T,
  expected: T,
  message?: string,
): void {
  assertNumericOrder(
    actual,
    expected,
    actual > expected,
    "assertGreater",
    "to be greater than",
    message,
  );
}

/**
 * Asserts that `actual` is greater than or equal to `expected`.
 *
 * @param actual Observed number or bigint.
 * @param expected Lower bound.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual < expected`.
 *
 * @example
 * ```ts
 * import { assertGreaterOrEqual } from "ttunlov:test/asserts";
 *
 * assertGreaterOrEqual(10, 10);
 * ```
 */
export function assertGreaterOrEqual<T extends number | bigint>(
  actual: T,
  expected: T,
  message?: string,
): void {
  assertNumericOrder(
    actual,
    expected,
    actual >= expected,
    "assertGreaterOrEqual",
    "to be greater than or equal to",
    message,
  );
}

/**
 * Asserts that `actual` is strictly less than `expected`.
 *
 * @param actual Observed number or bigint.
 * @param expected Upper bound.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual >= expected`.
 *
 * @example
 * ```ts
 * import { assertLess } from "ttunlov:test/asserts";
 *
 * assertLess(3, 7);
 * ```
 */
export function assertLess<T extends number | bigint>(
  actual: T,
  expected: T,
  message?: string,
): void {
  assertNumericOrder(actual, expected, actual < expected, "assertLess", "to be less than", message);
}

/**
 * Asserts that `actual` is less than or equal to `expected`.
 *
 * @param actual Observed number or bigint.
 * @param expected Upper bound.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `actual > expected`.
 *
 * @example
 * ```ts
 * import { assertLessOrEqual } from "ttunlov:test/asserts";
 *
 * assertLessOrEqual(3, 3);
 * ```
 */
export function assertLessOrEqual<T extends number | bigint>(
  actual: T,
  expected: T,
  message?: string,
): void {
  assertNumericOrder(
    actual,
    expected,
    actual <= expected,
    "assertLessOrEqual",
    "to be less than or equal to",
    message,
  );
}

/**
 * Asserts synchronous throw matching optional string, `RegExp`, or constructor.
 *
 * @param callback Function expected to throw synchronously.
 * @param expectedError Optional substring, `RegExp`, or `Error` constructor to
 *   match against the thrown value.
 * @param message Optional custom failure message.
 * @returns The thrown value.
 * @throws `AssertionError` When `callback` does not throw or the thrown value
 *   does not match `expectedError`.
 *
 * @example
 * ```ts
 * import { assertThrows } from "ttunlov:test/asserts";
 *
 * assertThrows(() => {
 *   throw new RangeError("out of bounds");
 * }, RangeError);
 * ```
 */
export function assertThrows(
  callback: () => unknown,
  expectedError?: ExpectedErrorMatcher,
  message?: string,
): unknown {
  const { didThrow, thrownValue } = captureThrown(callback);
  return assertErrorMatched(
    didThrow,
    thrownValue,
    expectedError,
    message,
    "Expected function to throw",
    "assertThrows",
  );
}

/**
 * Asserts async rejection matching optional string, `RegExp`, or constructor.
 *
 * @param callback Async function expected to return a rejecting promise.
 * @param expectedError Optional substring, `RegExp`, or `Error` constructor to
 *   match against the rejection reason.
 * @param message Optional custom failure message.
 * @returns Promise resolving to the rejection reason.
 * @throws `AssertionError` When the promise resolves or rejects with a value
 *   that does not match `expectedError`.
 *
 * @example
 * ```ts
 * import { assertRejects } from "ttunlov:test/asserts";
 *
 * await assertRejects(async () => {
 *   throw new Error("boom");
 * }, /boom/);
 * ```
 */
export async function assertRejects(
  callback: () => Promise<unknown>,
  expectedError?: ExpectedErrorMatcher,
  message?: string,
): Promise<unknown> {
  let didReject = false;
  let rejectionReason: unknown;
  try {
    await callback();
  } catch (caught: unknown) {
    didReject = true;
    rejectionReason = caught;
  }
  return assertErrorMatched(
    didReject,
    rejectionReason,
    expectedError,
    message,
    "Expected promise to reject",
    "assertRejects",
  );
}

/**
 * Unconditionally throws an `AssertionError`.
 *
 * @param message Optional custom failure message.
 * @throws `AssertionError` Always thrown.
 *
 * @example
 * ```ts
 * import { assertThrows, fail } from "ttunlov:test/asserts";
 *
 * assertThrows(() => {
 *   fail("unexpected branch");
 * }, "unexpected branch");
 * ```
 */
export function fail(message?: string): never {
  throw new AssertionError(message ?? "Failed assertion", { operator: "fail" });
}

/**
 * Marks a code path as unreachable and unconditionally throws an
 * `AssertionError`.
 *
 * @param message Optional custom failure message.
 * @throws `AssertionError` Always thrown.
 *
 * @example
 * ```ts
 * import { assertThrows, unreachable } from "ttunlov:test/asserts";
 *
 * assertThrows(() => {
 *   unreachable("exhaustiveness guard");
 * }, "exhaustiveness guard");
 * ```
 */
export function unreachable(message?: string): never {
  throw new AssertionError(message ?? "Unreachable code path executed", {
    operator: "unreachable",
  });
}

/**
 * Marks a code path as not yet implemented and unconditionally throws an
 * `AssertionError`.
 *
 * @param message Optional custom failure message.
 * @throws `AssertionError` Always thrown.
 *
 * @example
 * ```ts
 * import { assertThrows, unimplemented } from "ttunlov:test/asserts";
 *
 * assertThrows(() => {
 *   unimplemented("pending feature");
 * }, "pending feature");
 * ```
 */
export function unimplemented(message?: string): never {
  throw new AssertionError(message ?? "Unimplemented code path executed", {
    operator: "unimplemented",
  });
}
