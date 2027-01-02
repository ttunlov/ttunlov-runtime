/**
 * Stack-trace frame parsing and symbolication helpers backed by Source Map lookups.
 *
 * @module ttunlov:toolchain/_sourcemap/symbolicate
 * @internal
 */
import type { SourceMap } from "ttunlov:toolchain/_sourcemap/types";

const FILE_LINE_COLUMN_PATTERN = /^(.+):(\d+):(\d+)$/u;

export function rewriteStackTrace(rawStack: string, sourceMap: SourceMap): string {
  const hasTrailingNewline = rawStack.endsWith("\n");
  const normalized = hasTrailingNewline ? rawStack.slice(0, -1) : rawStack;
  if (normalized.length === 0) {
    return rawStack;
  }

  const lines = normalized.split("\n");
  const rewrittenLines: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const lineWithoutCarriageReturn = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    const rewritten = rewriteStackFrameLine(lineWithoutCarriageReturn, sourceMap);
    rewrittenLines.push(rewritten ?? rawLine);
  }

  const joined = rewrittenLines.join("\n");
  return hasTrailingNewline ? `${joined}\n` : joined;
}

function rewriteStackFrameLine(line: string, sourceMap: SourceMap): string | null {
  const trimmedStart = line.trimStart();
  const indentation = line.slice(0, line.length - trimmedStart.length);
  if (!trimmedStart.startsWith("at ")) {
    return null;
  }

  const afterAtPrefix = trimmedStart.slice(3);
  let rawFunctionName: string | undefined;
  let locationText: string;

  const openParenIndex = afterAtPrefix.lastIndexOf(" (");
  if (openParenIndex !== -1 && afterAtPrefix.endsWith(")")) {
    rawFunctionName = afterAtPrefix.slice(0, openParenIndex).trim();
    locationText = afterAtPrefix.slice(openParenIndex + 2, -1);
  } else {
    locationText = afterAtPrefix.trim();
  }

  const parsedLocation = parseFileLineColumn(locationText);
  if (parsedLocation === null || parsedLocation.fileSegment === "native") {
    return null;
  }

  const mapped = sourceMap.lookup(parsedLocation.line, parsedLocation.column);
  if (mapped === null) {
    return null;
  }

  const symbolName = resolveSymbolName(mapped.name, rawFunctionName);
  return `${indentation}at ${symbolName} (${mapped.source}:${String(mapped.line)}:${String(mapped.column)})`;
}

function resolveSymbolName(
  mappedName: string | undefined,
  rawFunctionName: string | undefined,
): string {
  if (mappedName !== undefined && mappedName.length > 0) {
    return mappedName;
  }
  if (
    rawFunctionName !== undefined &&
    rawFunctionName.length > 0 &&
    !rawFunctionName.startsWith("?anon_") &&
    rawFunctionName !== "anonymous"
  ) {
    return rawFunctionName;
  }
  return "<anonymous>";
}

function parseFileLineColumn(
  location: string,
): { readonly fileSegment: string; readonly line: number; readonly column: number } | null {
  const match = FILE_LINE_COLUMN_PATTERN.exec(location);
  if (match === null) {
    return null;
  }
  const fileSegment = match[1];
  const line = Math.trunc(Number(match[2] ?? ""));
  const column = Math.trunc(Number(match[3] ?? ""));
  if (
    fileSegment === undefined ||
    !Number.isSafeInteger(line) ||
    line <= 0 ||
    !Number.isSafeInteger(column) ||
    column <= 0
  ) {
    return null;
  }
  return { fileSegment, line, column };
}
