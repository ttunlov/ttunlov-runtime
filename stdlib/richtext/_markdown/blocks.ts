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
  LinkReference,
  ListItemBlock,
  ListMarker,
  ParsedDocument,
} from "ttunlov:richtext/_markdown/types";
import { splitLines } from "ttunlov:text/lines";
import {
  canInterruptParagraph,
  isBlankLine,
  isBlockQuoteLine,
  isFenceClose,
  isHTMLBlockEndLine,
  isThematicBreak,
  matchATXHeading,
  matchFenceOpen,
  matchFootnoteDefinitionHeader,
  matchHTMLBlockType,
  matchListMarker,
  matchSetextUnderline,
  measureIndent,
  stripBlockQuotePrefix,
  stripIndentColumns,
} from "ttunlov:richtext/_markdown/block-matchers";
import { tryParseLinkReferenceDefinitions } from "ttunlov:richtext/_markdown/references";
import { tryParseGFMTable } from "ttunlov:richtext/_markdown/tables";
import {
  CODE_BLOCK_INDENT,
  CODE_LBRACKET,
  CODE_LF,
  CODE_RBRACKET,
  CODE_SPACE,
  CODE_TAB,
  RE_GFM_ALERT,
} from "ttunlov:richtext/_markdown/types";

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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- threads shared block-parse context accumulating link references in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- threads shared block-parse context accumulating link references in place
  context: BlockParseContext,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed block node to caller-supplied block list in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed code block to caller-supplied block list in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed indented code block to caller-supplied block list in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed HTML block to caller-supplied block list in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- threads shared block-parse context accumulating link references in place
  context: BlockParseContext,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed block quote to caller-supplied block list in place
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
      alertClass = `markdown-alert-${alertKind.toLowerCase()}`;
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- threads shared block-parse context accumulating link references in place
  context: BlockParseContext,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed list block to caller-supplied block list in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- threads shared block-parse context accumulating link references in place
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

function extractTaskListMarker(children: readonly BlockNode[]): {
  readonly children: readonly BlockNode[];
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- threads shared block-parse context accumulating link references in place
  context: BlockParseContext,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed footnote definition to caller-supplied block list in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- threads shared block-parse context accumulating link references in place
  context: BlockParseContext,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed paragraph, setext heading, or table to caller-supplied block list in place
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
