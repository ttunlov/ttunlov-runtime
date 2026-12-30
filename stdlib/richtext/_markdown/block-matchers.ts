/**
 * `ttunlov:richtext/_markdown/block-matchers`: Line, indentation, and
 * single-line block detection helpers for `stdlib/richtext/markdown.ts`.
 * Not part of the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type { FenceHeader, HeadingBlock, ListMarker } from "ttunlov:richtext/_markdown/types";
import { scanFootnoteLabelEnd, unescapeString } from "ttunlov:richtext/_markdown/text";
import {
  CODE_ASTERISK,
  CODE_BACKTICK,
  CODE_BLOCK_INDENT,
  CODE_COLON,
  CODE_DOT,
  CODE_EQUALS,
  CODE_GT,
  CODE_HASH,
  CODE_LT,
  CODE_MINUS,
  CODE_NINE,
  CODE_PLUS,
  CODE_RPAREN,
  CODE_SPACE,
  CODE_TAB,
  CODE_TILDE,
  CODE_UNDERSCORE,
  CODE_ZERO,
  HTML_BLOCK_TYPE_6_TAGS,
  MAX_BLOCK_INDENT,
  MAX_HEADING_LEVEL,
  MAX_LIST_NUMBER_DIGITS,
  MIN_FENCE_LENGTH,
  RE_HTML_BLOCK_6_TAG,
  RE_HTML_BLOCK_7_OPEN,
} from "ttunlov:richtext/_markdown/types";

const HTML_BLOCK_PATTERNS: readonly (readonly [RegExp, RegExp])[] = [
  [/^<(?:pre|script|style|textarea)(?:[\s>]|$)/iu, /<\/(?:pre|script|style|textarea)>/iu],
  [/^<!--/u, /-->/u],
  [/^<\?/u, /\?>/u],
  [/^<![A-Za-z]/u, />/u],
  [/^<!\[CDATA\[/u, /\]\]>/u],
];

// ---------------------------------------------------------------------------
// Line and indentation utilities
// ---------------------------------------------------------------------------

/** Returns `true` when `line` contains only spaces and tabs. */
export function isBlankLine(line: string): boolean {
  for (let index = 0; index < line.length; index++) {
    const code = line.charCodeAt(index);
    if (code !== CODE_SPACE && code !== CODE_TAB) {
      return false;
    }
  }
  return true;
}

/** Measures space/tab indentation from `startOffset` using 4-column tab stops relative to `startColumn`. */
export function measureIndent(
  line: string,
  startOffset = 0,
  startColumn = 0,
): { readonly columns: number; readonly offset: number } {
  let columns = 0;
  let offset = startOffset;
  while (offset < line.length) {
    const code = line.charCodeAt(offset);
    if (code === CODE_SPACE) {
      columns += 1;
      offset += 1;
    } else if (code === CODE_TAB) {
      const currentColumn = startColumn + columns;
      columns += CODE_BLOCK_INDENT - (currentColumn % CODE_BLOCK_INDENT);
      offset += 1;
    } else {
      break;
    }
  }
  return { columns, offset };
}

/** Strips up to `targetColumns` of leading space/tab indentation from `line`. */
export function stripIndentColumns(line: string, targetColumns: number): string {
  let columns = 0;
  let offset = 0;
  while (offset < line.length && columns < targetColumns) {
    const code = line.charCodeAt(offset);
    if (code === CODE_SPACE) {
      columns += 1;
      offset += 1;
    } else if (code === CODE_TAB) {
      const nextColumns = columns + (CODE_BLOCK_INDENT - (columns % CODE_BLOCK_INDENT));
      offset += 1;
      if (nextColumns > targetColumns) {
        return " ".repeat(nextColumns - targetColumns) + line.slice(offset);
      }
      columns = nextColumns;
    } else {
      break;
    }
  }
  return line.slice(offset);
}

// ---------------------------------------------------------------------------
// Block-level detection helpers
// ---------------------------------------------------------------------------

/** Matches an opening fenced code block header, or returns `undefined`. */
export function matchFenceOpen(line: string): FenceHeader | undefined {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return undefined;
  }
  const fenceChar = line.charCodeAt(indent.offset);
  if (fenceChar !== CODE_BACKTICK && fenceChar !== CODE_TILDE) {
    return undefined;
  }
  let cursor = indent.offset;
  while (cursor < line.length && line.charCodeAt(cursor) === fenceChar) {
    cursor += 1;
  }
  const length = cursor - indent.offset;
  if (length < MIN_FENCE_LENGTH) {
    return undefined;
  }
  const info = line.slice(cursor).trim();
  if (fenceChar === CODE_BACKTICK && info.includes("`")) {
    return undefined;
  }
  return {
    charCode: fenceChar,
    indent: indent.columns,
    info: unescapeString(info),
    length,
  };
}

