/**
 * Shared assertion error, formatting, and error-matching primitives for
 * `ttunlov:test/asserts` and `ttunlov:test/expect`.
 *
 * @module ttunlov:test/_internal/assertions
 * @internal
 */
import { coerceToString } from "ttunlov:shared/_values/guards";
import { prettyPrint } from "ttunlov:shared/values";

/**
 * Constructor type accepted when matching thrown or rejected `Error` instances.
 *
 * @example
 * ```ts
 * import type { ErrorConstructorLike } from "ttunlov:test/asserts";
 * import { assertThrows } from "ttunlov:test/asserts";
 *
 * const expectedError: ErrorConstructorLike = RangeError;
 * assertThrows(() => {
 *   throw new RangeError("out of bounds");
 * }, expectedError);
 * ```
 */
export type ErrorConstructorLike = new (...argumentsList: never[]) => Error;

/**
 * Pattern matched against a thrown or rejected error in `toThrow()`,
 * `assertThrows()`, `assertRejects()`, and `assertIsError()`: a substring,
 * `RegExp`, or `Error` constructor.
 *
 * @example
 * ```ts
 * import type { ExpectedErrorMatcher } from "ttunlov:test/asserts";
 * import { assertThrows } from "ttunlov:test/asserts";
 *
 * const matcher: ExpectedErrorMatcher = /invalid/;
 * assertThrows(() => {
 *   throw new SyntaxError("invalid token");
 * }, matcher);
 * ```
 */
export type ExpectedErrorMatcher = string | RegExp | ErrorConstructorLike;

/**
 * Error thrown on failed assertions, carrying the `actual`, `expected`, and
 * `operator` diagnostic fields.
 *
 * @example
 * ```ts
 * import { AssertionError } from "ttunlov:test/asserts";
 * import { expect } from "ttunlov:test/expect";
 *
 * try {
 *   expect(1).toBe(2);
 * } catch (error: unknown) {
 *   if (error instanceof AssertionError) {
 *     console.log(error.operator, error.actual, error.expected);
 *   }
 * }
 * ```
 */
export class AssertionError extends Error {
  /**
   * Actual value observed by the assertion.
   */
  readonly actual: unknown;
  /**
   * Expected value or matcher passed to the assertion.
   */
  readonly expected: unknown;
  /**
   * Name of the assertion or matcher operator that failed.
   *
   * @default `"assert"`
   */
  readonly operator: string;

  /**
   * Creates a new `AssertionError` with `name === "AssertionError"`.
   *
   * @param message Human-readable failure description.
   * @param options Optional `ErrorOptions` plus `actual`, `expected`, and `operator` metadata.
   */
  constructor(
    message?: string,
    options?: Readonly<ErrorOptions> & {
      readonly actual?: unknown;
      readonly expected?: unknown;
      readonly operator?: string;
    },
  ) {
    super(message, options);
    this.name = "AssertionError";
    this.actual = options?.actual;
    this.expected = options?.expected;
    this.operator = options?.operator ?? "assert";
  }
}

/**
 * Formats a runtime value in compact, uncolored form for assertion messages.
 *
 * @param value Value to format.
 * @returns Compact string representation.
 */
export function formatValue(value: unknown): string {
  return prettyPrint(value, { compact: true, useColor: false });
}

/**
 * Checks whether a thrown or rejected value satisfies an optional error matcher.
 *
 * @param thrown Thrown value or rejection reason.
 * @param expectedError Optional substring, `RegExp`, or `Error` constructor.
 * @returns `true` if `thrown` matches `expectedError`.
 */
export function matchesExpectedError(
  thrown: unknown,
  expectedError: ExpectedErrorMatcher | undefined,
): boolean {
  if (expectedError === undefined) {
    return true;
  }
  if (typeof expectedError === "string") {
    const text = thrown instanceof Error ? thrown.message : coerceToString(thrown);
    return text.includes(expectedError);
  }
  if (expectedError instanceof RegExp) {
    const text = thrown instanceof Error ? thrown.message : coerceToString(thrown);
    return expectedError.test(text);
  }
  return thrown instanceof expectedError;
}

/**
 * Invokes `callback` and captures any synchronously thrown value.
 *
 * @param callback Function to invoke.
 * @returns Whether the callback threw and the captured thrown value.
 */
export function captureThrown(callback: () => unknown): {
  readonly didThrow: boolean;
  readonly thrownValue: unknown;
} {
  try {
    callback();
    return { didThrow: false, thrownValue: undefined };
  } catch (caught: unknown) {
    return { didThrow: true, thrownValue: caught };
  }
}
