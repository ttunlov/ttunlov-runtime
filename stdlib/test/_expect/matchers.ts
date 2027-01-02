/**
 * Fluent synchronous and asynchronous `expect()` matchers for `ttunlov:test/expect`.
 *
 * @module ttunlov:test/_expect/matchers
 * @internal
 */
import type { AsyncMatchers, ExpectFunction, Matchers } from "ttunlov:test/_expect/types";
import type { ExpectedErrorMatcher } from "ttunlov:test/_internal/assertions";
import {
  matchAny,
  matchAnything,
  matchArrayContaining,
  matchCloseTo,
  matchesSubsetWithAsymmetric,
  matchesWithAsymmetric,
  matchObjectContaining,
  matchStringContaining,
  matchStringMatching,
} from "ttunlov:test/_expect/asymmetric";
import {
  AssertionError,
  captureThrown,
  formatValue,
  matchesExpectedError,
} from "ttunlov:test/_internal/assertions";

function checkCondition(
  passed: boolean,
  isNegated: boolean,
  operator: string,
  actual: unknown,
  expected: unknown,
  description: string,
): void {
  const effectivePassed = isNegated ? !passed : passed;
  if (!effectivePassed) {
    const prefix = isNegated ? "Expected NOT " : "Expected ";
    throw new AssertionError(prefix + description, {
      actual: actual,
      expected: expected,
      operator: isNegated ? "not." + operator : operator,
    });
  }
}

function requireNumber(value: unknown, operator: string): number {
  if (typeof value !== "number") {
    throw new AssertionError(
      "Expected a number for " + operator + ", received " + formatValue(value),
      {
        actual: value,
        operator: operator,
      },
    );
  }
  return value;
}

function checkToContain(actual: unknown, expectedItem: unknown, isNegated: boolean): void {
  let contains = false;
  if (typeof actual === "string" && typeof expectedItem === "string") {
    contains = actual.includes(expectedItem);
  } else if (Array.isArray(actual)) {
    for (let index = 0; index < actual.length; index += 1) {
      if (Object.is(actual[index], expectedItem)) {
        contains = true;
        break;
      }
    }
  } else if (actual instanceof Set) {
    contains = actual.has(expectedItem);
  }
  checkCondition(
    contains,
    isNegated,
    "toContain",
    actual,
    expectedItem,
    formatValue(actual) + " to contain " + formatValue(expectedItem),
  );
}

function iterableContainsEqual(actual: object, expectedItem: unknown): boolean {
  if (!(Symbol.iterator in actual)) {
    return false;
  }
  const iteratorFactory: unknown = Reflect.get(actual, Symbol.iterator);
  if (typeof iteratorFactory !== "function") {
    return false;
  }
  const iterator: unknown = Reflect.apply(iteratorFactory, actual, []);
  if (iterator === null || typeof iterator !== "object") {
    return false;
  }
  const nextMethod: unknown = Reflect.get(iterator, "next");
  if (typeof nextMethod !== "function") {
    return false;
  }
  while (true) {
    const step: unknown = Reflect.apply(nextMethod, iterator, []);
    if (step === null || typeof step !== "object" || Reflect.get(step, "done") === true) {
      return false;
    }
    if (matchesWithAsymmetric(Reflect.get(step, "value"), expectedItem, false)) {
      return true;
    }
  }
}

function checkToContainEqual(actual: unknown, expectedItem: unknown, isNegated: boolean): void {
  let contains = false;
  if (Array.isArray(actual)) {
    contains = actual.some((entry) => matchesWithAsymmetric(entry, expectedItem, false));
  } else if (actual !== null && typeof actual === "object") {
    contains = iterableContainsEqual(actual, expectedItem);
  }
  checkCondition(
    contains,
    isNegated,
    "toContainEqual",
    actual,
    expectedItem,
    formatValue(actual) + " to contain equal " + formatValue(expectedItem),
  );
}

function traversePropertyPath(
  root: unknown,
  segments: readonly PropertyKey[],
): { readonly exists: boolean; readonly value: unknown } {
  let current: unknown = root;
  for (const segment of segments) {
    if (
      current === null ||
      (typeof current !== "object" && typeof current !== "function") ||
      !(segment in current)
    ) {
      return { exists: false, value: undefined };
    }
    current = Reflect.get(current, segment);
  }
  return { exists: true, value: current };
}

