/**
 * `ttunlov:richtext/_markdown/references`: Link reference definition parser for
 * `stdlib/richtext/markdown.ts`. Not part of the public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type { BlockParseContext } from "ttunlov:richtext/_markdown/types";
import { isBlankLine, measureIndent } from "ttunlov:richtext/_markdown/block-matchers";
import {
  findReferenceLabelEnd,
  normalizeReferenceLabel,
  readLinkDestination,
  readLinkTitle,
  unescapeString,
} from "ttunlov:richtext/_markdown/text";
import {
  CODE_COLON,
  CODE_LBRACKET,
  CODE_LF,
  CODE_SPACE,
  CODE_TAB,
  MAX_BLOCK_INDENT,
} from "ttunlov:richtext/_markdown/types";

/** Consumes zero or more leading link reference definitions, returning the next line index. */
export function tryParseLinkReferenceDefinitions(
  lines: readonly string[],
  startLine: number,
  endLine: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers parsed link references in shared block-parse context in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers parsed link reference in shared block-parse context in place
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
  const labelEnd = findReferenceLabelEnd(chunk, start + 1);
  if (
    labelEnd === undefined ||
    labelEnd + 1 >= chunk.length ||
    chunk.charCodeAt(labelEnd + 1) !== CODE_COLON
  ) {
    return undefined;
  }
  const label = chunk.slice(start + 1, labelEnd);
  if (label.trim().length === 0) {
    return undefined;
  }
  return parseReferenceDestinationAndTitle(chunk, labelEnd + 2, label);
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
