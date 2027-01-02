/** Recursive-descent JSON5 document parser built on the internal JSON5 lexer helpers.
 *
 * @module ttunlov:serialize/_json5/parser
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { JSON5ParserState } from "ttunlov:serialize/_json5/lexer";
import type { Reviver } from "ttunlov:serialize/types";
import {
  CODE_UNIT_BACKSLASH,
  CODE_UNIT_CARRIAGE_RETURN,
  CODE_UNIT_COLON,
  CODE_UNIT_COMMA,
  CODE_UNIT_DIGIT_ONE,
  CODE_UNIT_DIGIT_NINE,
  CODE_UNIT_DIGIT_ZERO,
  CODE_UNIT_DOT,
  CODE_UNIT_DOUBLE_QUOTE,
  CODE_UNIT_LEFT_BRACE,
  CODE_UNIT_LEFT_BRACKET,
  CODE_UNIT_LINE_FEED,
  CODE_UNIT_LINE_SEPARATOR,
  CODE_UNIT_LOWER_B,
  CODE_UNIT_LOWER_E,
  CODE_UNIT_LOWER_F,
  CODE_UNIT_LOWER_N,
  CODE_UNIT_LOWER_R,
  CODE_UNIT_LOWER_T,
  CODE_UNIT_LOWER_U,
  CODE_UNIT_LOWER_V,
  CODE_UNIT_LOWER_X,
  CODE_UNIT_MINUS,
  CODE_UNIT_PARAGRAPH_SEPARATOR,
  CODE_UNIT_PLUS,
  CODE_UNIT_RIGHT_BRACE,
  CODE_UNIT_RIGHT_BRACKET,
  CODE_UNIT_SINGLE_QUOTE,
  CODE_UNIT_UPPER_E,
  CODE_UNIT_UPPER_I,
  CODE_UNIT_UPPER_N,
  CODE_UNIT_UPPER_X,
  HEXADECIMAL_ESCAPE_LENGTH,
  UNICODE_ESCAPE_LENGTH,
  consumeDecimalDigits,
  createSyntaxError,
  expectLiteral,
  isDecimalDigit,
  isHexDigit,
  isIdentifierPartCodePoint,
  isIdentifierStartCodePoint,
  peekCodeUnit,
  readHexDigits,
  skipWhitespaceAndComments,
} from "ttunlov:serialize/_json5/lexer";
import { walkReviver } from "ttunlov:serialize/values";
import { defineOwnProperty } from "ttunlov:shared/values";

/**
 * Parses a JSON5 string into a JavaScript value.
 *
 * Supports line and block comments, trailing commas, unquoted identifier keys,
 * single-quoted strings, and hexadecimal numbers.
 *
 * @param text JSON5 document string to parse.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @returns Parsed JavaScript value.
 * @throws `SyntaxError` When `text` is not valid JSON5.
 *
 * @example
 * ```ts
 * import * as JSON5 from "ttunlov:serialize/json5";
 *
 * const parsed = JSON5.parse("{ host: '127.0.0.1', port: 0x1f90, }") as {
 *   readonly host: string;
 *   readonly port: number;
 * };
 * console.log(`${parsed.host}:${parsed.port}`);
 * ```
 */
export function parse(text: string, reviver?: Reviver): unknown {
  const sourceText = text;
  const state: JSON5ParserState = {
    sourceText,
    sourceLength: sourceText.length,
    cursor: 0,
  };
  const parsedValue = parseDocument(state);
  return typeof reviver === "function" ? walkReviver(parsedValue, reviver) : parsedValue;
}

export function parseDocument(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): unknown {
  skipWhitespaceAndComments(state);
  if (state.cursor >= state.sourceLength) {
    throw createSyntaxError(state, "Unexpected end of JSON5 input");
  }
  const parsedValue = parseValue(state);
  skipWhitespaceAndComments(state);
  if (state.cursor < state.sourceLength) {
    throw createSyntaxError(state, `Unexpected character '${state.sourceText[state.cursor]}'`);
  }
  return parsedValue;
}

