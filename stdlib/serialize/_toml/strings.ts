/**
 * Basic, multiline basic, literal, and multiline literal string parsers for TOML documents.
 *
 * @module ttunlov:serialize/_toml/strings
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { ParserState } from "ttunlov:serialize/_toml/types";
import {
  consumeNewline,
  createSyntaxError,
  isDisallowedControlCharacter,
  isHexDigit,
  isHorizontalWhitespace,
  isNewlineStart,
  skipHorizontalWhitespace,
} from "ttunlov:serialize/_toml/cursor";
import {
  MAXIMUM_UNICODE_CODE_POINT,
  SURROGATE_END,
  SURROGATE_START,
} from "ttunlov:serialize/_toml/types";

export function parseBasicString(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string {
  state.position += 1; // opening '"'
  let output = "";
  while (state.position < state.length) {
    const characterCode = state.source.charCodeAt(state.position);
    if (characterCode === 0x22 /* " */) {
      state.position += 1;
      return output;
    }
    if (characterCode === 0x5c /* \ */) {
      output += parseEscapeSequence(state);
      continue;
    }
    if (isDisallowedControlCharacter(characterCode)) {
      throw createSyntaxError(state, "Invalid control character or newline in basic string");
    }
    output += state.source[state.position] ?? "";
    state.position += 1;
  }
  throw createSyntaxError(state, "Unterminated basic string");
}

