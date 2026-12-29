/**
 * `ttunlov:serialize/jsonl`: Parses and serializes JSON Lines documents.
 */
import type { JSONReplacerFunction, Replacer, Reviver } from "ttunlov:serialize/types";
import { walkReviver } from "ttunlov:serialize/values";

/**
 * Parses a JSON Lines string into an array of JavaScript values.
 *
 * Each line must contain a single valid JSON value. Empty input resolves to an
 * empty array.
 *
 * @param text JSON Lines document string to parse.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @returns Parsed array of JavaScript values.
 * @throws `SyntaxError` When any line in `text` is not valid JSON.
 *
 * @example
 * ```ts
 * import * as JSONL from "ttunlov:serialize/jsonl";
 *
 * const records = JSONL.parse('{"id":1}\n{"id":2}\n') as readonly { readonly id: number }[];
 * console.log(records.length);
 * ```
 */
export function parse(text: string, reviver?: Reviver): unknown {
  const lines = String(text).split(/\r?\n/u);
  const parsedValues: unknown[] = [];
  for (const line of lines) {
    if (line.trim().length === 0) {
      continue;
    }
    parsedValues.push(JSON.parse(line));
  }
  return typeof reviver === "function" ? walkReviver(parsedValues, reviver) : parsedValues;
}

/**
 * Serializes an array of JavaScript values into a newline-delimited JSON Lines
 * string.
 *
 * Each array element is written as one compact JSON line followed by `\n`.
 * Objects implementing `toJSON()` are converted via that method first.
 *
 * @param values Array of values to serialize.
 * @param replacer Optional filter function `(key, value) => unknown`, property allowlist array, or `null`.
 * @returns Serialized JSON Lines string.
 * @throws `TypeError` When `values` is not an array, or contains circular references or unsupported values such as `BigInt` without `toJSON()`.
 *
 * @example
 * ```ts
 * import * as JSONL from "ttunlov:serialize/jsonl";
 *
 * const text = JSONL.stringify([{ id: 1 }, { id: 2 }]);
 * console.log(text);
 * ```
 */
export function stringify(values: readonly unknown[], replacer?: Replacer): string {
  if (!Array.isArray(values)) {
    throw new TypeError("JSONL root value must be an array");
  }
  if (values.length === 0) {
    return "";
  }

  const normalizedReplacer = (replacer ?? undefined) as JSONReplacerFunction | undefined;
  const lines: string[] = [];
  for (const entry of values) {
    const serializedEntry = JSON.stringify(entry, normalizedReplacer);
    lines.push(serializedEntry === undefined ? "null" : serializedEntry);
  }
  return `${lines.join("\n")}\n`;
}
