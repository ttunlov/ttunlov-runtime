/**
 * `ttunlov:richtext/_markdown/blocks`: Block-level Markdown parser, link
 * reference definition collector, and table parser for
 * `stdlib/richtext/markdown.ts`. Not part of the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type {
  BlockNode,
  BlockParseContext,
  FenceHeader,
  HeadingBlock,
  LinkReference,
  ListItemBlock,
  ListMarker,
  ParsedDocument,
  TableAlignment,
} from "ttunlov:richtext/_markdown/types";
import {
  CODE_ASTERISK,
  CODE_BACKSLASH,
  CODE_BACKTICK,
  CODE_BLOCK_INDENT,
  CODE_CARET,
  CODE_COLON,
  CODE_DOT,
  CODE_EQUALS,
  CODE_GT,
  CODE_HASH,
  CODE_LBRACKET,
  CODE_LF,
  CODE_LT,
  CODE_MINUS,
  CODE_NINE,
  CODE_PIPE,
  CODE_PLUS,
  CODE_RBRACKET,
  CODE_RPAREN,
  CODE_SPACE,
  CODE_TAB,
  CODE_TILDE,
  CODE_UNDERSCORE,
  CODE_ZERO,
  GFM_ALERT_CLASSES,
  HTML_BLOCK_TYPE_6_TAGS,
  MAX_BLOCK_INDENT,
  MAX_HEADING_LEVEL,
  MAX_LIST_NUMBER_DIGITS,
  MIN_FENCE_LENGTH,
  RE_GFM_ALERT,
  RE_HTML_BLOCK_1_CLOSE,
  RE_HTML_BLOCK_1_OPEN,
  RE_HTML_BLOCK_2_CLOSE,
  RE_HTML_BLOCK_2_OPEN,
  RE_HTML_BLOCK_3_CLOSE,
  RE_HTML_BLOCK_3_OPEN,
  RE_HTML_BLOCK_4_CLOSE,
  RE_HTML_BLOCK_4_OPEN,
  RE_HTML_BLOCK_5_CLOSE,
  RE_HTML_BLOCK_5_OPEN,
  RE_HTML_BLOCK_6_TAG,
  RE_HTML_BLOCK_7_OPEN,
  normalizeReferenceLabel,
  readLinkDestination,
  readLinkTitle,
  unescapeString,
} from "ttunlov:richtext/_markdown/types";

// ---------------------------------------------------------------------------
// Line and indentation utilities
// ---------------------------------------------------------------------------

function splitLines(source: string): readonly string[] {
  const lines = source.split("\n");
  if (lines.length > 0 && lines.at(-1) === "") {
    lines.pop();
  }
  return lines;
}

function isBlankLine(line: string): boolean {
  for (let index = 0; index < line.length; index++) {
    const code = line.charCodeAt(index);
    if (code !== CODE_SPACE && code !== CODE_TAB) {
      return false;
    }
  }
  return true;
}

function measureIndent(line: string): { readonly columns: number; readonly offset: number } {
  let columns = 0;
  let offset = 0;
  while (offset < line.length) {
    const code = line.charCodeAt(offset);
    if (code === CODE_SPACE) {
      columns += 1;
      offset += 1;
    } else if (code === CODE_TAB) {
      columns += CODE_BLOCK_INDENT - (columns % CODE_BLOCK_INDENT);
      offset += 1;
    } else {
      break;
    }
  }
  return { columns, offset };
}

function stripIndentColumns(line: string, targetColumns: number): string {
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

function matchFenceOpen(line: string): FenceHeader | undefined {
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

function isFenceClose(line: string, fenceChar: number, minLength: number): boolean {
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

function matchATXHeading(line: string): HeadingBlock | undefined {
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

function isThematicBreak(line: string): boolean {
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

function matchSetextUnderline(line: string): number | undefined {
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

function matchHTMLBlockType(line: string, isInterruptingParagraph: boolean): number {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return 0;
  }
  if (line.charCodeAt(indent.offset) !== CODE_LT) {
    return 0;
  }
  const rest = line.slice(indent.offset);
  if (RE_HTML_BLOCK_1_OPEN.test(rest)) {
    return 1;
  }
  if (RE_HTML_BLOCK_2_OPEN.test(rest)) {
    return 2;
  }
  if (RE_HTML_BLOCK_3_OPEN.test(rest)) {
    return 3;
  }
  if (RE_HTML_BLOCK_4_OPEN.test(rest)) {
    return 4;
  }
  if (RE_HTML_BLOCK_5_OPEN.test(rest)) {
    return 5;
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

function isHTMLBlockEndLine(line: string, blockType: number): boolean {
  if (blockType === 1) {
    return RE_HTML_BLOCK_1_CLOSE.test(line);
  }
  if (blockType === 2) {
    return RE_HTML_BLOCK_2_CLOSE.test(line);
  }
  if (blockType === 3) {
    return RE_HTML_BLOCK_3_CLOSE.test(line);
  }
  if (blockType === 4) {
    return RE_HTML_BLOCK_4_CLOSE.test(line);
  }
  if (blockType === 5) {
    return RE_HTML_BLOCK_5_CLOSE.test(line);
  }
  return false;
}

function isBlockQuoteLine(line: string): boolean {
  const indent = measureIndent(line);
  return (
    indent.columns <= MAX_BLOCK_INDENT &&
    indent.offset < line.length &&
    line.charCodeAt(indent.offset) === CODE_GT
  );
}

function stripBlockQuotePrefix(line: string): string {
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

function matchListMarker(line: string, allowAnyStart: boolean): ListMarker | undefined {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset >= line.length) {
    return undefined;
  }
  const firstCode = line.charCodeAt(indent.offset);
  if (firstCode === CODE_MINUS || firstCode === CODE_PLUS || firstCode === CODE_ASTERISK) {
    return finishListMarker(line, indent.columns, indent.offset + 1, firstCode, false, 1);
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
  return finishListMarker(line, indent.columns, cursor + 1, delimiter, true, start);
}

function finishListMarker(
  line: string,
  markerIndent: number,
  afterDelimiter: number,
  delimiter: number,
  isOrdered: boolean,
  start: number,
): ListMarker | undefined {
  const markerWidth = afterDelimiter - measureIndent(line).offset;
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
  const spaces = measureSpacesAfterMarker(line, afterDelimiter, markerEndColumn);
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

function measureSpacesAfterMarker(
  line: string,
  startOffset: number,
  startColumn: number,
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

function matchFootnoteDefinitionHeader(
  line: string,
): { readonly firstLineContent: string; readonly label: string } | undefined {
  const indent = measureIndent(line);
  if (indent.columns > MAX_BLOCK_INDENT || indent.offset + 4 >= line.length) {
    return undefined;
  }
  if (
    line.charCodeAt(indent.offset) !== CODE_LBRACKET ||
    line.charCodeAt(indent.offset + 1) !== CODE_CARET
  ) {
    return undefined;
  }
  let cursor = indent.offset + 2;
  while (cursor < line.length) {
    const code = line.charCodeAt(cursor);
    if (code === CODE_RBRACKET) {
      break;
    }
    if (code === CODE_SPACE || code === CODE_TAB || code === CODE_LBRACKET) {
      return undefined;
    }
    cursor += 1;
  }
  if (
    cursor === indent.offset + 2 ||
    cursor + 1 >= line.length ||
    line.charCodeAt(cursor) !== CODE_RBRACKET ||
    line.charCodeAt(cursor + 1) !== CODE_COLON
  ) {
    return undefined;
  }
  const label = line.slice(indent.offset + 2, cursor);
  const afterColon = line.slice(cursor + 2);
  const firstLineContent =
    afterColon.length > 0 && afterColon.charCodeAt(0) === CODE_SPACE
      ? afterColon.slice(1)
      : afterColon;
  return { firstLineContent, label };
}

function canInterruptParagraph(line: string): boolean {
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

// ---------------------------------------------------------------------------
// Block-level parsers
// ---------------------------------------------------------------------------

/** Parses a normalized Markdown string into block nodes and link references. */
export function parseDocument(source: string): ParsedDocument {
  const lines = splitLines(source);
  const context: BlockParseContext = { references: new Map<string, LinkReference>() };
  const blocks = parseBlocks(lines, 0, lines.length, context);
  return { blocks, references: context.references };
}

