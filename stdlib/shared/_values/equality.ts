/**
 * Deep structural equality and subset matching for `ttunlov:shared/values`.
 *
 * @module ttunlov:shared/_values/equality
 * @internal
 */
import { isPlainRecord } from "ttunlov:shared/_values/guards";

/**
 * Defines an enumerable, writable, configurable own data property without
 * triggering prototype setters such as `"__proto__"`.
 *
 * @param target Plain record to receive the property.
 * @param key Property name to define.
 * @param propertyValue Value to assign to the property.
 *
 * @example
 * ```ts
 * import { defineOwnProperty } from "ttunlov:shared/values";
 *
 * const record: Record<string, unknown> = {};
 * defineOwnProperty(record, "__proto__", { safe: true });
 * console.log(Object.hasOwn(record, "__proto__")); // true
 * ```
 */
export function defineOwnProperty(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates target record in place
  target: Record<string, unknown>,
  key: string,
  propertyValue: unknown,
): void {
  Object.defineProperty(target, key, {
    value: propertyValue,
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Compares two values for deep structural equality.
 *
 * Uses `Object.is` semantics for primitives (treating `NaN` as equal to `NaN`
 * and distinguishing `+0` from `-0`), compares `Date` timestamps, `RegExp`
 * sources and flags, `ArrayBufferView` bytes and constructors, `Array`
 * elements, `Set` membership, `Map` entries, and plain object own enumerable
 * properties. Circular object references are tracked to avoid infinite
 * recursion.
 *
 * @param left First value to compare.
 * @param right Second value to compare.
 * @returns `true` if `left` and `right` are deeply equal, otherwise `false`.
 *
 * @example
 * ```ts
 * import { deepEqual } from "ttunlov:shared/values";
 *
 * deepEqual({ a: 1, b: [2, 3] }, { a: 1, b: [2, 3] }); // true
 * deepEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2])); // true
 * deepEqual(Number.NaN, Number.NaN); // true
 * ```
 */
export function deepEqual(left: unknown, right: unknown): boolean {
  const visitedPairs = new WeakMap<object, WeakSet<object>>();

  function hasVisitedPair(leftObject: object, rightObject: object): boolean {
    const seenRights = visitedPairs.get(leftObject);
    return seenRights !== undefined && seenRights.has(rightObject);
  }

  function recordVisitedPair(leftObject: object, rightObject: object): void {
    let seenRights = visitedPairs.get(leftObject);
    if (seenRights === undefined) {
      seenRights = new WeakSet<object>();
      visitedPairs.set(leftObject, seenRights);
    }
    seenRights.add(rightObject);
  }

  function compareDeepEqual(leftValue: unknown, rightValue: unknown): boolean {
    if (Object.is(leftValue, rightValue)) {
      return true;
    }
    if (
      typeof leftValue !== "object" ||
      typeof rightValue !== "object" ||
      leftValue === null ||
      rightValue === null
    ) {
      return false;
    }
    if (leftValue instanceof Date && rightValue instanceof Date) {
      return Object.is(leftValue.getTime(), rightValue.getTime());
    }
    if (leftValue instanceof RegExp && rightValue instanceof RegExp) {
      return leftValue.source === rightValue.source && leftValue.flags === rightValue.flags;
    }
    if (ArrayBuffer.isView(leftValue) && ArrayBuffer.isView(rightValue)) {
      return deepEqualArrayBufferViews(leftValue, rightValue);
    }
    if (hasVisitedPair(leftValue, rightValue)) {
      return true;
    }
    recordVisitedPair(leftValue, rightValue);
    if (Array.isArray(leftValue) && Array.isArray(rightValue)) {
      return deepEqualArrays(leftValue, rightValue, compareDeepEqual);
    }
    if (leftValue instanceof Set && rightValue instanceof Set) {
      return deepEqualSets(leftValue, rightValue);
    }
    if (leftValue instanceof Map && rightValue instanceof Map) {
      return deepEqualMaps(leftValue, rightValue, compareDeepEqual);
    }
    if (Object.getPrototypeOf(leftValue) !== Object.getPrototypeOf(rightValue)) {
      return false;
    }
    return deepEqualObjects(leftValue, rightValue, compareDeepEqual);
  }

  return compareDeepEqual(left, right);
}

/**
 * Checks whether `actual` satisfies all properties present in `expected`.
 *
 * When `expected` is a plain object, every own enumerable key in `expected`
 * must exist as an own property on `actual` and recursively match via
 * `matchesSubset`. Non-plain values (primitives, arrays, `Date`, `RegExp`,
 * `Map`, `Set`, and `ArrayBufferView` instances) are compared with `deepEqual`.
 *
 * @param actual Candidate value to inspect.
 * @param expected Expected subset object or exact value.
 * @returns `true` if `actual` matches `expected`, otherwise `false`.
 *
 * @example
 * ```ts
 * import { matchesSubset } from "ttunlov:shared/values";
 *
 * matchesSubset({ id: 1, meta: { role: "admin", active: true } }, { meta: { role: "admin" } }); // true
 * matchesSubset({ id: 1 }, { id: 2 }); // false
 * ```
 */
export function matchesSubset(actual: unknown, expected: unknown): boolean {
  if (!isPlainRecord(expected)) {
    return deepEqual(actual, expected);
  }
  if (!isPlainRecord(actual)) {
    return false;
  }
  const expectedKeys = Object.keys(expected);
  for (const key of expectedKeys) {
    if (!Object.prototype.hasOwnProperty.call(actual, key)) {
      return false;
    }
    if (!matchesSubset(actual[key], expected[key])) {
      return false;
    }
  }
  return true;
}

function deepEqualArrayBufferViews(left: ArrayBufferView, right: ArrayBufferView): boolean {
  if (left.constructor !== right.constructor || left.byteLength !== right.byteLength) {
    return false;
  }
  const leftBytes = new Uint8Array(left.buffer, left.byteOffset, left.byteLength);
  const rightBytes = new Uint8Array(right.buffer, right.byteOffset, right.byteLength);
  for (let byteIndex = 0; byteIndex < leftBytes.length; byteIndex += 1) {
    if (leftBytes[byteIndex] !== rightBytes[byteIndex]) {
      return false;
    }
  }
  return true;
}

function deepEqualArrays(
  left: readonly unknown[],
  right: readonly unknown[],
  compare: (leftValue: unknown, rightValue: unknown) => boolean,
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let elementIndex = 0; elementIndex < left.length; elementIndex += 1) {
    if (!compare(left[elementIndex], right[elementIndex])) {
      return false;
    }
  }
  return true;
}

function deepEqualSets(
  left: Readonly<ReadonlySet<unknown>>,
  right: Readonly<ReadonlySet<unknown>>,
): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const entry of left) {
    if (!right.has(entry)) {
      return false;
    }
  }
  return true;
}

function deepEqualMaps(
  left: Readonly<ReadonlyMap<unknown, unknown>>,
  right: Readonly<ReadonlyMap<unknown, unknown>>,
  compare: (leftValue: unknown, rightValue: unknown) => boolean,
): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const [key, leftEntry] of left) {
    if (!right.has(key) || !compare(leftEntry, right.get(key))) {
      return false;
    }
  }
  return true;
}

function deepEqualObjects(
  left: object,
  right: object,
  compare: (leftValue: unknown, rightValue: unknown) => boolean,
): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(right, key)) {
      return false;
    }
    if (!compare(Reflect.get(left, key), Reflect.get(right, key))) {
      return false;
    }
  }
  return true;
}
