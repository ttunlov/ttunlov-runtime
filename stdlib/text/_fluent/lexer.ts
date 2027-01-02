/**
 * `ttunlov:text/_fluent/lexer`: Character classification, cursor/line helpers,
 * error recovery, and literal scanners for `stdlib/text/fluent.ts`. Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type {
  FluentPattern,
  IndentToken,
  NumberLiteralNode,
  ParserState,
  PatternElement,
  StringLiteralNode,
} from "ttunlov:text/_fluent/types";
import { resolveLineColumn } from "ttunlov:text/lines";

// --- Character & Literal Constants ------------------------------------------

export const CHAR_LF = 10;
export const CHAR_CR = 13;
export const CHAR_SPACE = 32;
export const CHAR_QUOTE = 34;
export const CHAR_HASH = 35;
export const CHAR_DOLLAR = 36;
export const CHAR_LPAREN = 40;
export const CHAR_RPAREN = 41;
export const CHAR_STAR = 42;
export const CHAR_COMMA = 44;
export const CHAR_MINUS = 45;
export const CHAR_DOT = 46;
const CHAR_DIGIT_0 = 48;
const CHAR_DIGIT_9 = 57;
export const CHAR_COLON = 58;
export const CHAR_EQUAL = 61;
export const CHAR_GT = 62;
const CHAR_UPPER_A = 65;
const CHAR_UPPER_F = 70;
const CHAR_UPPER_U = 85;
const CHAR_UPPER_Z = 90;
export const CHAR_LBRACKET = 91;
const CHAR_BACKSLASH = 92;
export const CHAR_RBRACKET = 93;
const CHAR_UNDERSCORE = 95;
const CHAR_LOWER_A = 97;
const CHAR_LOWER_F = 102;
const CHAR_LOWER_U = 117;
const CHAR_LOWER_Z = 122;
export const CHAR_LBRACE = 123;
export const CHAR_RBRACE = 125;

const REPLACEMENT_CHARACTER = "\uFFFD";
const MAXIMUM_UNICODE_CODE_POINT = 0x10ffff;
const SURROGATE_START = 0xd800;
const SURROGATE_END = 0xdfff;

// --- Character Classification Helpers ---------------------------------------

/** Returns `true` when `code` is an ASCII letter (`A`–`Z` or `a`–`z`). */
export function isAsciiLetter(code: number): boolean {
  return (
    (code >= CHAR_UPPER_A && code <= CHAR_UPPER_Z) || (code >= CHAR_LOWER_A && code <= CHAR_LOWER_Z)
  );
}

/** Returns `true` when `code` is an ASCII decimal digit (`0`–`9`). */
export function isAsciiDigit(code: number): boolean {
  return code >= CHAR_DIGIT_0 && code <= CHAR_DIGIT_9;
}

function isIdentifierContinue(code: number): boolean {
  return (
    isAsciiLetter(code) || isAsciiDigit(code) || code === CHAR_UNDERSCORE || code === CHAR_MINUS
  );
}

function hexDigitValue(code: number): number {
  if (code >= CHAR_DIGIT_0 && code <= CHAR_DIGIT_9) {
    return code - CHAR_DIGIT_0;
  }
  if (code >= CHAR_UPPER_A && code <= CHAR_UPPER_F) {
    return code - CHAR_UPPER_A + 10;
  }
  if (code >= CHAR_LOWER_A && code <= CHAR_LOWER_F) {
    return code - CHAR_LOWER_A + 10;
  }
  return -1;
}

// --- Cursor, Whitespace & Error Recovery Helpers ----------------------------