function parseBlocks(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  context: BlockParseContext,
): BlockNode[] {
  const blocks: BlockNode[] = [];
  let lineIndex = startLine;
  while (lineIndex < endLine) {
    const line = lines[lineIndex];
    if (line === undefined) {
      break;
    }
    if (isBlankLine(line)) {
      lineIndex += 1;
      continue;
    }
    const next = parseSingleBlock(lines, lineIndex, endLine, context, blocks);
    lineIndex = next;
  }
  return blocks;
}

function parseSingleBlock(
  lines: readonly string[],
  lineIndex: number,
  endLine: number,
  context: BlockParseContext,
  blocks: BlockNode[],
): number {
  const line = lines[lineIndex];
  if (line === undefined) {
    return lineIndex + 1;
  }
  const fence = matchFenceOpen(line);
  if (fence !== undefined) {
    return parseFencedCodeBlock(lines, lineIndex, endLine, fence, blocks);
  }
  const heading = matchATXHeading(line);
  if (heading !== undefined) {
    blocks.push(heading);
    return lineIndex + 1;
  }
  if (isThematicBreak(line)) {
    blocks.push({ type: "thematicBreak" });
    return lineIndex + 1;
  }
  const htmlType = matchHTMLBlockType(line, false);
  if (htmlType > 0) {
    return parseHTMLBlock(lines, lineIndex, endLine, htmlType, blocks);
  }
  if (isBlockQuoteLine(line)) {
    return parseBlockQuote(lines, lineIndex, endLine, context, blocks);
  }
  const listMarker = matchListMarker(line, true);
  if (listMarker !== undefined) {
    return parseList(lines, lineIndex, endLine, listMarker, context, blocks);
  }
  const footnote = matchFootnoteDefinitionHeader(line);
  if (footnote !== undefined) {
    return parseFootnoteDefinition(lines, lineIndex, endLine, footnote, context, blocks);
  }
  if (measureIndent(line).columns >= CODE_BLOCK_INDENT) {
    return parseIndentedCodeBlock(lines, lineIndex, endLine, blocks);
  }
  return parseParagraphOrTableOrSetext(lines, lineIndex, endLine, context, blocks);
}