export function parseMultilineBasicString(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string {
  state.position += 3; // opening '"""'
  if (state.position < state.length && isNewlineStart(state)) {
    consumeNewline(state);
  }

  let output = "";
  while (state.position < state.length) {
    const characterCode = state.source.charCodeAt(state.position);
    if (characterCode === 0x22 /* " */) {
      let quoteCount = 0;
      while (
        state.position + quoteCount < state.length &&
        state.source.charCodeAt(state.position + quoteCount) === 0x22
      ) {
        quoteCount += 1;
      }
      if (quoteCount >= 6) {
        throw createSyntaxError(state, "Too many consecutive quotes in multiline basic string");
      }
      if (quoteCount >= 3) {
        output += '"'.repeat(quoteCount - 3);
        state.position += quoteCount;
        return output;
      }
      output += '"'.repeat(quoteCount);
      state.position += quoteCount;
      continue;
    }

    if (characterCode === 0x5c /* \ */) {
      if (isLineEndingBackslash(state)) {
        skipLineEndingBackslash(state);
        continue;
      }
      output += parseEscapeSequence(state);
      continue;
    }

    if (isNewlineStart(state)) {
      const start = state.position;
      consumeNewline(state);
      output += state.source.slice(start, state.position);
      continue;
    }
    if (isDisallowedControlCharacter(characterCode)) {
      throw createSyntaxError(state, "Invalid control character in multiline basic string");
    }
    output += state.source[state.position] ?? "";
    state.position += 1;
  }
  throw createSyntaxError(state, "Unterminated multiline basic string");
}

function isLineEndingBackslash(
  state: Readonly<Pick<ParserState, "source" | "length" | "position">>,
): boolean {
  let cursor = state.position + 1;
  while (cursor < state.length && isHorizontalWhitespace(state.source.charCodeAt(cursor))) {
    cursor += 1;
  }
  if (cursor >= state.length) {
    return false;
  }
  const characterCode = state.source.charCodeAt(cursor);
  return (
    characterCode === 0x0a ||
    (characterCode === 0x0d && state.source.charCodeAt(cursor + 1) === 0x0a)
  );
}

function skipLineEndingBackslash(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): void {
  state.position += 1; // consume '\'
  skipHorizontalWhitespace(state);
  consumeNewline(state);
  while (state.position < state.length) {
    const characterCode = state.source.charCodeAt(state.position);
    if (isHorizontalWhitespace(characterCode)) {
      state.position += 1;
      continue;
    }
    if (isNewlineStart(state)) {
      consumeNewline(state);
      continue;
    }
    break;
  }
}

function parseEscapeSequence(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string {
  state.position += 1; // consume '\'
  if (state.position >= state.length) {
    throw createSyntaxError(state, "Unterminated escape sequence");
  }
  const escapeCharacter = state.source[state.position] ?? "";
  state.position += 1;
  switch (escapeCharacter) {
    case "b":
      return "\b";
    case "t":
      return "\t";
    case "n":
      return "\n";
    case "f":
      return "\f";
    case "r":
      return "\r";
    case '"':
      return '"';
    case "\\":
      return "\\";
    case "u":
      return parseUnicodeEscape(state, 4);
    case "U":
      return parseUnicodeEscape(state, 8);
    default:
      throw createSyntaxError(state, `Invalid escape sequence '\\${escapeCharacter}'`);
  }
}

function parseUnicodeEscape(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
  digitCount: number,
): string {
  if (state.position + digitCount > state.length) {
    throw createSyntaxError(state, "Incomplete Unicode escape sequence");
  }
  let codePoint = 0;
  for (let index = 0; index < digitCount; index += 1) {
    const characterCode = state.source.charCodeAt(state.position + index);
    if (!isHexDigit(characterCode)) {
      throw createSyntaxError(state, "Invalid hexadecimal digit in Unicode escape sequence");
    }
    codePoint = codePoint * 16 + hexDigitValue(characterCode);
  }
  state.position += digitCount;
  if (
    codePoint > MAXIMUM_UNICODE_CODE_POINT ||
    (codePoint >= SURROGATE_START && codePoint <= SURROGATE_END)
  ) {
    throw createSyntaxError(state, "Invalid Unicode scalar value in escape sequence");
  }
  return String.fromCodePoint(codePoint);
}

function hexDigitValue(characterCode: number): number {
  if (characterCode >= 0x30 && characterCode <= 0x39) {
    return characterCode - 0x30;
  }
  if (characterCode >= 0x41 && characterCode <= 0x46) {
    return characterCode - 0x41 + 10;
  }
  return characterCode - 0x61 + 10;
}

export function parseLiteralString(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string {
  state.position += 1; // opening "'"
  const start = state.position;
  while (state.position < state.length) {
    const characterCode = state.source.charCodeAt(state.position);
    if (characterCode === 0x27 /* ' */) {
      const literal = state.source.slice(start, state.position);
      state.position += 1;
      return literal;
    }
    if (isDisallowedControlCharacter(characterCode)) {
      throw createSyntaxError(state, "Invalid control character or newline in literal string");
    }
    state.position += 1;
  }
  throw createSyntaxError(state, "Unterminated literal string");
}

export function parseMultilineLiteralString(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string {
  state.position += 3; // opening "'''"
  if (state.position < state.length && isNewlineStart(state)) {
    consumeNewline(state);
  }

  let output = "";
  while (state.position < state.length) {
    const characterCode = state.source.charCodeAt(state.position);
    if (characterCode === 0x27 /* ' */) {
      let quoteCount = 0;
      while (
        state.position + quoteCount < state.length &&
        state.source.charCodeAt(state.position + quoteCount) === 0x27
      ) {
        quoteCount += 1;
      }
      if (quoteCount >= 6) {
        throw createSyntaxError(state, "Too many consecutive quotes in multiline literal string");
      }
      if (quoteCount >= 3) {
        output += "'".repeat(quoteCount - 3);
        state.position += quoteCount;
        return output;
      }
      output += "'".repeat(quoteCount);
      state.position += quoteCount;
      continue;
    }

    if (isNewlineStart(state)) {
      const start = state.position;
      consumeNewline(state);
      output += state.source.slice(start, state.position);
      continue;
    }
    if (isDisallowedControlCharacter(characterCode)) {
      throw createSyntaxError(state, "Invalid control character in multiline literal string");
    }
    output += state.source[state.position] ?? "";
    state.position += 1;
  }
  throw createSyntaxError(state, "Unterminated multiline literal string");
}
