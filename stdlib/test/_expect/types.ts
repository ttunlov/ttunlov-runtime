/**
 * Matcher and asymmetric-matcher interfaces for `ttunlov:test/expect`.
 *
 * @module ttunlov:test/_expect/types
 * @internal
 */
import type { ExpectedErrorMatcher } from "ttunlov:test/_internal/assertions";

/**
 * Composable asymmetric matcher returned by `expect.any()`, `expect.anything()`,
 * `expect.objectContaining()`, and sibling helpers.
 *
 * @example
 * ```ts
 * import type { AsymmetricMatcher } from "ttunlov:test/expect";
 * import { expect } from "ttunlov:test/expect";
 *
 * const matcher: AsymmetricMatcher = expect.any(Number);
 * expect({ count: 3 }).toEqual({ count: matcher });
 * ```
 */
export interface AsymmetricMatcher {
  /**
   * Human-readable matcher description used in failure diagnostics.
   */
  readonly description: string;
  /**
   * Evaluates whether `actual` satisfies this asymmetric matcher.
   *
   * @param actual Candidate value to test.
   * @returns `true` if `actual` matches.
   */
  readonly matches: (actual: unknown) => boolean;
}

/**
 * Negated asymmetric matcher factories exposed at `expect.not`.
 *
 * @example
 * ```ts
 * import { expect } from "ttunlov:test/expect";
 *
 * expect({ tag: "stable" }).toEqual({ tag: expect.not.stringContaining("beta") });
 * ```
 */
export interface NegatedAsymmetricMatchers {
  /**
   * Matches values that are not arrays containing every item in `expectedItems`.
   *
   * @param expectedItems Elements that must not all be present.
   * @returns Asymmetric matcher.
   */
  readonly arrayContaining: (expectedItems: readonly unknown[]) => AsymmetricMatcher;
  /**
   * Matches values that do not match every property in `expectedSubset`.
   *
   * @param expectedSubset Subset of properties that must not all match.
   * @returns Asymmetric matcher.
   */
  readonly objectContaining: (
    expectedSubset: Readonly<Record<string, unknown>>,
  ) => AsymmetricMatcher;
  /**
   * Matches values that are not strings containing `expectedSubstring`.
   *
   * @param expectedSubstring Substring that must not appear.
   * @returns Asymmetric matcher.
   */
  readonly stringContaining: (expectedSubstring: string) => AsymmetricMatcher;
  /**
   * Matches values that are not strings matching `pattern`.
   *
   * @param pattern Substring or regular expression that must not match.
   * @returns Asymmetric matcher.
   */
  readonly stringMatching: (pattern: string | RegExp) => AsymmetricMatcher;
}

/**
 * Callable `expect()` entrypoint with attached asymmetric matcher factories.
 *
 * @example
 * ```ts
 * import { expect } from "ttunlov:test/expect";
 *
 * expect({ id: 1, name: "ttunlov" }).toEqual({
 *   id: expect.any(Number),
 *   name: expect.stringContaining("unlov"),
 * });
 * ```
 */