function parseValue(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): unknown {
  skipWhitespaceAndComments(state);
  if (state.cursor >= state.sourceLength) {
    throw createSyntaxError(state, "Unexpected end of JSON5 input");
  }
  const codeUnit = state.sourceText.charCodeAt(state.cursor);
  if (codeUnit === CODE_UNIT_LEFT_BRACE) {
    return parseObject(state);
  }
  if (codeUnit === CODE_UNIT_LEFT_BRACKET) {
    return parseArray(state);
  }
  if (codeUnit === CODE_UNIT_DOUBLE_QUOTE || codeUnit === CODE_UNIT_SINGLE_QUOTE) {
    return parseString(state);
  }
  if (codeUnit === CODE_UNIT_LOWER_T) {
    expectLiteral(state, "true");
    return true;
  }
  if (codeUnit === CODE_UNIT_LOWER_F) {
    expectLiteral(state, "false");
    return false;
  }
  if (codeUnit === CODE_UNIT_LOWER_N) {
    expectLiteral(state, "null");
    return null;
  }
  if (
    codeUnit === CODE_UNIT_PLUS ||
    codeUnit === CODE_UNIT_MINUS ||
    codeUnit === CODE_UNIT_DOT ||
    isDecimalDigit(codeUnit) ||
    codeUnit === CODE_UNIT_UPPER_I ||
    codeUnit === CODE_UNIT_UPPER_N
  ) {
    return parseNumber(state);
  }
  throw createSyntaxError(state, `Unexpected character '${state.sourceText[state.cursor]}'`);
}

function parseObject(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): Record<string, unknown> {
  state.cursor += 1;
  const record: Record<string, unknown> = {};
  skipWhitespaceAndComments(state);
  if (peekCodeUnit(state) === CODE_UNIT_RIGHT_BRACE) {
    state.cursor += 1;
    return record;
  }

  while (true) {
    const propertyKey = parsePropertyKey(state);
    skipWhitespaceAndComments(state);
    if (peekCodeUnit(state) !== CODE_UNIT_COLON) {
      throw createSyntaxError(state, "Expected ':' after property name in object");
    }
    state.cursor += 1;
    const propertyValue = parseValue(state);
    defineOwnProperty(record, propertyKey, propertyValue);

    skipWhitespaceAndComments(state);
    const separatorCodeUnit = peekCodeUnit(state);
    if (separatorCodeUnit === CODE_UNIT_COMMA) {
      state.cursor += 1;
      skipWhitespaceAndComments(state);
      if (peekCodeUnit(state) === CODE_UNIT_RIGHT_BRACE) {
        state.cursor += 1;
        return record;
      }
      continue;
    }
    if (separatorCodeUnit === CODE_UNIT_RIGHT_BRACE) {
      state.cursor += 1;
      return record;
    }
    throw createSyntaxError(state, "Expected ',' or '}' in object");
  }
}

function parsePropertyKey(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): string {
  if (state.cursor >= state.sourceLength) {
    throw createSyntaxError(state, "Unexpected end of JSON5 input while reading property name");
  }
  const codeUnit = state.sourceText.charCodeAt(state.cursor);
  if (codeUnit === CODE_UNIT_DOUBLE_QUOTE || codeUnit === CODE_UNIT_SINGLE_QUOTE) {
    return parseString(state);
  }
  return parseIdentifierName(state);
}

function parseIdentifierName(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): string {
  let identifierText = "";
  let isFirstCharacter = true;

  while (state.cursor < state.sourceLength) {
    const codeUnit = state.sourceText.charCodeAt(state.cursor);
    if (codeUnit === CODE_UNIT_BACKSLASH) {
      state.cursor += 1;
      if (peekCodeUnit(state) !== CODE_UNIT_LOWER_U) {
        throw createSyntaxError(state, "Invalid escape sequence in identifier name");
      }
      state.cursor += 1;
      const escapedCodeUnit = readHexDigits(state, UNICODE_ESCAPE_LENGTH);
      const escapedCharacter = String.fromCharCode(escapedCodeUnit);
      const isValidEscaped = isFirstCharacter
        ? isIdentifierStartCodePoint(escapedCodeUnit, escapedCharacter)
        : isIdentifierPartCodePoint(escapedCodeUnit, escapedCharacter);
      if (!isValidEscaped) {
        throw createSyntaxError(state, "Invalid Unicode escape in identifier name");
      }
      identifierText += escapedCharacter;
      isFirstCharacter = false;
      continue;
    }

    const codePoint = state.sourceText.codePointAt(state.cursor);
    if (codePoint === undefined) {
      break;
    }
    const character = String.fromCodePoint(codePoint);
    const isValidCharacter = isFirstCharacter
      ? isIdentifierStartCodePoint(codePoint, character)
      : isIdentifierPartCodePoint(codePoint, character);
    if (!isValidCharacter) {
      break;
    }
    identifierText += character;
    state.cursor += character.length;
    isFirstCharacter = false;
  }

  if (identifierText.length === 0) {
    throw createSyntaxError(state, "Expected identifier name in object");
  }
  return identifierText;
}