/** Returns `true` when `line` closes a fenced code block matching `fenceChar` and `minLength`. */
export function isFenceClose(line: string, fenceChar: number, minLength: number): boolean {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return false;
  }
  let cursor = indent.offset;
  while (cursor < line.length && line.charCodeAt(cursor) === fenceChar) {
    cursor += 1;
  }
  if (cursor - indent.offset < minLength) {
    return false;
  }
  return isBlankLine(line.slice(cursor));
}

/** Matches an ATX heading line, or returns `undefined`. */
export function matchATXHeading(line: string): HeadingBlock | undefined {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return undefined;
  }
  if (line.charCodeAt(indent.offset) !== CODE_HASH) {
    return undefined;
  }
  let cursor = indent.offset;
  while (cursor < line.length && line.charCodeAt(cursor) === CODE_HASH) {
    cursor += 1;
  }
  const level = cursor - indent.offset;
  if (level > MAX_HEADING_LEVEL) {
    return undefined;
  }
  if (cursor < line.length) {
    const afterHash = line.charCodeAt(cursor);
    if (afterHash !== CODE_SPACE && afterHash !== CODE_TAB) {
      return undefined;
    }
  }
  const content = stripATXClosingHashes(line.slice(cursor).trim());
  return { content, level, type: "heading" };
}

function stripATXClosingHashes(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === CODE_HASH) {
    end -= 1;
  }
  if (end === text.length) {
    return text;
  }
  if (end === 0) {
    return "";
  }
  const beforeHashes = text.charCodeAt(end - 1);
  if (beforeHashes === CODE_SPACE || beforeHashes === CODE_TAB) {
    return text.slice(0, end).trimEnd();
  }
  return text;
}

/** Returns `true` when `line` is a CommonMark thematic break. */
export function isThematicBreak(line: string): boolean {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return false;
  }
  const marker = line.charCodeAt(indent.offset);
  if (marker !== CODE_MINUS && marker !== CODE_UNDERSCORE && marker !== CODE_ASTERISK) {
    return false;
  }
  let count = 0;
  for (let index = indent.offset; index < line.length; index++) {
    const code = line.charCodeAt(index);
    if (code === marker) {
      count += 1;
    } else if (code !== CODE_SPACE && code !== CODE_TAB) {
      return false;
    }
  }
  return count >= MIN_FENCE_LENGTH;
}

/** Matches a setext heading underline (`=` or `-`), returning heading level 1 or 2. */
export function matchSetextUnderline(line: string): number | undefined {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return undefined;
  }
  const marker = line.charCodeAt(indent.offset);
  if (marker !== CODE_EQUALS && marker !== CODE_MINUS) {
    return undefined;
  }
  let cursor = indent.offset;
  while (cursor < line.length && line.charCodeAt(cursor) === marker) {
    cursor += 1;
  }
  if (!isBlankLine(line.slice(cursor))) {
    return undefined;
  }
  return marker === CODE_EQUALS ? 1 : 2;
}

/** Returns the CommonMark HTML block type (1–7) for `line`, or `0` if not an HTML block. */
export function matchHTMLBlockType(line: string, isInterruptingParagraph: boolean): number {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return 0;
  }
  if (line.charCodeAt(indent.offset) !== CODE_LT) {
    return 0;
  }
  const rest = line.slice(indent.offset);
  for (let patternIndex = 0; patternIndex < HTML_BLOCK_PATTERNS.length; patternIndex += 1) {
    const entry = HTML_BLOCK_PATTERNS[patternIndex];
    if (entry !== undefined && entry[0].test(rest)) {
      return patternIndex + 1;
    }
  }
  const type6Match = RE_HTML_BLOCK_6_TAG.exec(rest);
  const type6Tag = type6Match?.[1];
  if (type6Tag !== undefined && HTML_BLOCK_TYPE_6_TAGS.has(type6Tag.toLowerCase())) {
    return 6;
  }
  if (!isInterruptingParagraph && RE_HTML_BLOCK_7_OPEN.test(rest)) {
    return 7;
  }
  return 0;
}

/** Returns `true` when `line` terminates an HTML block of type 1–5. */
export function isHTMLBlockEndLine(line: string, blockType: number): boolean {
  return HTML_BLOCK_PATTERNS[blockType - 1]?.[1].test(line) ?? false;
}

/** Returns `true` when `line` starts with a block-quote `>` marker. */
export function isBlockQuoteLine(line: string): boolean {
  const indent = measureIndent(line);
  return (
    indent.columns <= MAX_BLOCK_INDENT &&
    indent.offset < line.length &&
    line.charCodeAt(indent.offset) === CODE_GT
  );
}

