/**
 * Composable asymmetric matchers (`expect.any`, `expect.anything`,
 * `expect.arrayContaining`, `expect.objectContaining`, `expect.stringContaining`,
 * `expect.stringMatching`, `expect.closeTo`, and `expect.not.*`) and recursive
 * matcher-aware equality helpers for `ttunlov:test/expect`.
 *
 * @module ttunlov:test/_expect/asymmetric
 * @internal
 */
import type { AsymmetricMatcher } from "ttunlov:test/_expect/types";
import { deepEqual, isPlainRecord } from "ttunlov:shared/values";
import { formatValue } from "ttunlov:test/_internal/assertions";

const ASYMMETRIC_MATCHER_REGISTRY = new WeakMap<object, AsymmetricMatcher>();

function createAsymmetricMatcher(
  description: string,
  matches: (actual: unknown) => boolean,
): AsymmetricMatcher {
  const matcher: AsymmetricMatcher = {
    description,
    matches,
  };
  ASYMMETRIC_MATCHER_REGISTRY.set(matcher, matcher);
  return matcher;
}

/**
 * Returns the registered `AsymmetricMatcher` when `candidate` is one, or
 * `undefined` otherwise.
 */
export function getAsymmetricMatcher(candidate: unknown): AsymmetricMatcher | undefined {
  if (typeof candidate !== "object" || candidate === null) {
    return undefined;
  }
  return ASYMMETRIC_MATCHER_REGISTRY.get(candidate);
}

function compareArrayBuffers(left: ArrayBuffer, right: ArrayBuffer): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  const leftBytes = new Uint8Array(left);
  const rightBytes = new Uint8Array(right);
  for (let index = 0; index < leftBytes.length; index += 1) {
    if (leftBytes[index] !== rightBytes[index]) {
      return false;
    }
  }
  return true;
}

function compareSpecialObjects(
  actual: object,
  expected: object,
  compareNested: (left: unknown, right: unknown) => boolean,
): boolean | undefined {
  if (actual instanceof ArrayBuffer && expected instanceof ArrayBuffer) {
    return compareArrayBuffers(actual, expected);
  }
  if (actual instanceof ArrayBuffer || expected instanceof ArrayBuffer) {
    return false;
  }
  if (actual instanceof Map && expected instanceof Map) {
    if (actual.size !== expected.size) {
      return false;
    }
    for (const [key, expectedValue] of expected) {
      if (!actual.has(key) || !compareNested(actual.get(key), expectedValue)) {
        return false;
      }
    }
    return true;
  }
  if (actual instanceof Set && expected instanceof Set) {
    if (actual.size !== expected.size) {
      return false;
    }
    const actualItems = Array.from(actual);
    for (const expectedItem of expected) {
      if (!actualItems.some((entry) => compareNested(entry, expectedItem))) {
        return false;
      }
    }
    return true;
  }
  if (
    actual instanceof Date ||
    expected instanceof Date ||
    actual instanceof RegExp ||
    expected instanceof RegExp ||
    ArrayBuffer.isView(actual) ||
    ArrayBuffer.isView(expected)
  ) {
    return deepEqual(actual, expected);
  }
  return undefined;
}

function compareObjectEntries(
  actual: object,
  expected: object,
  isStrict: boolean,
  compareNested: (left: unknown, right: unknown) => boolean,
): boolean {
  const actualKeys = Object.keys(actual);
  const expectedKeys = Object.keys(expected);
  if (isStrict) {
    if (actualKeys.length !== expectedKeys.length) {
      return false;
    }
    for (const key of expectedKeys) {
      if (!Object.hasOwn(actual, key)) {
        return false;
      }
      if (!compareNested(Reflect.get(actual, key), Reflect.get(expected, key))) {
        return false;
      }
    }
    return true;
  }

  for (const key of expectedKeys) {
    const expectedValue: unknown = Reflect.get(expected, key);
    if (expectedValue === undefined) {
      if (Object.hasOwn(actual, key) && Reflect.get(actual, key) !== undefined) {
        return false;
      }
      continue;
    }
    if (!Object.hasOwn(actual, key)) {
      return false;
    }
    if (!compareNested(Reflect.get(actual, key), expectedValue)) {
      return false;
    }
  }
  for (const key of actualKeys) {
    if (Reflect.get(actual, key) !== undefined && !Object.hasOwn(expected, key)) {
      return false;
    }
  }
  return true;
}

