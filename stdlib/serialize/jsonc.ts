/**
 * Parses and serializes JSONC documents.
 *
 * @module ttunlov:serialize/jsonc
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { Replacer, Reviver } from "ttunlov:serialize/types";

const CODE_UNIT_TAB = 0x09;
const CODE_UNIT_LINE_FEED = 0x0a;
const CODE_UNIT_CARRIAGE_RETURN = 0x0d;
const CODE_UNIT_SPACE = 0x20;
const CODE_UNIT_DOUBLE_QUOTE = 0x22;
const CODE_UNIT_STAR = 0x2a;
const CODE_UNIT_COMMA = 0x2c;
const CODE_UNIT_SLASH = 0x2f;
const CODE_UNIT_BACKSLASH = 0x5c;
const CODE_UNIT_RIGHT_BRACKET = 0x5d;
const CODE_UNIT_RIGHT_BRACE = 0x7d;

/**
 * Parses a JSONC string into a JavaScript value.
 *
 * Supports `//` line comments, block comments, and trailing commas.
 *
 * @param text JSONC document string to parse.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @returns Parsed JavaScript value.
 * @throws `SyntaxError` When `text` is empty or not valid JSONC.
 *
 * @example
 * ```ts
 * import * as JSONC from "ttunlov:serialize/jsonc";
 *
 * const raw = '{\n  // Server port\n  "port": 8080,\n}\n';
 * const parsed = JSONC.parse(raw) as { readonly port: number };
 * console.log(parsed.port);
 * ```
 */
export function parse(text: string, reviver?: Reviver): unknown {
  const stripped = stripCommentsAndTrailingCommas(text);
  return JSON.parse(stripped, reviver);
}

/**
 * Serializes a JavaScript value into a JSONC string.
 *
 * Objects implementing `toJSON()` are converted via that method first.
 *
 * @param value Value to serialize.
 * @param replacer Optional filter function `(key, value) => unknown`, property allowlist array, or `null`.
 * @param space Optional indentation (`number` of spaces capped at `10`, or `string` prefix capped at `10` characters).
 * @returns Serialized JSONC string.
 * @throws `TypeError` When `value` is `undefined`, contains circular references, or contains unsupported values such as `BigInt` without `toJSON()`.
 *
 * @example
 * ```ts
 * import * as JSONC from "ttunlov:serialize/jsonc";
 *
 * const serialized = JSONC.stringify({ host: "127.0.0.1", port: 8080 }, null, 2);
 * console.log(serialized);
 * ```
 */
export function stringify(value: unknown, replacer?: Replacer, space?: string | number): string {
  const serialized = Array.isArray(replacer)
    ? JSON.stringify(value, replacer, space)
    : JSON.stringify(value, typeof replacer === "function" ? replacer : undefined, space);
  if (serialized === undefined) {
    throw new TypeError("Cannot serialize undefined value as JSONC");
  }
  return serialized;
}

function isASCIIWhitespace(codeUnit: number): boolean {
  return (
    codeUnit === CODE_UNIT_SPACE ||
    codeUnit === CODE_UNIT_TAB ||
    codeUnit === CODE_UNIT_CARRIAGE_RETURN ||
    codeUnit === CODE_UNIT_LINE_FEED
  );
}

function skipComment(source: string, cursor: number, shouldThrowOnUnterminated: boolean): number {
  if (source.charCodeAt(cursor) !== CODE_UNIT_SLASH) {
    return cursor;
  }
  const nextCodeUnit = source.charCodeAt(cursor + 1);
  if (nextCodeUnit === CODE_UNIT_SLASH) {
    let index = cursor + 2;
    while (index < source.length) {
      const codeUnit = source.charCodeAt(index);
      if (codeUnit === CODE_UNIT_LINE_FEED || codeUnit === CODE_UNIT_CARRIAGE_RETURN) {
        break;
      }
      index += 1;
    }
    return index;
  }
  if (nextCodeUnit === CODE_UNIT_STAR) {
    const closingIndex = source.indexOf("*/", cursor + 2);
    if (closingIndex === -1) {
      if (shouldThrowOnUnterminated) {
        throw new SyntaxError("Unterminated block comment in JSONC");
      }
      return -1;
    }
    return closingIndex + 2;
  }
  return cursor;
}

function isTrailingComma(source: string, commaIndex: number): boolean {
  let cursor = commaIndex + 1;
  while (cursor < source.length) {
    const codeUnit = source.charCodeAt(cursor);
    if (isASCIIWhitespace(codeUnit)) {
      cursor += 1;
      continue;
    }
    const afterComment = skipComment(source, cursor, false);
    if (afterComment === -1) {
      return false;
    }
    if (afterComment !== cursor) {
      cursor = afterComment;
      continue;
    }
    return codeUnit === CODE_UNIT_RIGHT_BRACE || codeUnit === CODE_UNIT_RIGHT_BRACKET;
  }
  return false;
}

function stripCommentsAndTrailingCommas(source: string): string {
  const parts: string[] = [];
  let chunkStart = 0;
  let inString = false;
  let cursor = 0;

  while (cursor < source.length) {
    const codeUnit = source.charCodeAt(cursor);

    if (inString) {
      if (codeUnit === CODE_UNIT_BACKSLASH && cursor + 1 < source.length) {
        cursor += 2;
        continue;
      }
      if (codeUnit === CODE_UNIT_DOUBLE_QUOTE) {
        inString = false;
      }
      cursor += 1;
      continue;
    }

    if (codeUnit === CODE_UNIT_DOUBLE_QUOTE) {
      inString = true;
      cursor += 1;
      continue;
    }

    const afterComment = skipComment(source, cursor, true);
    if (afterComment !== cursor) {
      if (cursor > chunkStart) {
        parts.push(source.slice(chunkStart, cursor));
      }
      cursor = afterComment;
      chunkStart = cursor;
      continue;
    }

    if (codeUnit === CODE_UNIT_COMMA && isTrailingComma(source, cursor)) {
      if (cursor > chunkStart) {
        parts.push(source.slice(chunkStart, cursor));
      }
      cursor += 1;
      chunkStart = cursor;
      continue;
    }

    cursor += 1;
  }

  if (chunkStart === 0) {
    return source;
  }
  if (chunkStart < source.length) {
    parts.push(source.slice(chunkStart));
  }
  return parts.join("");
}