function parseArray(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): unknown[] {
  state.cursor += 1;
  const elements: unknown[] = [];
  skipWhitespaceAndComments(state);
  if (peekCodeUnit(state) === CODE_UNIT_RIGHT_BRACKET) {
    state.cursor += 1;
    return elements;
  }

  while (true) {
    elements.push(parseValue(state));
    skipWhitespaceAndComments(state);
    const separatorCodeUnit = peekCodeUnit(state);
    if (separatorCodeUnit === CODE_UNIT_COMMA) {
      state.cursor += 1;
      skipWhitespaceAndComments(state);
      if (peekCodeUnit(state) === CODE_UNIT_RIGHT_BRACKET) {
        state.cursor += 1;
        return elements;
      }
      continue;
    }
    if (separatorCodeUnit === CODE_UNIT_RIGHT_BRACKET) {
      state.cursor += 1;
      return elements;
    }
    throw createSyntaxError(state, "Expected ',' or ']' in array");
  }
}

function parseString(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): string {
  const quoteCodeUnit = state.sourceText.charCodeAt(state.cursor);
  state.cursor += 1;
  const parts: string[] = [];
  let chunkStart = state.cursor;

  while (state.cursor < state.sourceLength) {
    const codeUnit = state.sourceText.charCodeAt(state.cursor);
    if (codeUnit === quoteCodeUnit) {
      const end = state.cursor;
      state.cursor += 1;
      if (parts.length === 0) {
        return state.sourceText.slice(chunkStart, end);
      }
      if (end > chunkStart) {
        parts.push(state.sourceText.slice(chunkStart, end));
      }
      return parts.join("");
    }
    if (codeUnit === CODE_UNIT_LINE_FEED || codeUnit === CODE_UNIT_CARRIAGE_RETURN) {
      throw createSyntaxError(state, "Unescaped line terminator in string literal");
    }
    if (codeUnit === CODE_UNIT_BACKSLASH) {
      if (state.cursor > chunkStart) {
        parts.push(state.sourceText.slice(chunkStart, state.cursor));
      }
      state.cursor += 1;
      parts.push(parseEscapeSequence(state));
      chunkStart = state.cursor;
      continue;
    }
    state.cursor += 1;
  }

  throw createSyntaxError(state, "Unterminated string literal");
}

function parseEscapeSequence(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): string {
  if (state.cursor >= state.sourceLength) {
    throw createSyntaxError(state, "Unexpected end of JSON5 input in escape sequence");
  }
  const codeUnit = state.sourceText.charCodeAt(state.cursor);
  state.cursor += 1;

  switch (codeUnit) {
    case CODE_UNIT_SINGLE_QUOTE:
      return "'";
    case CODE_UNIT_DOUBLE_QUOTE:
      return '"';
    case CODE_UNIT_BACKSLASH:
      return "\\";
    case CODE_UNIT_LOWER_B:
      return "\b";
    case CODE_UNIT_LOWER_F:
      return "\f";
    case CODE_UNIT_LOWER_N:
      return "\n";
    case CODE_UNIT_LOWER_R:
      return "\r";
    case CODE_UNIT_LOWER_T:
      return "\t";
    case CODE_UNIT_LOWER_V:
      return "\v";
    case CODE_UNIT_DIGIT_ZERO:
      if (isDecimalDigit(peekCodeUnit(state))) {
        throw createSyntaxError(state, "Octal escape sequences are not allowed in JSON5");
      }
      return "\0";
    case CODE_UNIT_LOWER_X:
      return String.fromCharCode(readHexDigits(state, HEXADECIMAL_ESCAPE_LENGTH));
    case CODE_UNIT_LOWER_U:
      return String.fromCharCode(readHexDigits(state, UNICODE_ESCAPE_LENGTH));
    case CODE_UNIT_CARRIAGE_RETURN:
      if (peekCodeUnit(state) === CODE_UNIT_LINE_FEED) {
        state.cursor += 1;
      }
      return "";
    case CODE_UNIT_LINE_FEED:
    case CODE_UNIT_LINE_SEPARATOR:
    case CODE_UNIT_PARAGRAPH_SEPARATOR:
      return "";
    default:
      if (codeUnit >= CODE_UNIT_DIGIT_ONE && codeUnit <= CODE_UNIT_DIGIT_NINE) {
        throw createSyntaxError(state, "Decimal escape sequences are not allowed in JSON5");
      }
      return String.fromCharCode(codeUnit);
  }
}