function checkToHaveProperty(
  actual: unknown,
  keyPath: string | readonly PropertyKey[],
  expectedValue: readonly [] | readonly [unknown],
  isNegated: boolean,
): void {
  const segments: readonly PropertyKey[] =
    typeof keyPath === "string" ? keyPath.split(".") : keyPath;
  const resolved = traversePropertyPath(actual, segments);
  const hasExpected = expectedValue.length > 0;
  const passed =
    resolved.exists &&
    (!hasExpected || matchesWithAsymmetric(resolved.value, expectedValue[0], false));
  const valueSuffix = hasExpected ? " with value " + formatValue(expectedValue[0]) : "";
  checkCondition(
    passed,
    isNegated,
    "toHaveProperty",
    resolved.exists ? resolved.value : undefined,
    hasExpected ? expectedValue[0] : keyPath,
    formatValue(actual) + " to have property " + formatValue(keyPath) + valueSuffix,
  );
}

function checkToHaveLength(actual: unknown, expectedLength: number, isNegated: boolean): void {
  let actualLength: number | undefined;
  if (typeof actual === "string" || Array.isArray(actual)) {
    actualLength = actual.length;
  } else if (actual !== null && typeof actual === "object" && "length" in actual) {
    const candidate: unknown = Reflect.get(actual, "length");
    if (typeof candidate === "number") {
      actualLength = candidate;
    }
  }
  checkCondition(
    actualLength === expectedLength,
    isNegated,
    "toHaveLength",
    actualLength,
    expectedLength,
    "length " + formatValue(actualLength) + " to equal " + String(expectedLength),
  );
}

function checkToThrow(
  actual: unknown,
  expectedError: ExpectedErrorMatcher | undefined,
  isNegated: boolean,
): void {
  if (typeof actual !== "function") {
    throw new AssertionError("Expected a function for toThrow, received " + formatValue(actual), {
      actual: actual,
      operator: "toThrow",
    });
  }
  const { didThrow, thrownValue } = captureThrown(() => Reflect.apply(actual, undefined, []));
  const matched = didThrow && matchesExpectedError(thrownValue, expectedError);
  const errorSuffix = expectedError === undefined ? "" : " matching " + formatValue(expectedError);
  checkCondition(
    matched,
    isNegated,
    "toThrow",
    thrownValue,
    expectedError,
    "function to throw" + errorSuffix,
  );
}

function checkToMatch(actual: unknown, pattern: string | RegExp, isNegated: boolean): void {
  const matched =
    typeof actual === "string" &&
    (typeof pattern === "string" ? actual.includes(pattern) : pattern.test(actual));
  checkCondition(
    matched,
    isNegated,
    "toMatch",
    actual,
    pattern,
    formatValue(actual) + " to match " + formatValue(pattern),
  );
}

function checkToStartWith(actual: unknown, expectedPrefix: string, isNegated: boolean): void {
  const matched = typeof actual === "string" && actual.startsWith(expectedPrefix);
  checkCondition(
    matched,
    isNegated,
    "toStartWith",
    actual,
    expectedPrefix,
    formatValue(actual) + " to start with " + formatValue(expectedPrefix),
  );
}

function checkToEndWith(actual: unknown, expectedSuffix: string, isNegated: boolean): void {
  const matched = typeof actual === "string" && actual.endsWith(expectedSuffix);
  checkCondition(
    matched,
    isNegated,
    "toEndWith",
    actual,
    expectedSuffix,
    formatValue(actual) + " to end with " + formatValue(expectedSuffix),
  );
}

const ASYNC_MATCHER_NAMES = [
  "toBe",
  "toEndWith",
  "toEqual",
  "toStartWith",
  "toStrictEqual",
  "toBeTruthy",
  "toBeFalsy",
  "toBeNull",
  "toBeUndefined",
  "toBeDefined",
  "toContain",
  "toContainEqual",
  "toHaveLength",
  "toHaveProperty",
  "toMatch",
  "toMatchObject",
  "toBeInstanceOf",
] as const;

function createNumericMatchers(
  compare: (
    expected: number,
    operator: string,
    symbol: string,
    predicate: (numericActual: number) => boolean,
  ) => void,
): Pick<
  Matchers<unknown>,
  | "toBeCloseTo"
  | "toBeGreaterThan"
  | "toBeGreaterThanOrEqual"
  | "toBeLessThan"
  | "toBeLessThanOrEqual"
> {
  return {
    toBeGreaterThan: (expected: number): void => {
      compare(
        expected,
        "toBeGreaterThan",
        "greater than",
        (numericActual) => numericActual > expected,
      );
    },
    toBeGreaterThanOrEqual: (expected: number): void => {
      compare(
        expected,
        "toBeGreaterThanOrEqual",
        ">=",
        (numericActual) => numericActual >= expected,
      );
    },
    toBeLessThan: (expected: number): void => {
      compare(expected, "toBeLessThan", "less than", (numericActual) => numericActual < expected);
    },
    toBeLessThanOrEqual: (expected: number): void => {
      compare(expected, "toBeLessThanOrEqual", "<=", (numericActual) => numericActual <= expected);
    },
    toBeCloseTo: (expected: number, precisionDigits?: number): void => {
      const tolerance = Math.pow(10, -(precisionDigits ?? 2)) / 2;
      compare(
        expected,
        "toBeCloseTo",
        "close to",
        (numericActual) =>
          Object.is(numericActual, expected) || Math.abs(numericActual - expected) < tolerance,
      );
    },
  };
}

