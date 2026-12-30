/**
 * Runtime type guard helpers for `ttunlov:shared/values`.
 *
 * @module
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
