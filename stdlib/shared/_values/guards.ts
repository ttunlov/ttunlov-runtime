/**
 * Runtime type guard helpers for `ttunlov:shared/values`.
 *
 * @module ttunlov:shared/_values/guards
 * @internal
 */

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
 * Returns `true` when `candidate` is a plain key-value record (`Object.prototype`
 * or `null` prototype, excluding arrays and built-in class instances).
 *
 * @param candidate Value to test.
 * @returns `true` if `candidate` is a plain object record.
 *
 * @example
 * ```ts
 * import { isPlainRecord } from "ttunlov:shared/values";
 *
 * console.log(isPlainRecord({ ok: true })); // true
 * console.log(isPlainRecord([1, 2, 3])); // false
 * ```
 */
export function isPlainRecord(candidate: unknown): candidate is Record<string, unknown> {
  if (typeof candidate !== "object" || candidate === null || Array.isArray(candidate)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(candidate);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Coerces an arbitrary JS value to a string using standard ECMA-262 `ToString` /
 * WebIDL `USVString` semantics (preserving custom `toString()` and
 * `[Symbol.toPrimitive]` hooks).
 *
 * @param value Value to coerce.
 * @returns Resulting string.
 */
// oxlint-disable-next-line unicorn/prefer-native-coercion-functions -- centralizes intentional ECMA-262 ToString / WebIDL USVString coercion
export function coerceToString(value: unknown): string {
  // oxlint-disable-next-line typescript/no-base-to-string -- intentional ECMA-262 ToString / WebIDL USVString coercion
  return String(value);
}

/**
 * Type guard reporting whether `candidate` is a 2-element `[string, string]` tuple.
 *
 * @param candidate Value to test.
 * @returns `true` if `candidate` is a `[string, string]` pair.
 */
export function isStringPairTuple(candidate: unknown): candidate is readonly [string, string] {
  if (!Array.isArray(candidate) || candidate.length !== 2) {
    return false;
  }
  const first: unknown = candidate[0];
  const second: unknown = candidate[1];
  return typeof first === "string" && typeof second === "string";
}