function parseFencedCodeBlock(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  fence: FenceHeader,
  blocks: BlockNode[],
): number {
  const codeLines: string[] = [];
  let lineIndex = startLine + 1;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined) {
      break;
    }
    if (isFenceClose(current, fence.charCode, fence.length)) {
      lineIndex += 1;
      break;
    }
    codeLines.push(fence.indent > 0 ? stripIndentColumns(current, fence.indent) : current);
    lineIndex += 1;
  }
  const content = codeLines.length > 0 ? `${codeLines.join("\n")}\n` : "";
  blocks.push({ content, info: fence.info, isFenced: true, type: "codeBlock" });
  return lineIndex;
}

function parseIndentedCodeBlock(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  blocks: BlockNode[],
): number {
  const codeLines: string[] = [];
  let lineIndex = startLine;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined) {
      break;
    }
    if (isBlankLine(current)) {
      codeLines.push(stripIndentColumns(current, CODE_BLOCK_INDENT));
      lineIndex += 1;
    } else if (measureIndent(current).columns >= CODE_BLOCK_INDENT) {
      codeLines.push(stripIndentColumns(current, CODE_BLOCK_INDENT));
      lineIndex += 1;
    } else {
      break;
    }
  }
  while (codeLines.length > 0) {
    const lastLine = codeLines.at(-1);
    if (lastLine === undefined || !isBlankLine(lastLine)) {
      break;
    }
    codeLines.pop();
  }
  const content = codeLines.length > 0 ? `${codeLines.join("\n")}\n` : "";
  blocks.push({ content, info: "", isFenced: false, type: "codeBlock" });
  return lineIndex;
}

function parseHTMLBlock(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  htmlType: number,
  blocks: BlockNode[],
): number {
  const htmlLines: string[] = [];
  let lineIndex = startLine;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined) {
      break;
    }
    if (htmlType >= 6 && isBlankLine(current)) {
      break;
    }
    htmlLines.push(current);
    lineIndex += 1;
    if (htmlType <= 5 && isHTMLBlockEndLine(current, htmlType)) {
      break;
    }
  }
  blocks.push({ content: `${htmlLines.join("\n")}\n`, type: "htmlBlock" });
  return lineIndex;
}