/**
 * Recursively compares `actual` and `expected`, honoring embedded
 * `AsymmetricMatcher` instances. When `isStrict` is `true`, also enforces
 * prototype identity, sparse array holes, and explicit `undefined` properties.
 */
export function matchesWithAsymmetric(
  actual: unknown,
  expected: unknown,
  isStrict: boolean,
): boolean {
  const visited = new WeakMap<object, Set<object>>();

  const compare = (left: unknown, right: unknown): boolean => {
    const matcher = getAsymmetricMatcher(right);
    if (matcher !== undefined) {
      return matcher.matches(left);
    }
    if (Object.is(left, right)) {
      return true;
    }
    if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
      return false;
    }
    if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) {
      return false;
    }
    const seen = visited.get(left);
    if (seen?.has(right) === true) {
      return true;
    }
    if (seen === undefined) {
      visited.set(left, new Set([right]));
    } else {
      seen.add(right);
    }

    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) {
        return false;
      }
      for (let index = 0; index < right.length; index += 1) {
        if (isStrict && Object.hasOwn(left, index) !== Object.hasOwn(right, index)) {
          return false;
        }
        if (!compare(left[index], right[index])) {
          return false;
        }
      }
      return true;
    }
    if (Array.isArray(left) || Array.isArray(right)) {
      return false;
    }
    const specialResult = compareSpecialObjects(left, right, compare);
    if (specialResult !== undefined) {
      return specialResult;
    }
    return compareObjectEntries(left, right, isStrict, compare);
  };

  return compare(actual, expected);
}

/**
 * Recursively checks whether `actual` matches every own property in
 * `expectedSubset`, honoring embedded `AsymmetricMatcher` instances.
 */
export function matchesSubsetWithAsymmetric(
  actual: unknown,
  expectedSubset: Readonly<Record<string, unknown>>,
): boolean {
  if (actual === null || typeof actual !== "object") {
    return false;
  }
  for (const key of Object.keys(expectedSubset)) {
    if (!Object.hasOwn(actual, key)) {
      return false;
    }
    const expectedValue = expectedSubset[key];
    const actualValue: unknown = Reflect.get(actual, key);
    const matcher = getAsymmetricMatcher(expectedValue);
    if (matcher !== undefined) {
      if (!matcher.matches(actualValue)) {
        return false;
      }
      continue;
    }
    if (isPlainRecord(expectedValue)) {
      if (!matchesSubsetWithAsymmetric(actualValue, expectedValue)) {
        return false;
      }
      continue;
    }
    if (!matchesWithAsymmetric(actualValue, expectedValue, false)) {
      return false;
    }
  }
  return true;
}

function isBoxedInstance(actual: unknown, prototype: object): boolean {
  return (
    typeof actual === "object" && actual !== null && Object.getPrototypeOf(actual) === prototype
  );
}

function matchesAnyConstructor(
  actual: unknown,
  expectedConstructor: new (...argumentsList: never[]) => unknown,
): boolean {
  if (expectedConstructor === String) {
    return typeof actual === "string" || isBoxedInstance(actual, String.prototype);
  }
  if (expectedConstructor === Number) {
    return typeof actual === "number" || isBoxedInstance(actual, Number.prototype);
  }
  if (expectedConstructor === Boolean) {
    return typeof actual === "boolean" || isBoxedInstance(actual, Boolean.prototype);
  }
  if (expectedConstructor === Function) {
    return typeof actual === "function";
  }
  if (expectedConstructor === Object) {
    return typeof actual === "object" && actual !== null;
  }
  if (typeof BigInt !== "undefined" && (expectedConstructor as unknown) === (BigInt as unknown)) {
    return typeof actual === "bigint";
  }
  if (typeof Symbol !== "undefined" && (expectedConstructor as unknown) === (Symbol as unknown)) {
    return typeof actual === "symbol";
  }
  return actual instanceof expectedConstructor;
}

