/**
 * `ttunlov:richtext/_markdown/tables`: GitHub Flavored Markdown table parser
 * for `stdlib/richtext/markdown.ts`. Not part of the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type { BlockNode, TableAlignment } from "ttunlov:richtext/_markdown/types";
import { canInterruptParagraph, isBlankLine } from "ttunlov:richtext/_markdown/block-matchers";
import {
  CODE_BACKSLASH,
  CODE_COLON,
  CODE_MINUS,
  CODE_PIPE,
} from "ttunlov:richtext/_markdown/types";

/** Attempts to parse a GFM table starting at `startLine`, returning the next line index. */
export function tryParseGFMTable(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends parsed table block to caller-supplied block list in place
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

function normalizeTableRowCells(cells: readonly string[], columnCount: number): readonly string[] {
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
