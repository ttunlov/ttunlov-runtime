/**
 * Shared matcher interfaces, error types, and formatting helpers for `ttunlov:test/expect`.
 *
 * @module
 * @internal
 */
import { prettyPrint } from "ttunlov:shared/values";

/**
 * Constructor type accepted when matching thrown or rejected `Error` instances.
 *
 * @example
 * ```ts
 * import type { ErrorConstructorLike } from "ttunlov:test/expect";
 * import { assertThrows } from "ttunlov:test/expect";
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
 * `assertThrows()`, and `assertRejects()`: a substring, `RegExp`, or `Error`
 * constructor.
 *
 * @example
 * ```ts
 * import type { ExpectedErrorMatcher } from "ttunlov:test/expect";
 * import { assertThrows } from "ttunlov:test/expect";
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
 * import { AssertionError, expect } from "ttunlov:test/expect";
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
 * Fluent assertion matchers returned by `expect(actual)`.
 *
 * @example
 * ```ts
 * import type { Matchers } from "ttunlov:test/expect";
 * import { expect } from "ttunlov:test/expect";
 *
 * const matcher: Matchers<number> = expect(42);
 * matcher.toBeGreaterThan(10);
 * matcher.not.toBe(0);
 * ```
 */
export interface Matchers<T> {
  /**
   * Negates the result of the next matcher.
   */
  readonly not: Matchers<T>;
  /**
   * Asserts the promise rejects and exposes async matchers on the rejection
   * reason.
   */
  readonly rejects: AsyncMatchers<unknown>;
  /**
   * Unwraps a fulfilled promise and exposes async matchers on the resolved
   * value.
   */
  readonly resolves: AsyncMatchers<Awaited<T>>;
  /**
   * Asserts strict identity using `Object.is(actual, expected)`.
   *
   * @param expected Expected value.
   */
  readonly toBe: (expected: unknown) => void;
  /**
   * Asserts that numeric `actual` is within floating-point tolerance of
   * `expected`.
   *
   * @param expected Target number.
   * @param precisionDigits Optional number of decimal digits to check.
   * @default `2`
   */
  readonly toBeCloseTo: (expected: number, precisionDigits?: number) => void;
  /**
   * Asserts that `actual !== undefined`.
   */
  readonly toBeDefined: () => void;
  /**
   * Asserts that `actual` is falsy.
   */
  readonly toBeFalsy: () => void;
  /**
   * Asserts that numeric `actual` is strictly greater than `expected`.
   *
   * @param expected Lower bound.
   */
  readonly toBeGreaterThan: (expected: number) => void;
  /**
   * Asserts that numeric `actual` is greater than or equal to `expected`.
   *
   * @param expected Lower bound.
   */
  readonly toBeGreaterThanOrEqual: (expected: number) => void;
  /**
   * Asserts that `actual instanceof expectedConstructor`.
   *
   * @param expectedConstructor Constructor function or class.
   */
  readonly toBeInstanceOf: (
    expectedConstructor: new (...argumentsList: never[]) => unknown,
  ) => void;
  /**
   * Asserts that numeric `actual` is strictly less than `expected`.
   *
   * @param expected Upper bound.
   */
  readonly toBeLessThan: (expected: number) => void;
  /**
   * Asserts that numeric `actual` is less than or equal to `expected`.
   *
   * @param expected Upper bound.
   */
  readonly toBeLessThanOrEqual: (expected: number) => void;
  /**
   * Asserts that `actual` is `NaN`.
   */
  readonly toBeNaN: () => void;
  /**
   * Asserts that `actual === null`.
   */
  readonly toBeNull: () => void;
  /**
   * Asserts that `actual` is truthy.
   */
  readonly toBeTruthy: () => void;
  /**
   * Asserts that `actual === undefined`.
   */
  readonly toBeUndefined: () => void;
  /**
   * Asserts that a string, array, or `Set` contains `expectedItem`.
   *
   * @param expectedItem Substring or element expected to be present.
   */
  readonly toContain: (expectedItem: unknown) => void;
  /**
   * Asserts deep structural equality between `actual` and `expected`.
   *
   * @param expected Expected value.
   */
  readonly toEqual: (expected: unknown) => void;
  /**
   * Asserts that `actual` has a numeric `.length` equal to `expectedLength`.
   *
   * @param expectedLength Expected length.
   */
  readonly toHaveLength: (expectedLength: number) => void;
  /**
   * Asserts that string `actual` matches substring or `RegExp` `pattern`.
   *
   * @param pattern Substring or regular expression to match.
   */
  readonly toMatch: (pattern: string | RegExp) => void;
  /**
   * Asserts that `actual` is a plain object matching all properties in
   * `expectedSubset` recursively.
   *
   * @param expectedSubset Subset of expected key-value pairs.
   */
  readonly toMatchObject: (expectedSubset: Readonly<Record<string, unknown>>) => void;
  /**
   * Invokes function `actual` and asserts that it throws synchronously,
   * optionally matching `expectedError`.
   *
   * @param expectedError Optional substring, `RegExp`, or `Error` constructor.
   */
  readonly toThrow: (expectedError?: ExpectedErrorMatcher) => void;
}