function createCoreMatchers<T>(
  actual: T,
  check: (
    passed: boolean,
    operator: string,
    expected: unknown,
    description: string,
    actualOverride?: unknown,
  ) => void,
): Pick<
  Matchers<T>,
  | "toBe"
  | "toEqual"
  | "toStrictEqual"
  | "toBeTruthy"
  | "toBeFalsy"
  | "toBeNull"
  | "toBeUndefined"
  | "toBeDefined"
  | "toBeNaN"
> {
  return {
    toBe: (expected: unknown): void => {
      check(
        Object.is(actual, expected),
        "toBe",
        expected,
        formatValue(actual) + " to be " + formatValue(expected),
      );
    },
    toEqual: (expected: unknown): void => {
      check(
        matchesWithAsymmetric(actual, expected, false),
        "toEqual",
        expected,
        formatValue(actual) + " to equal " + formatValue(expected),
      );
    },
    toStrictEqual: (expected: unknown): void => {
      check(
        matchesWithAsymmetric(actual, expected, true),
        "toStrictEqual",
        expected,
        formatValue(actual) + " to strictly equal " + formatValue(expected),
      );
    },
    toBeTruthy: (): void => {
      check(Boolean(actual), "toBeTruthy", true, formatValue(actual) + " to be truthy");
    },
    toBeFalsy: (): void => {
      const isTruthy = Boolean(actual);
      check(!isTruthy, "toBeFalsy", false, formatValue(actual) + " to be falsy");
    },
    toBeNull: (): void => {
      check(actual === null, "toBeNull", null, formatValue(actual) + " to be null");
    },
    toBeUndefined: (): void => {
      check(
        actual === undefined,
        "toBeUndefined",
        undefined,
        formatValue(actual) + " to be undefined",
      );
    },
    toBeDefined: (): void => {
      check(actual !== undefined, "toBeDefined", undefined, formatValue(actual) + " to be defined");
    },
    toBeNaN: (): void => {
      check(
        typeof actual === "number" && Number.isNaN(actual),
        "toBeNaN",
        Number.NaN,
        formatValue(actual) + " to be NaN",
      );
    },
  };
}

function createMatchers<T>(actual: T, isNegated: boolean): Matchers<T> {
  const check = (
    passed: boolean,
    operator: string,
    expected: unknown,
    description: string,
    actualOverride: unknown = actual,
  ): void => {
    checkCondition(passed, isNegated, operator, actualOverride, expected, description);
  };
  const compare = (
    expected: number,
    operator: string,
    symbol: string,
    predicate: (numericActual: number) => boolean,
  ): void => {
    const numericActual = requireNumber(actual, operator);
    check(
      predicate(numericActual),
      operator,
      expected,
      String(numericActual) + " to be " + symbol + " " + String(expected),
      numericActual,
    );
  };

  return {
    get not(): Matchers<T> {
      return createMatchers(actual, !isNegated);
    },
    get resolves(): AsyncMatchers<Awaited<T>> {
      return createAsyncMatchers(Promise.resolve(actual), false, isNegated);
    },
    get rejects(): AsyncMatchers<unknown> {
      return createAsyncMatchers(Promise.resolve(actual), true, isNegated);
    },
    ...createCoreMatchers(actual, check),
    ...createNumericMatchers(compare),
    toContain: (expectedItem: unknown): void => {
      checkToContain(actual, expectedItem, isNegated);
    },
    toContainEqual: (expectedItem: unknown): void => {
      checkToContainEqual(actual, expectedItem, isNegated);
    },
    toEndWith: (expectedSuffix: string): void => {
      checkToEndWith(actual, expectedSuffix, isNegated);
    },
    toHaveLength: (expectedLength: number): void => {
      checkToHaveLength(actual, expectedLength, isNegated);
    },
    toHaveProperty: (
      keyPath: string | readonly PropertyKey[],
      ...expectedValue: readonly [] | readonly [unknown]
    ): void => {
      checkToHaveProperty(actual, keyPath, expectedValue, isNegated);
    },
    toMatch: (pattern: string | RegExp): void => {
      checkToMatch(actual, pattern, isNegated);
    },
    toMatchObject: (expectedSubset: Readonly<Record<string, unknown>>): void => {
      check(
        matchesSubsetWithAsymmetric(actual, expectedSubset),
        "toMatchObject",
        expectedSubset,
        formatValue(actual) + " to match object " + formatValue(expectedSubset),
      );
    },
    toStartWith: (expectedPrefix: string): void => {
      checkToStartWith(actual, expectedPrefix, isNegated);
    },
    toBeInstanceOf: (expectedConstructor: new (...argumentsList: never[]) => unknown): void => {
      check(
        actual instanceof expectedConstructor,
        "toBeInstanceOf",
        expectedConstructor,
        formatValue(actual) + " to be instance of " + expectedConstructor.name,
      );
    },
    toThrow: (expectedError?: ExpectedErrorMatcher): void => {
      checkToThrow(actual, expectedError, isNegated);
    },
  };
}

