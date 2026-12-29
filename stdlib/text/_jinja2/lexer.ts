/**
 * `ttunlov:text/_jinja2/lexer`: Single-pass Jinja2 template tokenizer using
 * `charCodeAt` scanning and span slicing. Not part of the public API surface.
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
const CHAR_HASH = 35;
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

function isWhitespaceCode(code: number): boolean {
  return code === CHAR_SPACE || code === CHAR_TAB || code === CHAR_LF || code === CHAR_CR;
}

function isIdentifierStartCode(code: number): boolean {
  return (
    (code >= CHAR_UPPER_A && code <= CHAR_UPPER_Z) ||
    (code >= CHAR_LOWER_A && code <= CHAR_LOWER_Z) ||
    code === CHAR_UNDERSCORE
  );
}

function isIdentifierContinueCode(code: number): boolean {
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

function trimTrailingWhitespace(text: string): string {
  let end = text.length;
  while (end > 0 && isWhitespaceCode(text.charCodeAt(end - 1))) {
    end -= 1;
  }
  return end === text.length ? text : text.slice(0, end);
}

function trimLeadingWhitespace(text: string): string {
  let start = 0;
  const length = text.length;
  while (start < length && isWhitespaceCode(text.charCodeAt(start))) {
    start += 1;
  }
  return start === 0 ? text : text.slice(start);
}

function stripSingleTrailingNewline(source: string): string {
  const length = source.length;
  if (length === 0) {
    return source;
  }
  if (source.charCodeAt(length - 1) === CHAR_LF) {
    if (length >= 2 && source.charCodeAt(length - 2) === CHAR_CR) {
      return source.slice(0, length - 2);
    }
    return source.slice(0, length - 1);
  }
  return source;
}

function findClosingDelimiter(
  source: string,
  startIndex: number,
  closeFirstCode: number,
  closeSecondCode: number,
): number {
  const length = source.length;
  let index = startIndex;
  while (index < length - 1) {
    const code = source.charCodeAt(index);
    if (code === CHAR_SINGLE_QUOTE || code === CHAR_DOUBLE_QUOTE) {
      const quoteCode = code;
      index += 1;
      while (index < length) {
        const inner = source.charCodeAt(index);
        if (inner === CHAR_BACKSLASH) {
          index += 2;
          continue;
        }
        if (inner === quoteCode) {
          index += 1;
          break;
        }
        index += 1;
      }
      continue;
    }
    if (code === closeFirstCode && source.charCodeAt(index + 1) === closeSecondCode) {
      return index;
    }
    index += 1;
  }
  return -1;
}

function advanceLineColumn(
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

function findRawEndTag(
  source: string,
  startIndex: number,
):
  | {
      readonly contentEnd: number;
      readonly nextIndex: number;
      readonly trimRight: boolean;
      readonly trimLeft: boolean;
    }
  | undefined {
  const length = source.length;
  let index = startIndex;
  while (index < length - 1) {
    if (source.charCodeAt(index) !== CHAR_LBRACE || source.charCodeAt(index + 1) !== CHAR_PERCENT) {
      index += 1;
      continue;
    }

    let cursor = index + 2;
    let trimLeft = false;
    if (cursor < length && source.charCodeAt(cursor) === CHAR_MINUS) {
      trimLeft = true;
      cursor += 1;
    }
    while (cursor < length && isWhitespaceCode(source.charCodeAt(cursor))) {
      cursor += 1;
    }
    if (!source.startsWith("endraw", cursor)) {
      index += 1;
      continue;
    }

    cursor += 6;
    if (cursor >= length || isIdentifierContinueCode(source.charCodeAt(cursor))) {
      index += 1;
      continue;
    }

    while (cursor < length && isWhitespaceCode(source.charCodeAt(cursor))) {
      cursor += 1;
    }
    let trimRight = false;
    if (cursor < length && source.charCodeAt(cursor) === CHAR_MINUS) {
      trimRight = true;
      cursor += 1;
    }
    if (
      cursor + 1 < length &&
      source.charCodeAt(cursor) === CHAR_PERCENT &&
      source.charCodeAt(cursor + 1) === CHAR_RBRACE
    ) {
      return {
        contentEnd: index,
        nextIndex: cursor + 2,
        trimLeft,
        trimRight,
      };
    }

    index += 1;
  }
  return undefined;
}

function isRawStartContent(content: string): boolean {
  const trimmed = content.trim();
  return trimmed === "raw";
}

function tokenizeExpressionSegment(
  segment: string,
  startLine: number,
  startColumn: number,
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
      if (parts === undefined) {
        parts = [];
      }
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

/**
 * Tokenizes a raw Jinja2 template source string into a flat token stream
 * terminated by an `eof` token.
 */