/**
 * Promise-returning assertion matchers returned by `expect(promise).resolves`
 * and `expect(promise).rejects`.
 *
 * @example
 * ```ts
 * import type { AsyncMatchers } from "ttunlov:test/expect";
 * import { expect } from "ttunlov:test/expect";
 *
 * const matcher: AsyncMatchers<string> = expect(Promise.resolve("ok")).resolves;
 * await matcher.toBe("ok");
 * ```
 */
export interface AsyncMatchers<T> {
  /**
   * Negates the result of the next async matcher.
   */
  readonly not: AsyncMatchers<T>;
  /**
   * Asserts strict identity (`Object.is`) on the settled value.
   *
   * @param expected Expected value.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toBe: (expected: unknown) => Promise<void>;
  /**
   * Asserts that the settled value is not `undefined`.
   *
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toBeDefined: () => Promise<void>;
  /**
   * Asserts that the settled value is falsy.
   *
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toBeFalsy: () => Promise<void>;
  /**
   * Asserts that the settled value is an instance of `expectedConstructor`.
   *
   * @param expectedConstructor Constructor function or class.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toBeInstanceOf: (
    expectedConstructor: new (...argumentsList: never[]) => unknown,
  ) => Promise<void>;
  /**
   * Asserts that the settled value is `null`.
   *
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toBeNull: () => Promise<void>;
  /**
   * Asserts that the settled value is truthy.
   *
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toBeTruthy: () => Promise<void>;
  /**
   * Asserts that the settled value is `undefined`.
   *
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toBeUndefined: () => Promise<void>;
  /**
   * Asserts that the settled string, array, or `Set` contains `expectedItem`.
   *
   * @param expectedItem Substring or element expected to be present.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toContain: (expectedItem: unknown) => Promise<void>;
  /**
   * Asserts deep structural equality on the settled value.
   *
   * @param expected Expected value.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toEqual: (expected: unknown) => Promise<void>;
  /**
   * Asserts that the settled value has `.length === expectedLength`.
   *
   * @param expectedLength Expected length.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toHaveLength: (expectedLength: number) => Promise<void>;
  /**
   * Asserts that the settled string matches `pattern`.
   *
   * @param pattern Substring or regular expression to match.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toMatch: (pattern: string | RegExp) => Promise<void>;
  /**
   * Asserts that the settled plain object matches `expectedSubset`.
   *
   * @param expectedSubset Subset of expected key-value pairs.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toMatchObject: (expectedSubset: Readonly<Record<string, unknown>>) => Promise<void>;
  /**
   * Asserts that the settled rejection reason matches `expectedError`.
   *
   * @param expectedError Optional substring, `RegExp`, or `Error` constructor.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toThrow: (expectedError?: ExpectedErrorMatcher) => Promise<void>;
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
    const text = thrown instanceof Error ? thrown.message : String(thrown);
    return text.includes(expectedError);
  }
  if (expectedError instanceof RegExp) {
    const text = thrown instanceof Error ? thrown.message : String(thrown);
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