function parseBlockQuote(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  context: BlockParseContext,
  blocks: BlockNode[],
): number {
  const innerLines: string[] = [];
  let lineIndex = startLine;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined) {
      break;
    }
    if (isBlockQuoteLine(current)) {
      innerLines.push(stripBlockQuotePrefix(current));
      lineIndex += 1;
      continue;
    }
    const lastInnerLine = innerLines.at(-1);
    if (
      lastInnerLine !== undefined &&
      !isBlankLine(lastInnerLine) &&
      !canInterruptParagraph(current)
    ) {
      innerLines.push(current);
      lineIndex += 1;
      continue;
    }
    break;
  }
  let alertClass: string | undefined;
  let innerStart = 0;
  const firstInnerLine = innerLines[0];
  if (firstInnerLine !== undefined) {
    const alertMatch = RE_GFM_ALERT.exec(firstInnerLine.trim());
    const alertKind = alertMatch?.[1];
    if (alertKind !== undefined) {
      alertClass = GFM_ALERT_CLASSES[alertKind.toUpperCase()];
      innerStart = 1;
    }
  }
  const children = parseBlocks(innerLines, innerStart, innerLines.length, context);
  blocks.push({ alertClass, children, type: "blockQuote" });
  return lineIndex;
}

function parseList(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  firstMarker: ListMarker,
  context: BlockParseContext,
  blocks: BlockNode[],
): number {
  const items: ListItemBlock[] = [];
  let lineIndex = startLine;
  let isTight = true;
  let marker: ListMarker | undefined = firstMarker;
  while (marker !== undefined) {
    const itemResult = parseListItem(lines, lineIndex, endLine, marker, context);
    items.push(itemResult.item);
    if (itemResult.hasInternalBlankLine) {
      isTight = false;
    }
    lineIndex = itemResult.nextLine;
    let sawBlankBetween = false;
    while (lineIndex < endLine && isBlankLine(lines[lineIndex] ?? "")) {
      sawBlankBetween = true;
      lineIndex += 1;
    }
    const nextLineText = lines[lineIndex];
    if (lineIndex >= endLine || nextLineText === undefined || isThematicBreak(nextLineText)) {
      break;
    }
    const nextMarker = matchListMarker(nextLineText, true);
    if (
      nextMarker === undefined ||
      nextMarker.isOrdered !== firstMarker.isOrdered ||
      nextMarker.delimiter !== firstMarker.delimiter
    ) {
      break;
    }
    if (sawBlankBetween) {
      isTight = false;
    }
    marker = nextMarker;
  }
  blocks.push({
    isOrdered: firstMarker.isOrdered,
    isTight,
    items,
    start: firstMarker.start,
    type: "list",
  });
  return lineIndex;
}

function collectListItemLines(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  marker: ListMarker,
): {
  readonly hasInternalBlankLine: boolean;
  readonly itemLines: readonly string[];
  readonly nextLine: number;
} {
  const firstLine = lines[startLine] ?? "";
  const itemLines: string[] = [
    marker.isEmptyLine ? "" : stripIndentColumns(firstLine.slice(marker.contentOffset), 0),
  ];
  let lineIndex = startLine + 1;
  let hasInternalBlankLine = false;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined) {
      break;
    }
    if (isBlankLine(current)) {
      const lookahead = findNextNonBlankLine(lines, lineIndex + 1, endLine);
      const lookaheadLine = lookahead === undefined ? undefined : lines[lookahead];
      if (
        lookaheadLine === undefined ||
        measureIndent(lookaheadLine).columns < marker.contentColumn
      ) {
        break;
      }
      hasInternalBlankLine = true;
      itemLines.push("");
      lineIndex += 1;
    } else if (measureIndent(current).columns >= marker.contentColumn) {
      itemLines.push(stripIndentColumns(current, marker.contentColumn));
      lineIndex += 1;
    } else if (
      !isBlankLine(itemLines.at(-1) ?? "") &&
      !canInterruptParagraph(current) &&
      matchListMarker(current, true) === undefined
    ) {
      itemLines.push(current);
      lineIndex += 1;
    } else {
      break;
    }
  }
  return { hasInternalBlankLine, itemLines, nextLine: lineIndex };
}

function parseListItem(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  marker: ListMarker,
  context: BlockParseContext,
): {
  readonly hasInternalBlankLine: boolean;
  readonly item: ListItemBlock;
  readonly nextLine: number;
} {
  const collected = collectListItemLines(lines, startLine, endLine, marker);
  const children = parseBlocks(collected.itemLines, 0, collected.itemLines.length, context);
  const taskResult = extractTaskListMarker(children);
  return {
    hasInternalBlankLine: collected.hasInternalBlankLine,
    item: { children: taskResult.children, taskChecked: taskResult.taskChecked, type: "listItem" },
    nextLine: collected.nextLine,
  };
}