function parseNumber(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
): number {
  const startIndex = state.cursor;
  let sign = 1;
  const firstCodeUnit = peekCodeUnit(state);
  if (firstCodeUnit === CODE_UNIT_PLUS) {
    state.cursor += 1;
  } else if (firstCodeUnit === CODE_UNIT_MINUS) {
    sign = -1;
    state.cursor += 1;
  }

  if (state.cursor >= state.sourceLength) {
    throw createSyntaxError(state, "Unexpected end of JSON5 input in number");
  }

  const bodyCodeUnit = state.sourceText.charCodeAt(state.cursor);
  if (bodyCodeUnit === CODE_UNIT_UPPER_I) {
    expectLiteral(state, "Infinity");
    return sign * Number.POSITIVE_INFINITY;
  }
  if (bodyCodeUnit === CODE_UNIT_UPPER_N) {
    expectLiteral(state, "NaN");
    return Number.NaN;
  }

  if (bodyCodeUnit === CODE_UNIT_DIGIT_ZERO) {
    const nextCodeUnit = state.sourceText.charCodeAt(state.cursor + 1);
    if (nextCodeUnit === CODE_UNIT_LOWER_X || nextCodeUnit === CODE_UNIT_UPPER_X) {
      return parseHexadecimalNumber(state, sign);
    }
    state.cursor += 1;
    if (isDecimalDigit(peekCodeUnit(state))) {
      throw createSyntaxError(state, "Leading zeros in decimal numbers are not allowed in JSON5");
    }
  } else if (isDecimalDigit(bodyCodeUnit)) {
    consumeDecimalDigits(state);
  } else if (bodyCodeUnit !== CODE_UNIT_DOT) {
    throw createSyntaxError(
      state,
      `Invalid character '${state.sourceText[state.cursor]}' in number`,
    );
  }

  const hadIntegerPart = bodyCodeUnit !== CODE_UNIT_DOT;
  if (peekCodeUnit(state) === CODE_UNIT_DOT) {
    state.cursor += 1;
    const fractionDigitsCount = consumeDecimalDigits(state);
    if (!hadIntegerPart && fractionDigitsCount === 0) {
      throw createSyntaxError(state, "Expected digits after decimal point in number");
    }
  }

  const exponentCodeUnit = peekCodeUnit(state);
  if (exponentCodeUnit === CODE_UNIT_LOWER_E || exponentCodeUnit === CODE_UNIT_UPPER_E) {
    state.cursor += 1;
    const exponentSignCodeUnit = peekCodeUnit(state);
    if (exponentSignCodeUnit === CODE_UNIT_PLUS || exponentSignCodeUnit === CODE_UNIT_MINUS) {
      state.cursor += 1;
    }
    const exponentDigitsCount = consumeDecimalDigits(state);
    if (exponentDigitsCount === 0) {
      throw createSyntaxError(state, "Expected digits in number exponent");
    }
  }

  return Number(state.sourceText.slice(startIndex, state.cursor));
}

function parseHexadecimalNumber(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances JSON5 parser cursor in place
  state: JSON5ParserState,
  sign: number,
): number {
  state.cursor += 2;
  const digitsStart = state.cursor;
  while (
    state.cursor < state.sourceLength &&
    isHexDigit(state.sourceText.charCodeAt(state.cursor))
  ) {
    state.cursor += 1;
  }
  if (state.cursor === digitsStart) {
    throw createSyntaxError(state, "Expected hexadecimal digits after '0x'");
  }
  const hexadecimalDigits = state.sourceText.slice(digitsStart, state.cursor);
  return sign * Number.parseInt(hexadecimalDigits, 16);
}