interface RawBlockResult {
  readonly nextIndex: number;
  readonly trimNextTextLeading: boolean;
}

function consumeRawBlock(
  source: string,
  nextPos: number,
  tagLine: number,
  tagColumn: number,
  hasRightTrim: boolean,
  tokens: Token[],
): RawBlockResult {
  const rawEnd = findRawEndTag(source, nextPos);
  if (rawEnd === undefined) {
    throw new SyntaxError(`Unclosed raw block at line ${tagLine}, column ${tagColumn}`);
  }
  let rawText = source.slice(nextPos, rawEnd.contentEnd);
  if (hasRightTrim) {
    rawText = trimLeadingWhitespace(rawText);
  }
  if (rawEnd.trimLeft) {
    rawText = trimTrailingWhitespace(rawText);
  }
  if (rawText.length > 0) {
    tokens.push({
      type: TOKEN_TYPE.text,
      value: rawText,
      line: tagLine,
      column: tagColumn,
    });
  }
  return {
    nextIndex: rawEnd.nextIndex,
    trimNextTextLeading: rawEnd.trimRight,
  };
}

function consumeCommentTag(
  source: string,
  index: number,
  length: number,
  tagLine: number,
  tagColumn: number,
): RawBlockResult {
  let innerStart = index + 2;
  if (innerStart < length && source.charCodeAt(innerStart) === CHAR_MINUS) {
    innerStart += 1;
  }
  const closeIndex = source.indexOf("#}", innerStart);
  if (closeIndex === -1) {
    throw new SyntaxError(`Unclosed comment at line ${tagLine}, column ${tagColumn}`);
  }
  const trimNextTextLeading =
    closeIndex > innerStart && source.charCodeAt(closeIndex - 1) === CHAR_MINUS;
  return {
    nextIndex: closeIndex + 2,
    trimNextTextLeading,
  };
}

function applyLeftTrimToTokens(tokens: Token[]): void {
  if (tokens.length === 0) {
    return;
  }
  const previous = tokens.at(-1);
  if (previous !== undefined && previous.type === TOKEN_TYPE.text) {
    const trimmed = trimTrailingWhitespace(previous.value);
    if (trimmed.length === 0) {
      tokens.pop();
    } else {
      tokens[tokens.length - 1] = {
        ...previous,
        value: trimmed,
      };
    }
  }
}

interface TagBounds {
  readonly closeIndex: number;
  readonly hasLeftTrim: boolean;
  readonly hasRightTrim: boolean;
  readonly innerEnd: number;
  readonly innerStart: number;
  readonly isVariableTag: boolean;
}

function scanPlainTextEnd(source: string, startIndex: number): number {
  const length = source.length;
  let index = startIndex;
  while (index < length) {
    if (source.charCodeAt(index) === CHAR_LBRACE && index + 1 < length) {
      const next = source.charCodeAt(index + 1);
      if (next === CHAR_LBRACE || next === CHAR_PERCENT || next === CHAR_HASH) {
        break;
      }
    }
    index += 1;
  }
  return index;
}

function readTagBounds(
  source: string,
  index: number,
  openSecond: number,
  tagLine: number,
  tagColumn: number,
): TagBounds {
  const length = source.length;
  const isVariableTag = openSecond === CHAR_LBRACE;
  const closeFirst = isVariableTag ? CHAR_RBRACE : CHAR_PERCENT;
  let innerStart = index + 2;
  let hasLeftTrim = false;
  if (innerStart < length && source.charCodeAt(innerStart) === CHAR_MINUS) {
    hasLeftTrim = true;
    innerStart += 1;
  }
  const closeIndex = findClosingDelimiter(source, innerStart, closeFirst, CHAR_RBRACE);
  if (closeIndex === -1) {
    const label = isVariableTag ? "variable" : "statement";
    throw new SyntaxError(`Unclosed ${label} tag at line ${tagLine}, column ${tagColumn}`);
  }
  let innerEnd = closeIndex;
  let hasRightTrim = false;
  if (innerEnd > innerStart && source.charCodeAt(innerEnd - 1) === CHAR_MINUS) {
    hasRightTrim = true;
    innerEnd -= 1;
  }
  return { closeIndex, hasLeftTrim, hasRightTrim, innerEnd, innerStart, isVariableTag };
}