function extractTaskListMarker(children: BlockNode[]): {
  readonly children: BlockNode[];
  readonly taskChecked: boolean | undefined;
} {
  const firstChild = children[0];
  if (firstChild === undefined || firstChild.type !== "paragraph") {
    return { children, taskChecked: undefined };
  }
  const text = firstChild.content;
  if (
    text.length < 3 ||
    text.charCodeAt(0) !== CODE_LBRACKET ||
    text.charCodeAt(2) !== CODE_RBRACKET
  ) {
    return { children, taskChecked: undefined };
  }
  const middle = text[1] ?? "";
  if (middle !== " " && middle !== "x" && middle !== "X") {
    return { children, taskChecked: undefined };
  }
  if (text.length > 3) {
    const after = text.charCodeAt(3);
    if (after !== CODE_SPACE && after !== CODE_TAB && after !== CODE_LF) {
      return { children, taskChecked: undefined };
    }
  }
  const stripped = text.length > 3 ? text.slice(4) : "";
  const updated = children.slice();
  updated[0] = { content: stripped, type: "paragraph" };
  return { children: updated, taskChecked: middle !== " " };
}

function findNextNonBlankLine(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): number | undefined {
  for (let index = startLine; index < endLine; index++) {
    const line = lines[index];
    if (line !== undefined && !isBlankLine(line)) {
      return index;
    }
  }
  return undefined;
}

function parseFootnoteDefinition(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  header: { readonly firstLineContent: string; readonly label: string },
  context: BlockParseContext,
  blocks: BlockNode[],
): number {
  const innerLines: string[] = [];
  if (header.firstLineContent.length > 0) {
    innerLines.push(header.firstLineContent);
  }
  let lineIndex = startLine + 1;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined) {
      break;
    }
    if (isBlankLine(current)) {
      const lookahead = findNextNonBlankLine(lines, lineIndex + 1, endLine);
      const lookaheadLine = lookahead === undefined ? undefined : lines[lookahead];
      if (lookaheadLine === undefined || measureIndent(lookaheadLine).columns < CODE_BLOCK_INDENT) {
        break;
      }
      innerLines.push("");
      lineIndex += 1;
      continue;
    }
    if (measureIndent(current).columns >= CODE_BLOCK_INDENT) {
      innerLines.push(stripIndentColumns(current, CODE_BLOCK_INDENT));
      lineIndex += 1;
      continue;
    }
    break;
  }
  const children = parseBlocks(innerLines, 0, innerLines.length, context);
  blocks.push({ children, label: header.label, type: "footnoteDefinition" });
  return lineIndex;
}

function parseParagraphOrTableOrSetext(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  context: BlockParseContext,
  blocks: BlockNode[],
): number {
  const refConsumed = tryParseLinkReferenceDefinitions(lines, startLine, endLine, context);
  if (refConsumed > startLine) {
    return refConsumed;
  }
  if (startLine + 1 < endLine) {
    const tableEnd = tryParseGFMTable(lines, startLine, endLine, blocks);
    if (tableEnd !== undefined) {
      return tableEnd;
    }
  }
  const paragraphLines: string[] = [(lines[startLine] ?? "").trimStart()];
  let lineIndex = startLine + 1;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined || isBlankLine(current)) {
      break;
    }
    const setextLevel = matchSetextUnderline(current);
    if (setextLevel !== undefined) {
      const content = paragraphLines.join("\n").trim();
      blocks.push({ content, level: setextLevel, type: "heading" });
      return lineIndex + 1;
    }
    if (canInterruptParagraph(current)) {
      break;
    }
    paragraphLines.push(current.trimStart());
    lineIndex += 1;
  }
  blocks.push({ content: paragraphLines.join("\n").trimEnd(), type: "paragraph" });
  return lineIndex;
}

// ---------------------------------------------------------------------------
// Link reference definitions
// ---------------------------------------------------------------------------

function tryParseLinkReferenceDefinitions(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  context: BlockParseContext,
): number {
  let lineIndex = startLine;
  while (lineIndex < endLine) {
    const next = tryParseOneLinkReference(lines, lineIndex, endLine, context);
    if (next === undefined) {
      break;
    }
    lineIndex = next;
  }
  return lineIndex;
}