/** Records a line-numbered syntax error message in `state.errors`. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends diagnostic to parser error list in place
export function recordSyntaxError(state: ParserState, message: string): void {
  const lineNumber = resolveLineColumn(state.source, state.position).line;
  state.errors.push(`Line ${lineNumber}: ${message}`);
}

/** Returns `true` when the parser cursor sits at LF, CRLF, or EOF. */
export function isAtLineEnd(
  state: Readonly<{ readonly length: number; readonly position: number; readonly source: string }>,
): boolean {
  const { length, position, source } = state;
  if (position >= length) {
    return true;
  }
  const code = source.charCodeAt(position);
  if (code === CHAR_LF) {
    return true;
  }
  return code === CHAR_CR && position + 1 < length && source.charCodeAt(position + 1) === CHAR_LF;
}

/** Consumes a single LF or CRLF line ending if present. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function consumeLineEnd(state: ParserState): boolean {
  const { length, position, source } = state;
  if (position >= length) {
    return false;
  }
  const code = source.charCodeAt(position);
  if (code === CHAR_LF) {
    state.position = position + 1;
    return true;
  }
  if (code === CHAR_CR && position + 1 < length && source.charCodeAt(position + 1) === CHAR_LF) {
    state.position = position + 2;
    return true;
  }
  return false;
}

/** Skips contiguous ASCII space characters and returns the count skipped. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function skipInlineSpaces(state: ParserState): number {
  const { length, source } = state;
  const start = state.position;
  while (state.position < length && source.charCodeAt(state.position) === CHAR_SPACE) {
    state.position += 1;
  }
  return state.position - start;
}

/** Skips spaces and LF/CRLF line endings. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function skipBlank(state: ParserState): void {
  const { length, source } = state;
  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_SPACE || code === CHAR_LF) {
      state.position += 1;
    } else if (
      code === CHAR_CR &&
      state.position + 1 < length &&
      source.charCodeAt(state.position + 1) === CHAR_LF
    ) {
      state.position += 2;
    } else {
      break;
    }
  }
}

/** Advances past the remainder of the current line, including its line ending. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function skipLine(state: ParserState): void {
  const { length, source } = state;
  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_LF) {
      state.position += 1;
      return;
    }
    if (
      code === CHAR_CR &&
      state.position + 1 < length &&
      source.charCodeAt(state.position + 1) === CHAR_LF
    ) {
      state.position += 2;
      return;
    }
    state.position += 1;
  }
}

/** Recovers from a syntax error by advancing to the start of the next top-level entry. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function recoverToNextEntry(state: ParserState): void {
  const { length, source } = state;
  if (state.position > 0 && source.charCodeAt(state.position - 1) !== CHAR_LF) {
    skipLine(state);
  }
  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_HASH || code === CHAR_MINUS || isAsciiLetter(code)) {
      return;
    }
    if (code === CHAR_SPACE || code === CHAR_LF || code === CHAR_CR) {
      const lineStart = state.position;
      skipInlineSpaces(state);
      if (isAtLineEnd(state)) {
        consumeLineEnd(state);
        continue;
      }
      state.position = lineStart;
    }
    skipLine(state);
  }
}

// --- Identifier & Literal Scanners ------------------------------------------

/** Parses an FTL identifier starting at the current cursor position. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function parseIdentifier(state: ParserState): string | undefined {
  const { length, source } = state;
  const start = state.position;
  if (start >= length || !isAsciiLetter(source.charCodeAt(start))) {
    return undefined;
  }
  let cursor = start + 1;
  while (cursor < length && isIdentifierContinue(source.charCodeAt(cursor))) {
    cursor += 1;
  }
  state.position = cursor;
  return source.slice(start, cursor);
}

/** Parses an FTL integer or decimal number literal. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function parseNumberLiteral(state: ParserState): NumberLiteralNode | undefined {
  const { length, source } = state;
  const start = state.position;
  let cursor = start;

  if (cursor < length && source.charCodeAt(cursor) === CHAR_MINUS) {
    cursor += 1;
  }
  const digitsStart = cursor;
  while (cursor < length && isAsciiDigit(source.charCodeAt(cursor))) {
    cursor += 1;
  }
  if (cursor === digitsStart) {
    return undefined;
  }

  let precision = 0;
  if (
    cursor + 1 < length &&
    source.charCodeAt(cursor) === CHAR_DOT &&
    isAsciiDigit(source.charCodeAt(cursor + 1))
  ) {
    cursor += 1;
    const fractionStart = cursor;
    while (cursor < length && isAsciiDigit(source.charCodeAt(cursor))) {
      cursor += 1;
    }
    precision = cursor - fractionStart;
  }

  state.position = cursor;
  const rawNumber = source.slice(start, cursor);
  return {
    precision,
    type: "num",
    value: Number(rawNumber),
  };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
function parseUnicodeEscape(state: ParserState, digitCount: number): string | undefined {
  const { length, source } = state;
  if (state.position + digitCount > length) {
    recordSyntaxError(state, "Incomplete Unicode escape sequence");
    return undefined;
  }
  let codePoint = 0;
  for (let index = 0; index < digitCount; index += 1) {
    const digit = hexDigitValue(source.charCodeAt(state.position + index));
    if (digit < 0) {
      recordSyntaxError(state, "Invalid Unicode escape sequence");
      return undefined;
    }
    codePoint = (codePoint << 4) | digit;
  }
  state.position += digitCount;
  if (
    codePoint > MAXIMUM_UNICODE_CODE_POINT ||
    (codePoint >= SURROGATE_START && codePoint <= SURROGATE_END)
  ) {
    return REPLACEMENT_CHARACTER;
  }
  return String.fromCodePoint(codePoint);
}

/** Parses a double-quoted FTL string literal with escape decoding. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
export function parseStringLiteral(state: ParserState): StringLiteralNode | undefined {
  const { length, source } = state;
  if (state.position >= length || source.charCodeAt(state.position) !== CHAR_QUOTE) {
    return undefined;
  }
  state.position += 1;
  let segmentStart = state.position;
  let result = "";
  let hasEscapes = false;

  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_QUOTE) {
      const value = hasEscapes
        ? result + source.slice(segmentStart, state.position)
        : source.slice(segmentStart, state.position);
      state.position += 1;
      return { type: "str", value };
    }
    if (
      code === CHAR_LF ||
      (code === CHAR_CR && source.charCodeAt(state.position + 1) === CHAR_LF)
    ) {
      recordSyntaxError(state, "Unclosed string literal");
      return undefined;
    }
    if (code === CHAR_BACKSLASH) {
      hasEscapes = true;
      result += source.slice(segmentStart, state.position);
      state.position += 1;
      if (state.position >= length) {
        recordSyntaxError(state, "Unclosed escape sequence in string literal");
        return undefined;
      }
      const escaped = source.charCodeAt(state.position);
      if (escaped === CHAR_QUOTE) {
        result += '"';
        state.position += 1;
      } else if (escaped === CHAR_BACKSLASH) {
        result += "\\";
        state.position += 1;
      } else if (escaped === CHAR_LOWER_U) {
        state.position += 1;
        const decoded = parseUnicodeEscape(state, 4);
        if (decoded === undefined) {
          return undefined;
        }
        result += decoded;
      } else if (escaped === CHAR_UPPER_U) {
        state.position += 1;
        const decoded = parseUnicodeEscape(state, 6);
        if (decoded === undefined) {
          return undefined;
        }
        result += decoded;
      } else {
        recordSyntaxError(state, `Unknown escape sequence '\\${source[state.position]}'`);
        return undefined;
      }
      segmentStart = state.position;
      continue;
    }
    state.position += 1;
  }

  recordSyntaxError(state, "Unclosed string literal");
  return undefined;
}

/** Parses an FTL string or number literal at the current cursor position. */
export function parseLiteral(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
  state: ParserState,
): StringLiteralNode | NumberLiteralNode | undefined {
  const { length, source } = state;
  if (state.position >= length) {
    return undefined;
  }
  const code = source.charCodeAt(state.position);
  if (code === CHAR_QUOTE) {
    return parseStringLiteral(state);
  }
  if (
    isAsciiDigit(code) ||
    (code === CHAR_MINUS && isAsciiDigit(source.charCodeAt(state.position + 1)))
  ) {
    return parseNumberLiteral(state);
  }
  return undefined;
}