function arrayContainsAll(actual: unknown, expectedItems: readonly unknown[]): boolean {
  if (!Array.isArray(actual)) {
    return false;
  }
  return expectedItems.every((expectedItem) =>
    actual.some((entry) => matchesWithAsymmetric(entry, expectedItem, false)),
  );
}

function stringMatchesPattern(actual: unknown, pattern: string | RegExp): boolean {
  if (typeof actual !== "string") {
    return false;
  }
  return typeof pattern === "string" ? actual.includes(pattern) : pattern.test(actual);
}

/**
 * Matches any value except `null` and `undefined`.
 */
export function matchAnything(): AsymmetricMatcher {
  return createAsymmetricMatcher("Anything", (actual) => actual !== null && actual !== undefined);
}

/**
 * Matches any value created by `expectedConstructor` (or its primitive
 * counterpart for `String`, `Number`, `Boolean`, `BigInt`, `Symbol`, `Function`).
 */
export function matchAny(
  expectedConstructor: new (...argumentsList: never[]) => unknown,
): AsymmetricMatcher {
  return createAsymmetricMatcher(`Any<${expectedConstructor.name}>`, (actual) =>
    matchesAnyConstructor(actual, expectedConstructor),
  );
}

/**
 * Matches arrays containing every element in `expectedItems`.
 */
export function matchArrayContaining(
  expectedItems: readonly unknown[],
  isNegated = false,
): AsymmetricMatcher {
  const prefix = isNegated ? "ArrayNotContaining" : "ArrayContaining";
  return createAsymmetricMatcher(`${prefix}(${formatValue(expectedItems)})`, (actual) => {
    const matched = arrayContainsAll(actual, expectedItems);
    return isNegated ? !matched : matched;
  });
}

/**
 * Matches objects containing every property in `expectedSubset`.
 */
export function matchObjectContaining(
  expectedSubset: Readonly<Record<string, unknown>>,
  isNegated = false,
): AsymmetricMatcher {
  const prefix = isNegated ? "ObjectNotContaining" : "ObjectContaining";
  return createAsymmetricMatcher(`${prefix}(${formatValue(expectedSubset)})`, (actual) => {
    const matched = matchesSubsetWithAsymmetric(actual, expectedSubset);
    return isNegated ? !matched : matched;
  });
}

/**
 * Matches strings containing `expectedSubstring`.
 */
export function matchStringContaining(
  expectedSubstring: string,
  isNegated = false,
): AsymmetricMatcher {
  const prefix = isNegated ? "StringNotContaining" : "StringContaining";
  return createAsymmetricMatcher(`${prefix}(${formatValue(expectedSubstring)})`, (actual) => {
    const matched = typeof actual === "string" && actual.includes(expectedSubstring);
    return isNegated ? !matched : matched;
  });
}

/**
 * Matches strings satisfying `pattern`.
 */
export function matchStringMatching(
  pattern: string | RegExp,
  isNegated = false,
): AsymmetricMatcher {
  const prefix = isNegated ? "StringNotMatching" : "StringMatching";
  return createAsymmetricMatcher(`${prefix}(${formatValue(pattern)})`, (actual) => {
    const matched = stringMatchesPattern(actual, pattern);
    return isNegated ? !matched : matched;
  });
}

/**
 * Matches numbers within `precisionDigits` (default `2`) of `expected`.
 */
export function matchCloseTo(expected: number, precisionDigits = 2): AsymmetricMatcher {
  const tolerance = Math.pow(10, -precisionDigits) / 2;
  return createAsymmetricMatcher(
    `CloseTo(${String(expected)}, ${String(precisionDigits)})`,
    (actual) =>
      typeof actual === "number" &&
      (Object.is(actual, expected) || Math.abs(actual - expected) < tolerance),
  );
}