function tryParseOneLinkReference(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  context: BlockParseContext,
): number | undefined {
  const firstLine = lines[startLine];
  if (firstLine === undefined) {
    return undefined;
  }
  const indent = measureIndent(firstLine);
  if (
    indent.columns > MAX_BLOCK_INDENT ||
    indent.offset >= firstLine.length ||
    firstLine.charCodeAt(indent.offset) !== CODE_LBRACKET
  ) {
    return undefined;
  }
  const chunk = collectReferenceChunk(lines, startLine, endLine);
  const parsed = parseReferenceFromChunk(chunk.text);
  if (parsed === undefined) {
    return undefined;
  }
  const key = normalizeReferenceLabel(parsed.label);
  if (key.length > 0 && !context.references.has(key)) {
    context.references.set(key, { destination: parsed.destination, title: parsed.title });
  }
  return startLine + parsed.linesConsumed;
}

function collectReferenceChunk(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): { readonly lineCount: number; readonly text: string } {
  const maxLines = Math.min(endLine - startLine, 8);
  const collected: string[] = [];
  for (let offset = 0; offset < maxLines; offset++) {
    const line = lines[startLine + offset];
    if (line === undefined || (offset > 0 && isBlankLine(line))) {
      break;
    }
    collected.push(line);
  }
  return { lineCount: collected.length, text: collected.join("\n") };
}

function parseReferenceFromChunk(chunk: string):
  | {
      readonly destination: string;
      readonly label: string;
      readonly linesConsumed: number;
      readonly title: string;
    }
  | undefined {
  const start = measureIndent(chunk).offset;
  let cursor = start + 1;
  while (cursor < chunk.length) {
    const code = chunk.charCodeAt(cursor);
    if (code === CODE_BACKSLASH && cursor + 1 < chunk.length) {
      cursor += 2;
      continue;
    }
    if (code === CODE_LBRACKET) {
      return undefined;
    }
    if (code === CODE_RBRACKET) {
      break;
    }
    cursor += 1;
  }
  if (
    cursor + 1 >= chunk.length ||
    chunk.charCodeAt(cursor) !== CODE_RBRACKET ||
    chunk.charCodeAt(cursor + 1) !== CODE_COLON
  ) {
    return undefined;
  }
  const label = chunk.slice(start + 1, cursor);
  if (label.trim().length === 0) {
    return undefined;
  }
  return parseReferenceDestinationAndTitle(chunk, cursor + 2, label);
}

function parseReferenceDestinationAndTitle(
  chunk: string,
  afterColon: number,
  label: string,
):
  | {
      readonly destination: string;
      readonly label: string;
      readonly linesConsumed: number;
      readonly title: string;
    }
  | undefined {
  let cursor = skipOptionalWhitespaceWithOneNewline(chunk, afterColon);
  const dest = readLinkDestination(chunk, cursor);
  if (dest === undefined || dest.destination.length === 0) {
    return undefined;
  }
  cursor = dest.nextIndex;
  const endAfterDest = checkEndOfReferenceLine(chunk, cursor);
  const afterSpaces = skipOptionalWhitespaceWithOneNewline(chunk, cursor);
  if (afterSpaces > cursor && afterSpaces < chunk.length) {
    const title = readLinkTitle(chunk, afterSpaces);
    if (title !== undefined) {
      const endAfterTitle = checkEndOfReferenceLine(chunk, title.nextIndex);
      if (endAfterTitle !== undefined) {
        return {
          destination: unescapeString(dest.destination),
          label,
          linesConsumed: countNewlines(chunk, endAfterTitle) + 1,
          title: unescapeString(title.title),
        };
      }
    }
  }
  if (endAfterDest === undefined) {
    return undefined;
  }
  return {
    destination: unescapeString(dest.destination),
    label,
    linesConsumed: countNewlines(chunk, endAfterDest) + 1,
    title: "",
  };
}

function skipOptionalWhitespaceWithOneNewline(text: string, start: number): number {
  let cursor = start;
  let sawNewline = false;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_SPACE || code === CODE_TAB) {
      cursor += 1;
    } else if (code === CODE_LF && !sawNewline) {
      sawNewline = true;
      cursor += 1;
    } else {
      break;
    }
  }
  return cursor;
}

