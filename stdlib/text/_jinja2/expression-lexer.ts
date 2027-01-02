/**
 * `ttunlov:text/_jinja2/expression-lexer`: Jinja2 expression-segment tokenizer
 * for strings, numbers, identifiers, operators, and punctuation. Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type { Token, TokenType } from "ttunlov:text/_jinja2/types";
import { TOKEN_TYPE } from "ttunlov:text/_jinja2/types";

const CHAR_TAB = 9;
const CHAR_LF = 10;
const CHAR_CR = 13;
const CHAR_SPACE = 32;
const CHAR_BANG = 33;
const CHAR_DOUBLE_QUOTE = 34;
const CHAR_PERCENT = 37;
const CHAR_SINGLE_QUOTE = 39;
const CHAR_LPAREN = 40;
const CHAR_RPAREN = 41;
const CHAR_STAR = 42;
const CHAR_PLUS = 43;
const CHAR_COMMA = 44;
const CHAR_MINUS = 45;
const CHAR_DOT = 46;
const CHAR_SLASH = 47;
const CHAR_ZERO = 48;
const CHAR_NINE = 57;
const CHAR_COLON = 58;
const CHAR_LT = 60;
const CHAR_EQ = 61;
const CHAR_GT = 62;
const CHAR_UPPER_A = 65;
const CHAR_UPPER_F = 70;
const CHAR_UPPER_Z = 90;
const CHAR_LBRACKET = 91;
const CHAR_BACKSLASH = 92;
const CHAR_RBRACKET = 93;
const CHAR_UNDERSCORE = 95;
const CHAR_LOWER_A = 97;
const CHAR_LOWER_B = 98;
const CHAR_LOWER_E = 101;
const CHAR_LOWER_F = 102;
const CHAR_LOWER_N = 110;
const CHAR_LOWER_O = 111;
const CHAR_LOWER_R = 114;
const CHAR_LOWER_T = 116;
const CHAR_LOWER_U = 117;
const CHAR_LOWER_X = 120;
const CHAR_LOWER_Z = 122;
const CHAR_LBRACE = 123;
const CHAR_PIPE = 124;
const CHAR_RBRACE = 125;
const CHAR_TILDE = 126;

export function isWhitespaceCode(code: number): boolean {
  return code === CHAR_SPACE || code === CHAR_TAB || code === CHAR_LF || code === CHAR_CR;
}

function isIdentifierStartCode(code: number): boolean {
  return (
    (code >= CHAR_UPPER_A && code <= CHAR_UPPER_Z) ||
    (code >= CHAR_LOWER_A && code <= CHAR_LOWER_Z) ||
    code === CHAR_UNDERSCORE
  );
}

export function isIdentifierContinueCode(code: number): boolean {
  return isIdentifierStartCode(code) || (code >= CHAR_ZERO && code <= CHAR_NINE);
}

function isDigitCode(code: number): boolean {
  return code >= CHAR_ZERO && code <= CHAR_NINE;
}

function isHexDigitCode(code: number): boolean {
  return (
    (code >= CHAR_ZERO && code <= CHAR_NINE) ||
    (code >= CHAR_UPPER_A && code <= CHAR_UPPER_F) ||
    (code >= CHAR_LOWER_A && code <= CHAR_LOWER_F)
  );
}

export function advanceLineColumn(
  source: string,
  fromIndex: number,
  toIndex: number,
  line: number,
  column: number,
): readonly [number, number] {
  let currentLine = line;
  let currentColumn = column;
  for (let index = fromIndex; index < toIndex; index += 1) {
    if (source.charCodeAt(index) === CHAR_LF) {
      currentLine += 1;
      currentColumn = 1;
    } else {
      currentColumn += 1;
    }
  }
  return [currentLine, currentColumn];
}

export function tokenizeExpressionSegment(
  segment: string,
  startLine: number,
  startColumn: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends expression tokens to shared lexer array in place
  tokens: Token[],
): void {
  const length = segment.length;
  let index = 0;
  let line = startLine;
  let column = startColumn;

  while (index < length) {
    const code = segment.charCodeAt(index);
    if (isWhitespaceCode(code)) {
      if (code === CHAR_LF) {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      index += 1;
      continue;
    }

    const tokenLine = line;
    const tokenColumn = column;

    if (code === CHAR_SINGLE_QUOTE || code === CHAR_DOUBLE_QUOTE) {
      const parsed = readStringLiteral(segment, index, tokenLine, tokenColumn);
      tokens.push({
        type: TOKEN_TYPE.string,
        value: parsed.value,
        line: tokenLine,
        column: tokenColumn,
      });
      const updated = advanceLineColumn(segment, index, parsed.nextIndex, line, column);
      line = updated[0];
      column = updated[1];
      index = parsed.nextIndex;
      continue;
    }

    if (isDigitCode(code)) {
      const start = index;
      index = scanNumberEnd(segment, index);
      const rawNumber = segment.slice(start, index);
      tokens.push({
        type: TOKEN_TYPE.number,
        value: rawNumber,
        line: tokenLine,
        column: tokenColumn,
      });
      column += index - start;
      continue;
    }

    if (isIdentifierStartCode(code)) {
      const start = index;
      index += 1;
      while (index < length && isIdentifierContinueCode(segment.charCodeAt(index))) {
        index += 1;
      }
      tokens.push({
        type: TOKEN_TYPE.identifier,
        value: segment.slice(start, index),
        line: tokenLine,
        column: tokenColumn,
      });
      column += index - start;
      continue;
    }

    const nextCode = index + 1 < length ? segment.charCodeAt(index + 1) : -1;
    const twoCharOp = matchTwoCharOperator(code, nextCode);
    if (twoCharOp !== undefined) {
      tokens.push({
        type: TOKEN_TYPE.operator,
        value: twoCharOp,
        line: tokenLine,
        column: tokenColumn,
      });
      index += 2;
      column += 2;
      continue;
    }

    const singleCharToken = matchSingleCharToken(code);
    if (singleCharToken !== undefined) {
      tokens.push({
        type: singleCharToken.type,
        value: singleCharToken.value,
        line: tokenLine,
        column: tokenColumn,
      });
      index += 1;
      column += 1;
      continue;
    }

    throw new SyntaxError(
      `Unexpected character '${segment.charAt(index)}' at line ${tokenLine}, column ${tokenColumn}`,
    );
  }
}

function readStringLiteral(
  segment: string,
  startIndex: number,
  line: number,
  column: number,
): { readonly nextIndex: number; readonly value: string } {
  const quoteCode = segment.charCodeAt(startIndex);
  const length = segment.length;
  let index = startIndex + 1;
  let sliceStart = index;
  let parts: string[] | undefined;

  while (index < length) {
    const code = segment.charCodeAt(index);
    if (code === quoteCode) {
      if (parts === undefined) {
        return { value: segment.slice(sliceStart, index), nextIndex: index + 1 };
      }
      if (index > sliceStart) {
        parts.push(segment.slice(sliceStart, index));
      }
      return { value: parts.join(""), nextIndex: index + 1 };
    }
    if (code === CHAR_BACKSLASH) {
      parts ??= [];
      if (index > sliceStart) {
        parts.push(segment.slice(sliceStart, index));
      }
      index += 1;
      if (index >= length) {
        throw new SyntaxError(`Unterminated string escape at line ${line}, column ${column}`);
      }
      const escaped = decodeStringEscape(segment, index, line, column);
      parts.push(escaped.value);
      index = escaped.nextIndex;
      sliceStart = index;
      continue;
    }
    index += 1;
  }

  throw new SyntaxError(`Unterminated string literal at line ${line}, column ${column}`);
}

function decodeStringEscape(
  segment: string,
  index: number,
  line: number,
  column: number,
): { readonly nextIndex: number; readonly value: string } {
  const code = segment.charCodeAt(index);
  if (code === CHAR_LOWER_N) {
    return { value: "\n", nextIndex: index + 1 };
  }
  if (code === CHAR_LOWER_R) {
    return { value: "\r", nextIndex: index + 1 };
  }
  if (code === CHAR_LOWER_T) {
    return { value: "\t", nextIndex: index + 1 };
  }
  if (code === CHAR_LOWER_B) {
    return { value: "\b", nextIndex: index + 1 };
  }
  if (code === CHAR_LOWER_F) {
    return { value: "\f", nextIndex: index + 1 };
  }
  if (code === CHAR_BACKSLASH) {
    return { value: "\\", nextIndex: index + 1 };
  }
  if (code === CHAR_SINGLE_QUOTE) {
    return { value: "'", nextIndex: index + 1 };
  }
  if (code === CHAR_DOUBLE_QUOTE) {
    return { value: '"', nextIndex: index + 1 };
  }
  if (code === CHAR_LOWER_X || code === CHAR_LOWER_U) {
    const digitCount = code === CHAR_LOWER_X ? 2 : 4;
    const hexEnd = index + 1 + digitCount;
    if (hexEnd > segment.length) {
      throw new SyntaxError(`Invalid escape sequence at line ${line}, column ${column}`);
    }
    for (let cursor = index + 1; cursor < hexEnd; cursor += 1) {
      if (!isHexDigitCode(segment.charCodeAt(cursor))) {
        throw new SyntaxError(`Invalid hex escape at line ${line}, column ${column}`);
      }
    }
    const codePoint = Number.parseInt(segment.slice(index + 1, hexEnd), 16);
    return { value: String.fromCodePoint(codePoint), nextIndex: hexEnd };
  }
  return { value: segment.charAt(index), nextIndex: index + 1 };
}

function scanNumberEnd(segment: string, startIndex: number): number {
  const length = segment.length;
  let index = startIndex;

  if (segment.charCodeAt(index) === CHAR_ZERO && index + 1 < length) {
    const prefix = segment.charCodeAt(index + 1);
    if (prefix === CHAR_LOWER_X || prefix === 88) {
      index += 2;
      while (
        index < length &&
        (isHexDigitCode(segment.charCodeAt(index)) || segment.charCodeAt(index) === CHAR_UNDERSCORE)
      ) {
        index += 1;
      }
      return index;
    }
    if (prefix === CHAR_LOWER_O || prefix === 79 || prefix === CHAR_LOWER_B || prefix === 66) {
      index += 2;
      while (
        index < length &&
        (isDigitCode(segment.charCodeAt(index)) || segment.charCodeAt(index) === CHAR_UNDERSCORE)
      ) {
        index += 1;
      }
      return index;
    }
  }

  while (
    index < length &&
    (isDigitCode(segment.charCodeAt(index)) || segment.charCodeAt(index) === CHAR_UNDERSCORE)
  ) {
    index += 1;
  }

  if (
    index + 1 < length &&
    segment.charCodeAt(index) === CHAR_DOT &&
    isDigitCode(segment.charCodeAt(index + 1))
  ) {
    index += 1;
    while (
      index < length &&
      (isDigitCode(segment.charCodeAt(index)) || segment.charCodeAt(index) === CHAR_UNDERSCORE)
    ) {
      index += 1;
    }
  }

  if (index < length) {
    const exponentCode = segment.charCodeAt(index);
    if (exponentCode === CHAR_LOWER_E || exponentCode === 69) {
      let lookahead = index + 1;
      if (
        lookahead < length &&
        (segment.charCodeAt(lookahead) === CHAR_PLUS ||
          segment.charCodeAt(lookahead) === CHAR_MINUS)
      ) {
        lookahead += 1;
      }
      if (lookahead < length && isDigitCode(segment.charCodeAt(lookahead))) {
        index = lookahead + 1;
        while (
          index < length &&
          (isDigitCode(segment.charCodeAt(index)) || segment.charCodeAt(index) === CHAR_UNDERSCORE)
        ) {
          index += 1;
        }
      }
    }
  }

  return index;
}

function matchTwoCharOperator(first: number, second: number): string | undefined {
  if (first === CHAR_EQ && second === CHAR_EQ) {
    return "==";
  }
  if (first === CHAR_BANG && second === CHAR_EQ) {
    return "!=";
  }
  if (first === CHAR_LT && second === CHAR_EQ) {
    return "<=";
  }
  if (first === CHAR_GT && second === CHAR_EQ) {
    return ">=";
  }
  if (first === CHAR_SLASH && second === CHAR_SLASH) {
    return "//";
  }
  if (first === CHAR_STAR && second === CHAR_STAR) {
    return "**";
  }
  return undefined;
}

function matchSingleCharToken(
  code: number,
): { readonly type: TokenType; readonly value: string } | undefined {
  switch (code) {
    case CHAR_PLUS:
      return { type: TOKEN_TYPE.operator, value: "+" };
    case CHAR_MINUS:
      return { type: TOKEN_TYPE.operator, value: "-" };
    case CHAR_STAR:
      return { type: TOKEN_TYPE.operator, value: "*" };
    case CHAR_SLASH:
      return { type: TOKEN_TYPE.operator, value: "/" };
    case CHAR_PERCENT:
      return { type: TOKEN_TYPE.operator, value: "%" };
    case CHAR_TILDE:
      return { type: TOKEN_TYPE.operator, value: "~" };
    case CHAR_LT:
      return { type: TOKEN_TYPE.operator, value: "<" };
    case CHAR_GT:
      return { type: TOKEN_TYPE.operator, value: ">" };
    case CHAR_EQ:
      return { type: TOKEN_TYPE.operator, value: "=" };
    case CHAR_PIPE:
      return { type: TOKEN_TYPE.punctuation, value: "|" };
    case CHAR_DOT:
      return { type: TOKEN_TYPE.punctuation, value: "." };
    case CHAR_COMMA:
      return { type: TOKEN_TYPE.punctuation, value: "," };
    case CHAR_COLON:
      return { type: TOKEN_TYPE.punctuation, value: ":" };
    case CHAR_LPAREN:
      return { type: TOKEN_TYPE.punctuation, value: "(" };
    case CHAR_RPAREN:
      return { type: TOKEN_TYPE.punctuation, value: ")" };
    case CHAR_LBRACKET:
      return { type: TOKEN_TYPE.punctuation, value: "[" };
    case CHAR_RBRACKET:
      return { type: TOKEN_TYPE.punctuation, value: "]" };
    case CHAR_LBRACE:
      return { type: TOKEN_TYPE.punctuation, value: "{" };
    case CHAR_RBRACE:
      return { type: TOKEN_TYPE.punctuation, value: "}" };
    default:
      return undefined;
  }
}
