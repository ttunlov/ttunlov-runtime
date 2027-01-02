/**
 * Source Map v3 `mappings` encoder and decoder backed by `ttunlov:encoding/vlq`.
 *
 * @module ttunlov:toolchain/_sourcemap/vlq
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only delimiter scanner uses charCodeAt */
import type { DecodedSegment } from "ttunlov:toolchain/_sourcemap/types";
import { decodeValue, encodeValue } from "ttunlov:encoding/vlq";
import { NO_INDEX, SourceMapError } from "ttunlov:toolchain/_sourcemap/types";

const CHAR_COMMA = 44;
const CHAR_SEMICOLON = 59;
const MISSING_LINE = "Source map segment ended before original line field";
const MISSING_COLUMN = "Source map segment ended before original column field";

function compareSegmentsByColumn(left: DecodedSegment, right: DecodedSegment): number {
  return left.generatedColumn - right.generatedColumn;
}

function isSegmentTerminator(mappingsText: string, cursor: number): boolean {
  if (cursor >= mappingsText.length) {
    return true;
  }
  const characterCode = mappingsText.charCodeAt(cursor);
  return characterCode === CHAR_COMMA || characterCode === CHAR_SEMICOLON;
}

export function decodeMappings(
  mappingsText: string,
  sourceCount: number,
  nameCount: number,
): readonly (readonly DecodedSegment[])[] {
  const lines: DecodedSegment[][] = [];
  if (mappingsText.length === 0) {
    return lines;
  }

  let currentLine: DecodedSegment[] = [];
  let generatedColumn = 0;
  let sourceIndex = 0;
  let originalLine = 0;
  let originalColumn = 0;
  let nameIndex = 0;
  let cursor = 0;
  let needsSort = false;
  let previousGeneratedColumn = -1;

  const readField = (
    previousValue: number,
    fieldLabel: string,
    upperBound?: number,
    missingMessage?: string,
  ): number => {
    if (missingMessage !== undefined && isSegmentTerminator(mappingsText, cursor)) {
      throw new SourceMapError(missingMessage);
    }
    let decoded: { readonly nextIndex: number; readonly value: number };
    try {
      decoded = decodeValue(mappingsText, cursor);
    } catch (error) {
      throw new SourceMapError(error instanceof Error ? error.message : String(error));
    }
    const nextValue = previousValue + decoded.value;
    if (nextValue < 0 || (upperBound !== undefined && nextValue >= upperBound)) {
      throw new SourceMapError(
        upperBound === undefined
          ? `Source map contains a negative ${fieldLabel}`
          : `Source map ${fieldLabel} ${String(nextValue)} is out of bounds`,
      );
    }
    cursor = decoded.nextIndex;
    return nextValue;
  };

  const flushLine = (): void => {
    if (needsSort) {
      currentLine.sort(compareSegmentsByColumn);
    }
    lines.push(currentLine);
    currentLine = [];
    generatedColumn = 0;
    previousGeneratedColumn = -1;
    needsSort = false;
  };

  while (cursor < mappingsText.length) {
    const characterCode = mappingsText.charCodeAt(cursor);
    if (characterCode === CHAR_SEMICOLON) {
      flushLine();
      cursor += 1;
      continue;
    }
    if (characterCode === CHAR_COMMA) {
      cursor += 1;
      continue;
    }

    generatedColumn = readField(generatedColumn, "generated column");
    if (generatedColumn < previousGeneratedColumn) {
      needsSort = true;
    }
    previousGeneratedColumn = generatedColumn;

    let segmentSourceIndex = NO_INDEX;
    let segmentOriginalLine = 0;
    let segmentOriginalColumn = 0;
    let segmentNameIndex = NO_INDEX;
    if (!isSegmentTerminator(mappingsText, cursor)) {
      sourceIndex = readField(sourceIndex, "source index", sourceCount);
      originalLine = readField(originalLine, "original line", undefined, MISSING_LINE);
      originalColumn = readField(originalColumn, "original column", undefined, MISSING_COLUMN);
      segmentSourceIndex = sourceIndex;
      segmentOriginalLine = originalLine;
      segmentOriginalColumn = originalColumn;
      if (!isSegmentTerminator(mappingsText, cursor)) {
        nameIndex = readField(nameIndex, "name index", nameCount);
        segmentNameIndex = nameIndex;
      }
    }

    currentLine.push({
      generatedColumn,
      sourceIndex: segmentSourceIndex,
      originalLine: segmentOriginalLine,
      originalColumn: segmentOriginalColumn,
      nameIndex: segmentNameIndex,
    });
  }

  flushLine();
  return lines;
}

export function encodeMappings(lines: readonly (readonly DecodedSegment[])[]): string {
  const lineStrings: string[] = [];
  let previousSourceIndex = 0;
  let previousOriginalLine = 0;
  let previousOriginalColumn = 0;
  let previousNameIndex = 0;

  for (const rawLineSegments of lines) {
    if (rawLineSegments.length === 0) {
      lineStrings.push("");
      continue;
    }

    const sortedSegments = rawLineSegments.toSorted(compareSegmentsByColumn);
    const segmentStrings: string[] = [];
    let previousGeneratedColumn = 0;

    for (const segment of sortedSegments) {
      let encoded = encodeValue(segment.generatedColumn - previousGeneratedColumn);
      previousGeneratedColumn = segment.generatedColumn;

      if (segment.sourceIndex !== NO_INDEX) {
        encoded += encodeValue(segment.sourceIndex - previousSourceIndex);
        previousSourceIndex = segment.sourceIndex;

        encoded += encodeValue(segment.originalLine - previousOriginalLine);
        previousOriginalLine = segment.originalLine;

        encoded += encodeValue(segment.originalColumn - previousOriginalColumn);
        previousOriginalColumn = segment.originalColumn;

        if (segment.nameIndex !== NO_INDEX) {
          encoded += encodeValue(segment.nameIndex - previousNameIndex);
          previousNameIndex = segment.nameIndex;
        }
      }

      segmentStrings.push(encoded);
    }

    lineStrings.push(segmentStrings.join(","));
  }

  return lineStrings.join(";");
}
