/**
 * Base64 VLQ encoding and decoding helpers for Source Map v3 mappings strings.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { DecodedSegment } from "ttunlov:toolchain/_sourcemap/types";
import { NO_INDEX, SourceMapError } from "ttunlov:toolchain/_sourcemap/types";

const VLQ_BASE_SHIFT = 5;
const VLQ_BASE = 1 << VLQ_BASE_SHIFT;
const VLQ_BASE_MASK = VLQ_BASE - 1;
const VLQ_CONTINUATION_BIT = VLQ_BASE;
const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_DECODE_TABLE: Readonly<Int16Array> = createBase64DecodeTable();

function createBase64DecodeTable(): Readonly<Int16Array> {
  const table = new Int16Array(128);
  table.fill(-1);
  for (let index = 0; index < BASE64_ALPHABET.length; index += 1) {
    table[BASE64_ALPHABET.charCodeAt(index)] = index;
  }
  return table;
}

function isSegmentTerminator(mappingsText: string, cursor: number): boolean {
  if (cursor >= mappingsText.length) {
    return true;
  }
  const characterCode = mappingsText.charCodeAt(cursor);
  return characterCode === 44 /* ',' */ || characterCode === 59; /* ';' */
}

function decodeVLQValue(
  mappingsText: string,
  startCursor: number,
): { readonly value: number; readonly nextCursor: number } {
  let cursor = startCursor;
  let unsignedValue = 0;
  let shift = 0;

  while (cursor < mappingsText.length) {
    const characterCode = mappingsText.charCodeAt(cursor);
    const digit = characterCode < 128 ? (BASE64_DECODE_TABLE[characterCode] ?? -1) : -1;
    if (digit === -1) {
      throw new SourceMapError(
        `Invalid Base64 VLQ character '${mappingsText.charAt(cursor)}' at offset ${String(cursor)}`,
      );
    }
    cursor += 1;
    const continuation = (digit & VLQ_CONTINUATION_BIT) !== 0;
    unsignedValue += (digit & VLQ_BASE_MASK) << shift;
    shift += VLQ_BASE_SHIFT;

    if (!continuation) {
      const isNegative = (unsignedValue & 1) === 1;
      const magnitude = unsignedValue >>> 1;
      return {
        value: isNegative ? -magnitude : magnitude,
        nextCursor: cursor,
      };
    }

    if (shift > 30) {
      throw new SourceMapError(`VLQ value overflow at offset ${String(startCursor)}`);
    }
  }

  throw new SourceMapError(`Truncated Base64 VLQ sequence at offset ${String(startCursor)}`);
}

function encodeVLQValue(value: number): string {
  let remaining = value < 0 ? Math.abs(value) * 2 + 1 : value * 2;
  let encoded = "";

  do {
    let digit = remaining & VLQ_BASE_MASK;
    remaining = Math.floor(remaining / VLQ_BASE);
    if (remaining > 0) {
      digit |= VLQ_CONTINUATION_BIT;
    }
    encoded += BASE64_ALPHABET.charAt(digit);
  } while (remaining > 0);

  return encoded;
}

