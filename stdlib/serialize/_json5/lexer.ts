/** JSON5 character classification, code unit constants, whitespace/comment skipping, and lexer helpers.
 *
 * @module ttunlov:serialize/_json5/lexer
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

const IDENTIFIER_START_PATTERN = /^[\p{ID_Start}$_]$/u;
const IDENTIFIER_PART_PATTERN = /^[\p{ID_Continue}$\u200C\u200D]$/u;
const UNICODE_SPACE_SEPARATOR_PATTERN = /^\p{Space_Separator}$/u;

export const HEXADECIMAL_ESCAPE_LENGTH: number = 2;
export const UNICODE_ESCAPE_LENGTH: number = 4;

export const CODE_UNIT_TAB: number = 0x09;
export const CODE_UNIT_LINE_FEED: number = 0x0a;
export const CODE_UNIT_VERTICAL_TAB: number = 0x0b;
export const CODE_UNIT_FORM_FEED: number = 0x0c;
export const CODE_UNIT_CARRIAGE_RETURN: number = 0x0d;
export const CODE_UNIT_SPACE: number = 0x20;
export const CODE_UNIT_DOUBLE_QUOTE: number = 0x22;
export const CODE_UNIT_DOLLAR: number = 0x24;
export const CODE_UNIT_SINGLE_QUOTE: number = 0x27;
export const CODE_UNIT_PLUS: number = 0x2b;
export const CODE_UNIT_COMMA: number = 0x2c;
export const CODE_UNIT_MINUS: number = 0x2d;
export const CODE_UNIT_DOT: number = 0x2e;
export const CODE_UNIT_SLASH: number = 0x2f;
export const CODE_UNIT_DIGIT_ZERO: number = 0x30;
export const CODE_UNIT_DIGIT_ONE: number = 0x31;
export const CODE_UNIT_DIGIT_NINE: number = 0x39;
export const CODE_UNIT_COLON: number = 0x3a;
export const CODE_UNIT_UPPER_A: number = 0x41;
export const CODE_UNIT_UPPER_E: number = 0x45;
export const CODE_UNIT_UPPER_F: number = 0x46;
export const CODE_UNIT_UPPER_I: number = 0x49;
export const CODE_UNIT_UPPER_N: number = 0x4e;
export const CODE_UNIT_UPPER_X: number = 0x58;
export const CODE_UNIT_LEFT_BRACKET: number = 0x5b;
export const CODE_UNIT_BACKSLASH: number = 0x5c;
export const CODE_UNIT_RIGHT_BRACKET: number = 0x5d;
export const CODE_UNIT_UNDERSCORE: number = 0x5f;
export const CODE_UNIT_LOWER_A: number = 0x61;
export const CODE_UNIT_LOWER_B: number = 0x62;
export const CODE_UNIT_LOWER_E: number = 0x65;
export const CODE_UNIT_LOWER_F: number = 0x66;
export const CODE_UNIT_LOWER_N: number = 0x6e;
export const CODE_UNIT_LOWER_R: number = 0x72;
export const CODE_UNIT_LOWER_T: number = 0x74;
export const CODE_UNIT_LOWER_U: number = 0x75;
export const CODE_UNIT_LOWER_V: number = 0x76;
export const CODE_UNIT_LOWER_X: number = 0x78;
export const CODE_UNIT_LEFT_BRACE: number = 0x7b;
export const CODE_UNIT_RIGHT_BRACE: number = 0x7d;
export const CODE_UNIT_STAR: number = 0x2a;
export const CODE_UNIT_NBSP: number = 0x00a0;
export const CODE_UNIT_LINE_SEPARATOR: number = 0x2028;
export const CODE_UNIT_PARAGRAPH_SEPARATOR: number = 0x2029;
export const CODE_UNIT_BOM: number = 0xfeff;
export const CODE_UNIT_MAX_ASCII: number = 0x7f;

export interface JSON5ParserState {
  readonly sourceText: string;
  readonly sourceLength: number;
  cursor: number;
}

export function consumeDecimalDigits(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): number {
  const digitsStart = state.cursor;
  while (
    state.cursor < state.sourceLength &&
    isDecimalDigit(state.sourceText.charCodeAt(state.cursor))
  ) {
    state.cursor += 1;
  }
  return state.cursor - digitsStart;
}

export function readHexDigits(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
  digitCount: number,
): number {
  let accumulatedValue = 0;
  for (let offset = 0; offset < digitCount; offset += 1) {
    if (state.cursor >= state.sourceLength) {
      throw createSyntaxError(state, "Unexpected end of JSON5 input in hexadecimal escape");
    }
    const digitValue = decodeHexDigit(state.sourceText.charCodeAt(state.cursor));
    if (digitValue === -1) {
      throw createSyntaxError(
        state,
        `Invalid hexadecimal digit '${state.sourceText[state.cursor]}' in escape sequence`,
      );
    }
    accumulatedValue = (accumulatedValue << 4) | digitValue;
    state.cursor += 1;
  }
  return accumulatedValue;
}

export function expectLiteral(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
  expected: string,
): void {
  if (!state.sourceText.startsWith(expected, state.cursor)) {
    throw createSyntaxError(state, `Expected literal '${expected}'`);
  }
  state.cursor += expected.length;
}

export function skipWhitespaceAndComments(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): void {
  while (state.cursor < state.sourceLength) {
    const codeUnit = state.sourceText.charCodeAt(state.cursor);
    if (isJSON5Whitespace(codeUnit)) {
      state.cursor += 1;
      continue;
    }
    if (codeUnit === CODE_UNIT_SLASH) {
      const nextCodeUnit = state.sourceText.charCodeAt(state.cursor + 1);
      if (nextCodeUnit === CODE_UNIT_SLASH) {
        skipSingleLineComment(state);
        continue;
      }
      if (nextCodeUnit === CODE_UNIT_STAR) {
        skipMultiLineComment(state);
        continue;
      }
    }
    break;
  }
}

function skipSingleLineComment(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): void {
  state.cursor += 2;
  while (state.cursor < state.sourceLength) {
    const codeUnit = state.sourceText.charCodeAt(state.cursor);
    state.cursor += 1;
    if (
      codeUnit === CODE_UNIT_LINE_FEED ||
      codeUnit === CODE_UNIT_CARRIAGE_RETURN ||
      codeUnit === CODE_UNIT_LINE_SEPARATOR ||
      codeUnit === CODE_UNIT_PARAGRAPH_SEPARATOR
    ) {
      return;
    }
  }
}

function skipMultiLineComment(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): void {
  state.cursor += 2;
  while (state.cursor < state.sourceLength) {
    const codeUnit = state.sourceText.charCodeAt(state.cursor);
    if (
      codeUnit === CODE_UNIT_STAR &&
      state.sourceText.charCodeAt(state.cursor + 1) === CODE_UNIT_SLASH
    ) {
      state.cursor += 2;
      return;
    }
    state.cursor += 1;
  }
  throw createSyntaxError(state, "Unterminated multi-line comment");
}

export function peekCodeUnit(state: Readonly<JSON5ParserState>): number {
  return state.cursor < state.sourceLength ? state.sourceText.charCodeAt(state.cursor) : -1;
}

export function createSyntaxError(state: Readonly<JSON5ParserState>, message: string): SyntaxError {
  return new SyntaxError(`Invalid JSON5 at offset ${state.cursor}: ${message}`);
}

export function isDecimalDigit(codeUnit: number): boolean {
  return codeUnit >= CODE_UNIT_DIGIT_ZERO && codeUnit <= CODE_UNIT_DIGIT_NINE;
}

export function decodeHexDigit(codeUnit: number): number {
  if (codeUnit >= CODE_UNIT_DIGIT_ZERO && codeUnit <= CODE_UNIT_DIGIT_NINE) {
    return codeUnit - CODE_UNIT_DIGIT_ZERO;
  }
  if (codeUnit >= CODE_UNIT_UPPER_A && codeUnit <= CODE_UNIT_UPPER_F) {
    return codeUnit - CODE_UNIT_UPPER_A + 10;
  }
  if (codeUnit >= CODE_UNIT_LOWER_A && codeUnit <= CODE_UNIT_LOWER_F) {
    return codeUnit - CODE_UNIT_LOWER_A + 10;
  }
  return -1;
}

export function isHexDigit(codeUnit: number): boolean {
  return decodeHexDigit(codeUnit) !== -1;
}

function isJSON5Whitespace(codeUnit: number): boolean {
  if (
    codeUnit === CODE_UNIT_TAB ||
    codeUnit === CODE_UNIT_LINE_FEED ||
    codeUnit === CODE_UNIT_VERTICAL_TAB ||
    codeUnit === CODE_UNIT_FORM_FEED ||
    codeUnit === CODE_UNIT_CARRIAGE_RETURN ||
    codeUnit === CODE_UNIT_SPACE ||
    codeUnit === CODE_UNIT_NBSP ||
    codeUnit === CODE_UNIT_LINE_SEPARATOR ||
    codeUnit === CODE_UNIT_PARAGRAPH_SEPARATOR ||
    codeUnit === CODE_UNIT_BOM
  ) {
    return true;
  }
  if (codeUnit <= CODE_UNIT_MAX_ASCII) {
    return false;
  }
  return UNICODE_SPACE_SEPARATOR_PATTERN.test(String.fromCharCode(codeUnit));
}

export function isIdentifierStartCodePoint(codePoint: number, character: string): boolean {
  if (codePoint === CODE_UNIT_DOLLAR || codePoint === CODE_UNIT_UNDERSCORE) {
    return true;
  }
  return IDENTIFIER_START_PATTERN.test(character);
}

export function isIdentifierPartCodePoint(codePoint: number, character: string): boolean {
  if (codePoint === CODE_UNIT_DOLLAR || codePoint === CODE_UNIT_UNDERSCORE) {
    return true;
  }
  return IDENTIFIER_PART_PATTERN.test(character);
}
