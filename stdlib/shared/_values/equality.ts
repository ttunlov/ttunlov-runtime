/**
 * Deep structural equality, subset matching, and value guards for `ttunlov:shared/values`.
 *
 * @module
 * @internal
 */

type VisitedPairs = WeakMap<object, WeakSet<object>>;

/**
 * Type guard reporting whether `value` is a Web `Blob` instance.
 *
 * @param value Value to inspect.
 * @returns `true` if `Blob` is defined and `value instanceof Blob`.
 *
 * @example
 * ```ts
 * import { isBlob } from "ttunlov:shared/values";
 *
 * console.log(isBlob(new Blob(["hello"]))); // true
 * console.log(isBlob("hello")); // false
 * ```
 */
export function isBlob(value: unknown): value is Blob {
  return typeof Blob !== "undefined" && value instanceof Blob;
}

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
  return compareDeepEqual(left, right, new WeakMap<object, WeakSet<object>>());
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
  if (!isPlainObject(expected)) {
    return deepEqual(actual, expected);
  }
  if (!isPlainObject(actual)) {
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

function isPlainObject(candidate: unknown): candidate is Readonly<Record<string, unknown>> {
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(candidate);
  return prototype === Object.prototype || prototype === null;
}

function hasVisitedPair(visitedPairs: VisitedPairs, left: object, right: object): boolean {
  const seenRights = visitedPairs.get(left);
  return seenRights !== undefined && seenRights.has(right);
}

function recordVisitedPair(visitedPairs: VisitedPairs, left: object, right: object): void {
  let seenRights = visitedPairs.get(left);
  if (seenRights === undefined) {
    seenRights = new WeakSet<object>();
    visitedPairs.set(left, seenRights);
  }
  seenRights.add(right);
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
  visitedPairs: VisitedPairs,
): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let elementIndex = 0; elementIndex < left.length; elementIndex += 1) {
    if (!compareDeepEqual(left[elementIndex], right[elementIndex], visitedPairs)) {
      return false;
    }
  }
  return true;
}

function deepEqualSets(left: ReadonlySet<unknown>, right: ReadonlySet<unknown>): boolean {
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
  left: ReadonlyMap<unknown, unknown>,
  right: ReadonlyMap<unknown, unknown>,
  visitedPairs: VisitedPairs,
): boolean {
  if (left.size !== right.size) {
    return false;
  }
  for (const [key, leftEntry] of left) {
    if (!right.has(key) || !compareDeepEqual(leftEntry, right.get(key), visitedPairs)) {
      return false;
    }
  }
  return true;
}

function deepEqualRecords(
  left: Readonly<Record<string, unknown>>,
  right: Readonly<Record<string, unknown>>,
  visitedPairs: VisitedPairs,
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
    if (!compareDeepEqual(left[key], right[key], visitedPairs)) {
      return false;
    }
  }
  return true;
}

function compareDeepEqual(left: unknown, right: unknown, visitedPairs: VisitedPairs): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false;
  }
  if (left instanceof Date && right instanceof Date) {
    return Object.is(left.getTime(), right.getTime());
  }
  if (left instanceof RegExp && right instanceof RegExp) {
    return left.source === right.source && left.flags === right.flags;
  }
  if (ArrayBuffer.isView(left) && ArrayBuffer.isView(right)) {
    return deepEqualArrayBufferViews(left, right);
  }
  if (hasVisitedPair(visitedPairs, left, right)) {
    return true;
  }
  recordVisitedPair(visitedPairs, left, right);
  if (Array.isArray(left) && Array.isArray(right)) {
    return deepEqualArrays(left, right, visitedPairs);
  }
  if (left instanceof Set && right instanceof Set) {
    return deepEqualSets(left, right);
  }
  if (left instanceof Map && right instanceof Map) {
    return deepEqualMaps(left, right, visitedPairs);
  }
  if (Object.getPrototypeOf(left) !== Object.getPrototypeOf(right)) {
    return false;
  }
  return deepEqualRecords(
    left as Readonly<Record<string, unknown>>,
    right as Readonly<Record<string, unknown>>,
    visitedPairs,
  );
}