function readMappingField(
  mappingsText: string,
  cursor: number,
  previousValue: number,
  fieldLabel: string,
  upperBound?: number,
  missingMessage?: string,
): { readonly nextCursor: number; readonly value: number } {
  if (missingMessage !== undefined && isSegmentTerminator(mappingsText, cursor)) {
    throw new SourceMapError(missingMessage);
  }
  const step = decodeVLQValue(mappingsText, cursor);
  const nextValue = previousValue + step.value;
  if (nextValue < 0 || (upperBound !== undefined && nextValue >= upperBound)) {
    throw new SourceMapError(
      upperBound === undefined
        ? `Source map contains a negative ${fieldLabel}`
        : `Source map ${fieldLabel} ${String(nextValue)} is out of bounds`,
    );
  }
  return { nextCursor: step.nextCursor, value: nextValue };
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
    const result = readMappingField(
      mappingsText,
      cursor,
      previousValue,
      fieldLabel,
      upperBound,
      missingMessage,
    );
    cursor = result.nextCursor;
    return result.value;
  };

  while (cursor < mappingsText.length) {
    const characterCode = mappingsText.charCodeAt(cursor);
    if (characterCode === 59 /* ';' */) {
      if (needsSort) {
        currentLine.sort((left, right) => left.generatedColumn - right.generatedColumn);
      }
      lines.push(currentLine);
      currentLine = [];
      generatedColumn = 0;
      previousGeneratedColumn = -1;
      needsSort = false;
      cursor += 1;
      continue;
    }

    if (characterCode === 44 /* ',' */) {
      cursor += 1;
      continue;
    }

    generatedColumn = readField(generatedColumn, "generated column");
    if (generatedColumn < previousGeneratedColumn) {
      needsSort = true;
    }
    previousGeneratedColumn = generatedColumn;

    if (isSegmentTerminator(mappingsText, cursor)) {
      currentLine.push({
        generatedColumn,
        sourceIndex: NO_INDEX,
        originalLine: 0,
        originalColumn: 0,
        nameIndex: NO_INDEX,
      });
      continue;
    }

    sourceIndex = readField(sourceIndex, "source index", sourceCount);
    originalLine = readField(
      originalLine,
      "original line",
      undefined,
      "Source map segment ended before original line field",
    );
    originalColumn = readField(
      originalColumn,
      "original column",
      undefined,
      "Source map segment ended before original column field",
    );

    let segmentNameIndex = NO_INDEX;
    if (!isSegmentTerminator(mappingsText, cursor)) {
      nameIndex = readField(nameIndex, "name index", nameCount);
      segmentNameIndex = nameIndex;
    }

    currentLine.push({
      generatedColumn,
      sourceIndex,
      originalLine,
      originalColumn,
      nameIndex: segmentNameIndex,
    });
  }

  if (needsSort) {
    currentLine.sort((left, right) => left.generatedColumn - right.generatedColumn);
  }
  lines.push(currentLine);
  return lines;
}

export function encodeMappings(lines: readonly (readonly DecodedSegment[])[]): string {
  const lineStrings: string[] = [];
  let previousSourceIndex = 0;
  let previousOriginalLine = 0;
  let previousOriginalColumn = 0;
  let previousNameIndex = 0;

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const rawLineSegments = lines[lineIndex];
    if (rawLineSegments === undefined || rawLineSegments.length === 0) {
      lineStrings.push("");
      continue;
    }

    const sortedSegments = rawLineSegments.toSorted(
      (left, right) => left.generatedColumn - right.generatedColumn,
    );
    const segmentStrings: string[] = [];
    let previousGeneratedColumn = 0;

    for (let segmentIndex = 0; segmentIndex < sortedSegments.length; segmentIndex += 1) {
      const segment = sortedSegments[segmentIndex];
      if (segment === undefined) {
        continue;
      }

      let encoded = encodeVLQValue(segment.generatedColumn - previousGeneratedColumn);
      previousGeneratedColumn = segment.generatedColumn;

      if (segment.sourceIndex !== NO_INDEX) {
        encoded += encodeVLQValue(segment.sourceIndex - previousSourceIndex);
        previousSourceIndex = segment.sourceIndex;

        encoded += encodeVLQValue(segment.originalLine - previousOriginalLine);
        previousOriginalLine = segment.originalLine;

        encoded += encodeVLQValue(segment.originalColumn - previousOriginalColumn);
        previousOriginalColumn = segment.originalColumn;

        if (segment.nameIndex !== NO_INDEX) {
          encoded += encodeVLQValue(segment.nameIndex - previousNameIndex);
          previousNameIndex = segment.nameIndex;
        }
      }

      segmentStrings.push(encoded);
    }

    lineStrings.push(segmentStrings.join(","));
  }

  return lineStrings.join(";");
}
