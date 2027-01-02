/**
 * `ttunlov:text/_jinja2/lexer`: Single-pass Jinja2 template tokenizer using
 * `charCodeAt` scanning and span slicing. Not part of the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type { Token } from "ttunlov:text/_jinja2/types";
import { TOKEN_TYPE } from "ttunlov:text/_jinja2/types";
import {
  advanceLineColumn,
  isIdentifierContinueCode,
  isWhitespaceCode,
  tokenizeExpressionSegment,
} from "ttunlov:text/_jinja2/expression-lexer";

const CHAR_LF = 10;
const CHAR_CR = 13;
const CHAR_DOUBLE_QUOTE = 34;
const CHAR_HASH = 35;
const CHAR_PERCENT = 37;
const CHAR_SINGLE_QUOTE = 39;
const CHAR_MINUS = 45;
const CHAR_BACKSLASH = 92;
const CHAR_LBRACE = 123;
const CHAR_RBRACE = 125;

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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends raw text token to shared lexer array in place
  tokens: Token[],
): RawBlockResult {
  const rawEnd = findRawEndTag(source, nextPos);
  if (rawEnd === undefined) {
    throw new SyntaxError(`Unclosed raw block at line ${tagLine}, column ${tagColumn}`);
  }
  let rawText = source.slice(nextPos, rawEnd.contentEnd);
  if (hasRightTrim) {
    rawText = rawText.trimStart();
  }
  if (rawEnd.trimLeft) {
    rawText = rawText.trimEnd();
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- trims whitespace on previous token in place
function applyLeftTrimToTokens(tokens: Token[]): void {
  if (tokens.length === 0) {
    return;
  }
  const previous = tokens.at(-1);
  if (previous !== undefined && previous.type === TOKEN_TYPE.text) {
    const trimmed = previous.value.trimEnd();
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
      normalized = normalized.trimStart();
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