export function tokenizeTemplate(rawSource: string): readonly Token[] {
  const source = stripSingleTrailingNewline(rawSource);
  const length = source.length;
  const tokens: Token[] = [];
  let index = 0;
  let line = 1;
  let column = 1;
  let trimNextTextLeading = false;

  function pushText(text: string, textLine: number, textColumn: number): void {
    let normalized = text;
    if (trimNextTextLeading) {
      normalized = trimLeadingWhitespace(normalized);
      trimNextTextLeading = false;
    }
    if (normalized.length > 0) {
      tokens.push({
        type: TOKEN_TYPE.text,
        value: normalized,
        line: textLine,
        column: textColumn,
      });
    }
  }

  while (index < length) {
    const textStart = index;
    const textLine = line;
    const textColumn = column;
    index = scanPlainTextEnd(source, index);

    if (index > textStart) {
      pushText(source.slice(textStart, index), textLine, textColumn);
      const updated = advanceLineColumn(source, textStart, index, line, column);
      line = updated[0];
      column = updated[1];
    }

    if (index >= length) {
      break;
    }

    const tagLine = line;
    const tagColumn = column;
    const openSecond = source.charCodeAt(index + 1);

    if (openSecond === CHAR_HASH) {
      if (index + 2 < length && source.charCodeAt(index + 2) === CHAR_MINUS) {
        applyLeftTrimToTokens(tokens);
      }
      const comment = consumeCommentTag(source, index, length, tagLine, tagColumn);
      trimNextTextLeading = comment.trimNextTextLeading;
      const updated = advanceLineColumn(source, index, comment.nextIndex, line, column);
      line = updated[0];
      column = updated[1];
      index = comment.nextIndex;
      continue;
    }

    const bounds = readTagBounds(source, index, openSecond, tagLine, tagColumn);
    if (bounds.hasLeftTrim) {
      applyLeftTrimToTokens(tokens);
    }

    const segment = source.slice(bounds.innerStart, bounds.innerEnd);
    const afterOpen = advanceLineColumn(source, index, bounds.innerStart, line, column);
    const nextPos = bounds.closeIndex + 2;

    if (!bounds.isVariableTag && isRawStartContent(segment)) {
      const rawBlock = consumeRawBlock(
        source,
        nextPos,
        tagLine,
        tagColumn,
        bounds.hasRightTrim,
        tokens,
      );
      trimNextTextLeading = rawBlock.trimNextTextLeading;
      const updated = advanceLineColumn(source, index, rawBlock.nextIndex, line, column);
      line = updated[0];
      column = updated[1];
      index = rawBlock.nextIndex;
      continue;
    }

    tokens.push({
      type: bounds.isVariableTag ? TOKEN_TYPE.varStart : TOKEN_TYPE.blockStart,
      value: bounds.isVariableTag ? "{{" : "{%",
      line: tagLine,
      column: tagColumn,
    });
    tokenizeExpressionSegment(segment, afterOpen[0], afterOpen[1], tokens);
    const afterClose = advanceLineColumn(source, index, nextPos, line, column);
    tokens.push({
      type: bounds.isVariableTag ? TOKEN_TYPE.varEnd : TOKEN_TYPE.blockEnd,
      value: bounds.isVariableTag ? "}}" : "%}",
      line: afterClose[0],
      column: afterClose[1],
    });

    trimNextTextLeading = bounds.hasRightTrim;
    line = afterClose[0];
    column = afterClose[1];
    index = nextPos;
  }

  tokens.push({ type: TOKEN_TYPE.eof, value: "", line, column });

  return tokens;
}
