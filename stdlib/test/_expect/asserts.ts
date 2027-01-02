/**
 * Standalone assertion helpers for `ttunlov:test/expect`.
 *
 * @module
 * @internal
 */
import type { ExpectedErrorMatcher } from "ttunlov:test/_expect/types";
import { deepEqual } from "ttunlov:shared/values";
import {
  AssertionError,
  captureThrown,
  formatValue,
  matchesExpectedError,
} from "ttunlov:test/_expect/types";

/**
 * Asserts truthiness and narrows TypeScript types (`asserts condition`).
 *
 * @param condition Expression expected to be truthy.
 * @param message Optional custom failure message.
 * @throws `AssertionError` When `condition` is falsy.
 *
 * @example
 * ```ts
 * import { assert, expect } from "ttunlov:test/expect";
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
 * import { assertEquals } from "ttunlov:test/expect";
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
 * import { assertNotEquals } from "ttunlov:test/expect";
 *
 * assertNotEquals([1, 2], [1, 3]);
 * ```
 */
export function assertNotEquals<T>(actual: T, unexpected: T, message?: string): void {
  assertDeepEquality(actual, unexpected, true, message);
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
 * import { assertThrows } from "ttunlov:test/expect";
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
 * import { assertRejects } from "ttunlov:test/expect";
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