/** Strips the leading block-quote `>` marker and optional single space/tab column. */
export function stripBlockQuotePrefix(line: string): string {
  const indent = measureIndent(line);
  const afterMarker = indent.offset + 1;
  if (afterMarker >= line.length) {
    return "";
  }
  const nextCode = line.charCodeAt(afterMarker);
  if (nextCode === CODE_SPACE) {
    return line.slice(afterMarker + 1);
  }
  if (nextCode === CODE_TAB) {
    const columnAfterMarker = indent.columns + 1;
    const tabWidth = CODE_BLOCK_INDENT - (columnAfterMarker % CODE_BLOCK_INDENT);
    return " ".repeat(tabWidth - 1) + line.slice(afterMarker + 1);
  }
  return line.slice(afterMarker);
}

/** Matches an unordered or ordered list marker at the start of `line`. */
export function matchListMarker(line: string, allowAnyStart: boolean): ListMarker | undefined {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return undefined;
  }
  const firstCode = line.charCodeAt(indent.offset);
  if (firstCode === CODE_MINUS || firstCode === CODE_PLUS || firstCode === CODE_ASTERISK) {
    return finishListMarker(
      line,
      indent.offset,
      indent.columns,
      indent.offset + 1,
      firstCode,
      false,
      1,
    );
  }
  if (firstCode < CODE_ZERO || firstCode > CODE_NINE) {
    return undefined;
  }
  let cursor = indent.offset;
  while (cursor < line.length) {
    const code = line.charCodeAt(cursor);
    if (code < CODE_ZERO || code > CODE_NINE) {
      break;
    }
    cursor += 1;
  }
  const digitCount = cursor - indent.offset;
  if (digitCount > MAX_LIST_NUMBER_DIGITS || cursor >= line.length) {
    return undefined;
  }
  const delimiter = line.charCodeAt(cursor);
  if (delimiter !== CODE_DOT && delimiter !== CODE_RPAREN) {
    return undefined;
  }
  const start = Number(line.slice(indent.offset, cursor));
  if (!allowAnyStart && start !== 1) {
    return undefined;
  }
  return finishListMarker(line, indent.offset, indent.columns, cursor + 1, delimiter, true, start);
}

function finishListMarker(
  line: string,
  markerOffset: number,
  markerIndent: number,
  afterDelimiter: number,
  delimiter: number,
  isOrdered: boolean,
  start: number,
): ListMarker | undefined {
  const markerWidth = afterDelimiter - markerOffset;
  const markerEndColumn = markerIndent + markerWidth;
  if (afterDelimiter >= line.length) {
    return {
      contentColumn: markerEndColumn + 1,
      contentOffset: afterDelimiter,
      delimiter,
      isEmptyLine: true,
      isOrdered,
      markerIndent,
      start,
    };
  }
  const nextCode = line.charCodeAt(afterDelimiter);
  if (nextCode !== CODE_SPACE && nextCode !== CODE_TAB) {
    return undefined;
  }
  const rest = line.slice(afterDelimiter);
  if (isBlankLine(rest)) {
    return {
      contentColumn: markerEndColumn + 1,
      contentOffset: line.length,
      delimiter,
      isEmptyLine: true,
      isOrdered,
      markerIndent,
      start,
    };
  }
  const spaces = measureIndent(line, afterDelimiter, markerEndColumn);
  const contentColumn =
    spaces.columns > CODE_BLOCK_INDENT ? markerEndColumn + 1 : markerEndColumn + spaces.columns;
  return {
    contentColumn,
    contentOffset: spaces.columns > CODE_BLOCK_INDENT ? afterDelimiter + 1 : spaces.offset,
    delimiter,
    isEmptyLine: false,
    isOrdered,
    markerIndent,
    start,
  };
}

/** Matches a GFM footnote definition header (`[^label]: ...`), or returns `undefined`. */
export function matchFootnoteDefinitionHeader(
  line: string,
): { readonly firstLineContent: string; readonly label: string } | undefined {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT) {
    return undefined;
  }
  const labelEnd = scanFootnoteLabelEnd(line, indent.offset);
  if (
    labelEnd === undefined ||
    labelEnd + 1 >= line.length ||
    line.charCodeAt(labelEnd + 1) !== CODE_COLON
  ) {
    return undefined;
  }
  const label = line.slice(indent.offset + 2, labelEnd);
  const afterColon = line.slice(labelEnd + 2);
  const firstLineContent =
    afterColon.length > 0 && afterColon.charCodeAt(0) === CODE_SPACE
      ? afterColon.slice(1)
      : afterColon;
  return { firstLineContent, label };
}

/** Returns `true` when `line` interrupts an open paragraph. */
export function canInterruptParagraph(line: string): boolean {
  if (isBlankLine(line)) {
    return true;
  }
  if (
    matchFenceOpen(line) !== undefined ||
    matchATXHeading(line) !== undefined ||
    isThematicBreak(line) ||
    isBlockQuoteLine(line) ||
    matchHTMLBlockType(line, true) > 0 ||
    matchFootnoteDefinitionHeader(line) !== undefined
  ) {
    return true;
  }
  const listMarker = matchListMarker(line, false);
  return listMarker !== undefined && !listMarker.isEmptyLine;
}