// --- Pattern Text & Continuation Helpers ------------------------------------

/** Reads a contiguous run of pattern text characters up to a brace or line ending. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function readTextRun(state: ParserState): string | undefined {
  const { length, source } = state;
  const start = state.position;
  let cursor = start;
  while (cursor < length) {
    const code = source.charCodeAt(cursor);
    if (code === CHAR_LBRACE || code === CHAR_RBRACE || code === CHAR_LF) {
      break;
    }
    if (code === CHAR_CR && cursor + 1 < length && source.charCodeAt(cursor + 1) === CHAR_LF) {
      break;
    }
    cursor += 1;
  }
  if (cursor === start) {
    return undefined;
  }
  state.position = cursor;
  return source.slice(start, cursor);
}

/** Scans blank lines and leading indentation for a multiline pattern continuation. */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser cursor position in place
export function scanContinuationIndent(state: ParserState): IndentToken | undefined {
  const savedPosition = state.position;
  let newlineCount = 0;
  let spaces = 0;

  while (true) {
    spaces = skipInlineSpaces(state);
    if (!consumeLineEnd(state)) {
      break;
    }
    newlineCount += 1;
  }

  if (newlineCount === 0 || state.position >= state.length) {
    state.position = savedPosition;
    return undefined;
  }

  const nextCode = state.source.charCodeAt(state.position);
  if (
    nextCode === CHAR_DOT ||
    nextCode === CHAR_LBRACKET ||
    nextCode === CHAR_STAR ||
    nextCode === CHAR_RBRACE
  ) {
    state.position = savedPosition;
    return undefined;
  }

  if (nextCode === CHAR_LBRACE || spaces > 0) {
    return { newlineCount, spaces, type: "indent" };
  }

  state.position = savedPosition;
  return undefined;
}