function checkEndOfReferenceLine(text: string, start: number): number | undefined {
  let cursor = start;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === CODE_SPACE || code === CODE_TAB) {
      cursor += 1;
    } else if (code === CODE_LF) {
      return cursor;
    } else {
      return undefined;
    }
  }
  return cursor;
}

function countNewlines(text: string, end: number): number {
  let count = 0;
  for (let index = 0; index < end; index++) {
    if (text.charCodeAt(index) === CODE_LF) {
      count += 1;
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// Table parser
// ---------------------------------------------------------------------------

function tryParseGFMTable(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  blocks: BlockNode[],
): number | undefined {
  const headerLine = lines[startLine];
  const delimiterLine = lines[startLine + 1];
  if (headerLine === undefined || delimiterLine === undefined) {
    return undefined;
  }
  if (!delimiterLine.includes("-") || (!headerLine.includes("|") && !delimiterLine.includes("|"))) {
    return undefined;
  }
  const alignments = parseTableDelimiterRow(delimiterLine);
  if (alignments === undefined) {
    return undefined;
  }
  const headerCells = splitTableRow(headerLine);
  if (headerCells.length !== alignments.length) {
    return undefined;
  }
  const rows: (readonly string[])[] = [];
  let lineIndex = startLine + 2;
  while (lineIndex < endLine) {
    const current = lines[lineIndex];
    if (current === undefined || isBlankLine(current) || canInterruptParagraph(current)) {
      break;
    }
    rows.push(normalizeTableRowCells(splitTableRow(current), alignments.length));
    lineIndex += 1;
  }
  blocks.push({ alignments, headerCells, rows, type: "table" });
  return lineIndex;
}

function parseTableDelimiterRow(line: string): readonly TableAlignment[] | undefined {
  const cells = splitTableRow(line);
  if (cells.length === 0) {
    return undefined;
  }
  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    const trimmed = cell.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    const leftColon = trimmed.charCodeAt(0) === CODE_COLON;
    const rightColon = trimmed.charCodeAt(trimmed.length - 1) === CODE_COLON;
    const dashStart = leftColon ? 1 : 0;
    const dashEnd = rightColon ? trimmed.length - 1 : trimmed.length;
    if (dashEnd <= dashStart) {
      return undefined;
    }
    for (let index = dashStart; index < dashEnd; index++) {
      if (trimmed.charCodeAt(index) !== CODE_MINUS) {
        return undefined;
      }
    }
    if (leftColon && rightColon) {
      alignments.push("center");
    } else if (leftColon) {
      alignments.push("left");
    } else if (rightColon) {
      alignments.push("right");
    } else {
      alignments.push("none");
    }
  }
  return alignments;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  let start = 0;
  let end = trimmed.length;
  if (start < end && trimmed.charCodeAt(start) === CODE_PIPE) {
    start += 1;
  }
  if (end > start && trimmed.charCodeAt(end - 1) === CODE_PIPE && !isEscaped(trimmed, end - 1)) {
    end -= 1;
  }
  const cells: string[] = [];
  let cellStart = start;
  for (let index = start; index < end; index++) {
    if (trimmed.charCodeAt(index) === CODE_PIPE && !isEscaped(trimmed, index)) {
      cells.push(unescapeTableCellPipes(trimmed.slice(cellStart, index).trim()));
      cellStart = index + 1;
    }
  }
  cells.push(unescapeTableCellPipes(trimmed.slice(cellStart, end).trim()));
  return cells;
}

function isEscaped(text: string, index: number): boolean {
  let backslashes = 0;
  let cursor = index - 1;
  while (cursor >= 0 && text.charCodeAt(cursor) === CODE_BACKSLASH) {
    backslashes += 1;
    cursor -= 1;
  }
  return (backslashes & 1) === 1;
}

function unescapeTableCellPipes(cell: string): string {
  if (!cell.includes("\\|")) {
    return cell;
  }
  return cell.replaceAll("\\|", "|");
}

function normalizeTableRowCells(cells: string[], columnCount: number): readonly string[] {
  if (cells.length === columnCount) {
    return cells;
  }
  if (cells.length > columnCount) {
    return cells.slice(0, columnCount);
  }
  const padded = cells.slice();
  while (padded.length < columnCount) {
    padded.push("");
  }
  return padded;
}