async function settleAsyncTarget(
  targetPromise: Readonly<Promise<unknown>>,
  expectRejection: boolean,
): Promise<unknown> {
  if (!expectRejection) {
    return targetPromise;
  }
  let resolvedValue: unknown;
  try {
    resolvedValue = await targetPromise;
  } catch (caught: unknown) {
    return caught;
  }
  throw new AssertionError(
    "Expected promise to reject, but it resolved with " + formatValue(resolvedValue),
    { actual: resolvedValue, operator: "rejects" },
  );
}

function createAsyncMatchers<T>(
  targetPromise: Readonly<Promise<unknown>>,
  expectRejection: boolean,
  isNegated: boolean,
): AsyncMatchers<T> {
  const asyncMatchers: Record<string, unknown> = {
    get not(): AsyncMatchers<T> {
      return createAsyncMatchers(targetPromise, expectRejection, !isNegated);
    },
    async toThrow(expectedError?: ExpectedErrorMatcher): Promise<void> {
      const value = await settleAsyncTarget(targetPromise, expectRejection);
      if (!expectRejection) {
        checkCondition(
          false,
          isNegated,
          "toThrow",
          value,
          expectedError,
          "promise to reject, but it resolved with " + formatValue(value),
        );
        return;
      }
      const matched = matchesExpectedError(value, expectedError);
      checkCondition(
        matched,
        isNegated,
        "toThrow",
        value,
        expectedError,
        "promise rejection " + formatValue(value) + " to match " + formatValue(expectedError),
      );
    },
  };

  for (const matcherName of ASYNC_MATCHER_NAMES) {
    asyncMatchers[matcherName] = async (...argumentsList: readonly unknown[]): Promise<void> => {
      const value = await settleAsyncTarget(targetPromise, expectRejection);
      const matchers = createMatchers(value, isNegated);
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Dynamic dispatch over ASYNC_MATCHER_NAMES mirrors Matchers signatures
      const matcherMethod = matchers[matcherName] as (...args: readonly unknown[]) => void;
      matcherMethod(...argumentsList);
    };
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Populated dynamically for every key in ASYNC_MATCHER_NAMES plus not/toThrow
  return asyncMatchers as unknown as AsyncMatchers<T>;
}

function expectBase<T>(actual: T): Matchers<T> {
  return createMatchers(actual, false);
}

/**
 * Returns fluent `Matchers<T>` with `.not`, `.resolves`, `.rejects`, and
 * attached asymmetric matcher factories (`expect.any`, `expect.anything`,
 * `expect.arrayContaining`, `expect.objectContaining`, `expect.stringContaining`,
 * `expect.stringMatching`, `expect.closeTo`, and `expect.not.*`).
 *
 * @param actual Value or promise under test.
 * @returns Fluent `Matchers<T>` bound to `actual`.
 * @example
 * ```ts
 * import { expect } from "ttunlov:test/expect";
 *
 * expect({ a: 1, b: [2, 3] }).toEqual({ a: expect.any(Number), b: [2, 3] });
 * expect(() => {
 *   throw new RangeError("out of bounds");
 * }).toThrow(RangeError);
 * await expect(Promise.resolve("ok")).resolves.toBe("ok");
 * ```
 */
export const expect: ExpectFunction = Object.assign(expectBase, {
  any: matchAny,
  anything: matchAnything,
  arrayContaining: (expectedItems: readonly unknown[]) =>
    matchArrayContaining(expectedItems, false),
  closeTo: matchCloseTo,
  not: {
    arrayContaining: (expectedItems: readonly unknown[]) =>
      matchArrayContaining(expectedItems, true),
    objectContaining: (expectedSubset: Readonly<Record<string, unknown>>) =>
      matchObjectContaining(expectedSubset, true),
    stringContaining: (expectedSubstring: string) => matchStringContaining(expectedSubstring, true),
    stringMatching: (pattern: string | RegExp) => matchStringMatching(pattern, true),
  },
  objectContaining: (expectedSubset: Readonly<Record<string, unknown>>) =>
    matchObjectContaining(expectedSubset, false),
  stringContaining: (expectedSubstring: string) => matchStringContaining(expectedSubstring, false),
  stringMatching: (pattern: string | RegExp) => matchStringMatching(pattern, false),
});
