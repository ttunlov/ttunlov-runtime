/** JSON5 serialization entrypoint wrapping `JSON.stringify`.
 *
 * @module ttunlov:serialize/_json5/stringify
 * @internal
 */
import type { Replacer } from "ttunlov:serialize/types";

/**
 * Serializes a JavaScript value into a JSON5 string.
 *
 * Objects implementing `toJSON()` are converted via that method first.
 *
 * @param value Value to serialize.
 * @param replacer Optional filter function `(key, value) => unknown`, property allowlist array, or `null`.
 * @param space Optional indentation (`number` of spaces capped at `10`, or `string` prefix capped at `10` characters).
 * @returns Serialized JSON5 string.
 * @throws `TypeError` When `value` is `undefined`, contains circular references, or contains unsupported values such as `BigInt` without `toJSON()`.
 *
 * @example
 * ```ts
 * import * as JSON5 from "ttunlov:serialize/json5";
 *
 * const serialized = JSON5.stringify({ host: "127.0.0.1", port: 8080 }, null, 2);
 * console.log(serialized);
 * ```
 */
export function stringify(value: unknown, replacer?: Replacer, space?: string | number): string {
  const serializedJSON = Array.isArray(replacer)
    ? JSON.stringify(value, replacer, space)
    : JSON.stringify(value, typeof replacer === "function" ? replacer : undefined, space);
  if (serializedJSON === undefined) {
    throw new TypeError("Cannot serialize undefined value as JSON5");
  }
  return serializedJSON;
}