/** Strips trailing ASCII spaces from a single-line or final pattern text run. */
export function trimTrailingSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === CHAR_SPACE) {
    end -= 1;
  }
  return end === text.length ? text : text.slice(0, end);
}

/** Strips common indentation from raw pattern elements and coalesces adjacent strings. */
export function bakePatternElements(
  rawElements: readonly (PatternElement | IndentToken)[],
  commonIndent: number,
): FluentPattern | undefined {
  const normalizedIndent = commonIndent === Number.POSITIVE_INFINITY ? 0 : commonIndent;
  const lastIndex = rawElements.length - 1;
  const baked: PatternElement[] = [];

  for (let index = 0; index <= lastIndex; index += 1) {
    const rawElement = rawElements[index];
    if (rawElement === undefined) {
      continue;
    }
    let piece: PatternElement;
    if (typeof rawElement === "string") {
      piece = index === lastIndex ? trimTrailingSpaces(rawElement) : rawElement;
      if (piece.length === 0) {
        continue;
      }
    } else if (rawElement.type === "indent") {
      const extraSpaces =
        rawElement.spaces > normalizedIndent ? rawElement.spaces - normalizedIndent : 0;
      const prefix =
        (rawElement.newlineCount > 0 ? "\n".repeat(rawElement.newlineCount) : "") +
        (extraSpaces > 0 ? " ".repeat(extraSpaces) : "");
      if (prefix.length === 0) {
        continue;
      }
      piece = prefix;
    } else {
      piece = rawElement;
    }

    const lastBaked = baked.at(-1);
    if (typeof piece === "string" && typeof lastBaked === "string") {
      baked[baked.length - 1] = `${lastBaked}${piece}`;
    } else {
      baked.push(piece);
    }
  }

  if (baked.length === 0) {
    return undefined;
  }
  if (baked.length === 1 && typeof baked[0] === "string") {
    return baked[0];
  }
  return baked;
}