export interface ExpectFunction {
  <T>(actual: T): Matchers<T>;
  /**
   * Matches any value constructed by `expectedConstructor` (or matching its
   * primitive type for `String`, `Number`, `Boolean`, `BigInt`, `Symbol`, `Function`).
   *
   * @param expectedConstructor Constructor or primitive wrapper.
   * @returns Asymmetric matcher.
   */
  readonly any: (
    expectedConstructor: new (...argumentsList: never[]) => unknown,
  ) => AsymmetricMatcher;
  /**
   * Matches any non-`null`, non-`undefined` value.
   *
   * @returns Asymmetric matcher.
   */
  readonly anything: () => AsymmetricMatcher;
  /**
   * Matches arrays containing every element in `expectedItems`.
   *
   * @param expectedItems Elements expected to appear.
   * @returns Asymmetric matcher.
   */
  readonly arrayContaining: (expectedItems: readonly unknown[]) => AsymmetricMatcher;
  /**
   * Matches numbers within `precisionDigits` decimal digits of `expected`.
   *
   * @param expected Target number.
   * @param precisionDigits Number of decimal digits (default `2`).
   * @returns Asymmetric matcher.
   */
  readonly closeTo: (expected: number, precisionDigits?: number) => AsymmetricMatcher;
  /**
   * Negated asymmetric matcher factories.
   */
  readonly not: NegatedAsymmetricMatchers;
  /**
   * Matches objects containing every key-value pair in `expectedSubset`.
   *
   * @param expectedSubset Subset of expected properties.
   * @returns Asymmetric matcher.
   */
  readonly objectContaining: (
    expectedSubset: Readonly<Record<string, unknown>>,
  ) => AsymmetricMatcher;
  /**
   * Matches strings containing `expectedSubstring`.
   *
   * @param expectedSubstring Substring expected to appear.
   * @returns Asymmetric matcher.
   */
  readonly stringContaining: (expectedSubstring: string) => AsymmetricMatcher;
  /**
   * Matches strings matching `pattern`.
   *
   * @param pattern Substring or regular expression to match.
   * @returns Asymmetric matcher.
   */
  readonly stringMatching: (pattern: string | RegExp) => AsymmetricMatcher;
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
   * Asserts that an array or iterable contains an element deeply equal to
   * `expectedItem` (supporting asymmetric matchers).
   *
   * @param expectedItem Element expected to match deeply.
   */
  readonly toContainEqual: (expectedItem: unknown) => void;
  /**
   * Asserts that string `actual` ends with `expectedSuffix`.
   *
   * @param expectedSuffix Suffix expected at the end of `actual`.
   */
  readonly toEndWith: (expectedSuffix: string) => void;
  /**
   * Asserts deep structural equality between `actual` and `expected`
   * (supporting asymmetric matchers).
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
   * Asserts that `actual` has a nested property at `keyPath` (dot-separated
   * string or path array), optionally asserting deep equality with `expectedValue`.
   *
   * @param keyPath Property path as a dot-delimited string or array of keys.
   * @param expectedValue Optional expected value at `keyPath`.
   */
  readonly toHaveProperty: (
    keyPath: string | readonly PropertyKey[],
    ...expectedValue: readonly [] | readonly [unknown]
  ) => void;
  /**
   * Asserts that string `actual` matches substring or `RegExp` `pattern`.
   *
   * @param pattern Substring or regular expression to match.
   */
  readonly toMatch: (pattern: string | RegExp) => void;
  /**
   * Asserts that `actual` is an object matching all properties in
   * `expectedSubset` recursively (supporting asymmetric matchers).
   *
   * @param expectedSubset Subset of expected key-value pairs.
   */
  readonly toMatchObject: (expectedSubset: Readonly<Record<string, unknown>>) => void;
  /**
   * Asserts that string `actual` starts with `expectedPrefix`.
   *
   * @param expectedPrefix Prefix expected at the start of `actual`.
   */
  readonly toStartWith: (expectedPrefix: string) => void;
  /**
   * Asserts strict deep equality checking prototype identity, sparse array
   * holes, and explicit `undefined` properties (supporting asymmetric matchers).
   *
   * @param expected Expected value.
   */
  readonly toStrictEqual: (expected: unknown) => void;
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
   * Asserts that the settled array or iterable contains an element deeply equal
   * to `expectedItem`.
   *
   * @param expectedItem Element expected to match deeply.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toContainEqual: (expectedItem: unknown) => Promise<void>;
  /**
   * Asserts that the settled string ends with `expectedSuffix`.
   *
   * @param expectedSuffix Suffix expected at the end of the settled string.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toEndWith: (expectedSuffix: string) => Promise<void>;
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
   * Asserts that the settled value has a nested property at `keyPath` and
   * optionally matches `expectedValue`.
   *
   * @param keyPath Property path as a dot-delimited string or array of keys.
   * @param expectedValue Optional expected value at `keyPath`.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toHaveProperty: (
    keyPath: string | readonly PropertyKey[],
    ...expectedValue: readonly [] | readonly [unknown]
  ) => Promise<void>;
  /**
   * Asserts that the settled string matches `pattern`.
   *
   * @param pattern Substring or regular expression to match.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toMatch: (pattern: string | RegExp) => Promise<void>;
  /**
   * Asserts that the settled object matches `expectedSubset`.
   *
   * @param expectedSubset Subset of expected key-value pairs.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toMatchObject: (expectedSubset: Readonly<Record<string, unknown>>) => Promise<void>;
  /**
   * Asserts that the settled string starts with `expectedPrefix`.
   *
   * @param expectedPrefix Prefix expected at the start of the settled string.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toStartWith: (expectedPrefix: string) => Promise<void>;
  /**
   * Asserts strict deep equality on the settled value.
   *
   * @param expected Expected value.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toStrictEqual: (expected: unknown) => Promise<void>;
  /**
   * Asserts that the settled rejection reason matches `expectedError`.
   *
   * @param expectedError Optional substring, `RegExp`, or `Error` constructor.
   * @returns Promise that resolves if the assertion passes.
   */
  readonly toThrow: (expectedError?: ExpectedErrorMatcher) => Promise<void>;
}
