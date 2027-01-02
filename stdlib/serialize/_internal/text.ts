/**
 * `ttunlov:serialize/_internal/text`: Shared text formatting, replacer
 * allowlist, UTF-8 slice decoding, and map-key helpers for
 * `ttunlov:serialize/*` modules. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { Replacer } from "ttunlov:serialize/types";
import { decodeBytes as decodeUTF8Bytes } from "ttunlov:encoding/utf8";

/**
 * Builds a `Set<string>` property allowlist from an array `Replacer`, or
 * returns `undefined` when `replacer` is not an array.
 */
export function buildAllowedKeySet(
  replacer: Replacer | undefined,
): ReadonlySet<string> | undefined {
  if (!Array.isArray(replacer)) {
    return undefined;
  }
  const allowedKeys = new Set<string>();
  for (let index = 0; index < replacer.length; index += 1) {
    const entry: unknown = replacer[index];
    if (typeof entry === "string" || typeof entry === "number") {
      allowedKeys.add(String(entry));
    }
  }
  return allowedKeys;
}

/**
 * Formats `text` as a double-quoted string with standard escape sequences
 * (`\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`, optional `\0`, and `\uXXXX` for
 * remaining control characters), using span-slicing for fast unescaped runs.
 */
export function formatDoubleQuotedString(text: string, useNullEscape = false): string {
  const parts: string[] = ['"'];
  let chunkStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const codeUnit = text.charCodeAt(index);
    let escaped: string | undefined;
    if (codeUnit === 0x22) {
      escaped = '\\"';
    } else if (codeUnit === 0x5c) {
      escaped = "\\\\";
    } else if (codeUnit === 0x0a) {
      escaped = "\\n";
    } else if (codeUnit === 0x0d) {
      escaped = "\\r";
    } else if (codeUnit === 0x09) {
      escaped = "\\t";
    } else if (codeUnit === 0x08 && !useNullEscape) {
      escaped = "\\b";
    } else if (codeUnit === 0x0c && !useNullEscape) {
      escaped = "\\f";
    } else if (codeUnit === 0x00 && useNullEscape) {
      escaped = "\\0";
    } else if (codeUnit < 0x20 || codeUnit === 0x7f) {
      escaped = `\\u${codeUnit.toString(16).padStart(4, "0")}`;
    }
    if (escaped !== undefined) {
      if (index > chunkStart) {
        parts.push(text.slice(chunkStart, index));
      }
      parts.push(escaped);
      chunkStart = index + 1;
    }
  }
  if (chunkStart === 0) {
    return `"${text}"`;
  }
  if (chunkStart < text.length) {
    parts.push(text.slice(chunkStart));
  }
  parts.push('"');
  return parts.join("");
}

/**
 * Applies `toJSON()` (when applicable) and an optional `replacer` callback to
 * `holder[key]`, rejecting unconvertible `BigInt` values and normalizing
 * `undefined`, functions, and symbols to `undefined`.
 */
export function resolveEncodedValue(
  holder: object,
  key: string,
  replacer: Replacer | undefined,
  isFormatValue: (entry: object) => boolean,
  formatName: string,
): unknown {
  let current: unknown = Array.isArray(holder) ? holder[Number(key)] : Reflect.get(holder, key);
  if (
    typeof current === "object" &&
    current !== null &&
    !isFormatValue(current) &&
    !(current instanceof ArrayBuffer) &&
    !ArrayBuffer.isView(current)
  ) {
    const maybeToJSON: unknown = Reflect.get(current, "toJSON");
    if (typeof maybeToJSON === "function") {
      current = Reflect.apply(maybeToJSON, current, [key]);
    }
  }
  if (typeof replacer === "function") {
    current = replacer.call(holder, key, current);
  }
  if (typeof current === "bigint") {
    throw new TypeError(`Cannot serialize BigInt in ${formatName} without a replacer or toJSON()`);
  }
  if (current === undefined || typeof current === "function" || typeof current === "symbol") {
    return undefined;
  }
  return current;
}

/**
 * Decodes a UTF-8 byte slice, throwing a `SyntaxError` labeled with
 * `formatLabel` on invalid UTF-8 sequences.
 */
export function decodeUTF8Slice(chunkBytes: Readonly<Uint8Array>, formatLabel: string): string {
  try {
    return decodeUTF8Bytes(chunkBytes);
  } catch {
    throw new SyntaxError(`Invalid UTF-8 in ${formatLabel}`);
  }
}

/**
 * Converts a decoded binary map key to a JavaScript object property key.
 */
export function stringifyMapKey(key: unknown, formatName: string): string {
  if (typeof key === "string") {
    return key;
  }
  if (typeof key === "number" || typeof key === "boolean" || key === null) {
    return String(key);
  }
  throw new SyntaxError(`${formatName} map key must be a string, number, boolean, or null`);
}
