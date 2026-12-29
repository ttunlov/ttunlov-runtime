/**
 * Source Map v3 validation, parsing, binary-search lookup, and mapping iteration.
 *
 * @module
 * @internal
 */
import type {
  BrandedSourceMap,
  DecodedSegment,
  RawSourceMap,
  SourceLocation,
  SourceMap,
  SourceMapInput,
  SourceMapping,
} from "ttunlov:toolchain/_sourcemap/types";
import { hasURLScheme } from "ttunlov:platform/url";
import { rewriteStackTrace } from "ttunlov:toolchain/_sourcemap/symbolicate";
import {
  isParsedSourceMap,
  NO_INDEX,
  SOURCE_MAP_BRAND,
  SourceMapError,
} from "ttunlov:toolchain/_sourcemap/types";
import { decodeMappings } from "ttunlov:toolchain/_sourcemap/vlq";

/**
 * Parses and decodes a Source Map v3 from a JSON string, UTF-8 byte
 * buffer, or `RawSourceMap` object.
 *
 * @param input Source map JSON string, UTF-8 `Uint8Array`, or `RawSourceMap` object.
 * @returns Parsed read-only `SourceMap` handle.
 * @throws `SourceMapError` If `input` is not valid JSON or violates the Source Map v3 schema or VLQ encoding.
 *
 * @example
 * ```ts
 * import { parse } from "ttunlov:toolchain/sourcemap";
 *
 * const map = parse(
 *   JSON.stringify({
 *     version: 3,
 *     file: "bundle.js",
 *     sources: ["src/main.ts"],
 *     names: ["main"],
 *     mappings: "AAAAA",
 *   }),
 * );
 * console.log(map.lookup(1, 1));
 * ```
 */
export function parse(input: SourceMapInput): SourceMap {
  const raw = parseRawSourceMap(input);
  const sources = copyStringList(raw.sources, "sources", true);
  const names = copyStringList(raw.names, "names", false);
  const sourcesContent =
    raw.sourcesContent === undefined
      ? []
      : copyStringList(raw.sourcesContent, "sourcesContent", true);
  const sourceRoot = raw.sourceRoot;
  const resolvedSources = sources.map((entry) =>
    entry === null ? null : resolveSourcePath(sourceRoot, entry),
  );
  const lines = decodeMappings(raw.mappings, sources.length, names.length);

  const sourceMap: BrandedSourceMap = {
    [SOURCE_MAP_BRAND]: true,
    version: 3,
    ...(raw.file === undefined ? {} : { file: raw.file }),
    ...(sourceRoot === undefined ? {} : { sourceRoot }),
    sources,
    names,

    lookup(line: number, column: number): SourceLocation | null {
      if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || column < 1) {
        return null;
      }
      const zeroBasedLine = line - 1;
      const zeroBasedColumn = column - 1;
      const lineSegments = lines[zeroBasedLine];
      if (lineSegments === undefined || lineSegments.length === 0) {
        return null;
      }

      const segment = findGreatestLowerBoundSegment(lineSegments, zeroBasedColumn);
      if (segment === null || segment.sourceIndex === NO_INDEX) {
        return null;
      }

      const source = resolvedSources[segment.sourceIndex];
      if (source === undefined || source === null) {
        return null;
      }

      const mappedName = segment.nameIndex === NO_INDEX ? undefined : names[segment.nameIndex];
      return {
        source,
        line: segment.originalLine + 1,
        column: segment.originalColumn + 1,
        ...(mappedName === undefined ? {} : { name: mappedName }),
      };
    },

    sourceContentFor(source: string): string | null {
      for (let sourceIndex = 0; sourceIndex < sources.length; sourceIndex += 1) {
        if (sources[sourceIndex] === source || resolvedSources[sourceIndex] === source) {
          const content = sourcesContent[sourceIndex];
          return content ?? null;
        }
      }
      return null;
    },

    symbolicateStackTrace(stackTrace: string): string {
      return rewriteStackTrace(stackTrace, sourceMap);
    },

    mappings(): IterableIterator<SourceMapping> {
      return createMappingsIterator(lines, resolvedSources, names);
    },
  };

  return sourceMap;
}

/**
 * Rewrites Hermes and JavaScript stack frames in `stackTrace` using either a
 * pre-parsed `SourceMap` or a raw source-map input.
 *
 * Mapped frames are rewritten to `at <symbol> (<source>:<line>:<column>)`.
 * Error headers, native frames, and unmapped lines are preserved verbatim.
 *
 * @param stackTrace Raw stack trace text to symbolicate.
 * @param sourceMap Pre-parsed `SourceMap` handle or raw `SourceMapInput`.
 * @returns Symbolicated stack trace text.
 * @throws `SourceMapError` If `sourceMap` is a raw input that cannot be parsed as Source Map v3.
 *
 * @example
 * ```ts
 * import { symbolicateStackTrace } from "ttunlov:toolchain/sourcemap";
 *
 * const rawMap = JSON.stringify({
 *   version: 3,
 *   file: "bundle.js",
 *   sources: ["src/main.ts"],
 *   names: ["explode"],
 *   mappings: "AAAAA",
 * });
 * const rawStack = "Error: boom\n    at ?anon_0_ (bundle.js:1:1)\n";
 * console.log(symbolicateStackTrace(rawStack, rawMap));
 * ```
 */
export function symbolicateStackTrace(
  stackTrace: string,
  sourceMap: SourceMapInput | SourceMap,
): string {
  const parsedMap = isParsedSourceMap(sourceMap) ? sourceMap : parse(sourceMap);
  return rewriteStackTrace(stackTrace, parsedMap);
}

function assertOptionalFieldType(
  record: Readonly<Record<string, unknown>>,
  fieldName: string,
  expectedType: "string" | "array",
): void {
  const fieldValue = record[fieldName];
  if (fieldValue === undefined) {
    return;
  }
  const isValid =
    expectedType === "array" ? Array.isArray(fieldValue) : typeof fieldValue === "string";
  if (!isValid) {
    throw new SourceMapError(
      `Source map '${fieldName}' field must be a ${expectedType} when present`,
    );
  }
}

function parseRawSourceMap(input: SourceMapInput): RawSourceMap {
  let parsedValue: unknown;
  if (typeof input === "string") {
    parsedValue = parseJSONOrThrow(input);
  } else if (input instanceof Uint8Array) {
    let decodedText: string;
    try {
      decodedText = new TextDecoder("utf-8", { fatal: true }).decode(input);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new SourceMapError(`Invalid UTF-8 in source map bytes: ${message}`, { cause: error });
    }
    parsedValue = parseJSONOrThrow(decodedText);
  } else if (typeof input === "object" && input !== null) {
    parsedValue = input;
  } else {
    throw new SourceMapError("Source map input must be a JSON string, Uint8Array, or object");
  }

  if (typeof parsedValue !== "object" || parsedValue === null || Array.isArray(parsedValue)) {
    throw new SourceMapError("Source map payload must be a JSON object");
  }

  const record = parsedValue as Readonly<Record<string, unknown>>;
  if (record["version"] !== 3) {
    throw new SourceMapError(
      `Unsupported source map version: expected 3, received ${String(record["version"])}`,
    );
  }
  if (!Array.isArray(record["sources"])) {
    throw new SourceMapError("Source map 'sources' field must be an array");
  }
  if (typeof record["mappings"] !== "string") {
    throw new SourceMapError("Source map 'mappings' field must be a string");
  }
  assertOptionalFieldType(record, "names", "array");
  assertOptionalFieldType(record, "file", "string");
  assertOptionalFieldType(record, "sourceRoot", "string");
  assertOptionalFieldType(record, "sourcesContent", "array");

  return {
    version: 3,
    ...(typeof record["file"] === "string" ? { file: record["file"] } : {}),
    ...(typeof record["sourceRoot"] === "string" ? { sourceRoot: record["sourceRoot"] } : {}),
    sources: record["sources"] as readonly (string | null)[],
    ...(Array.isArray(record["sourcesContent"])
      ? { sourcesContent: record["sourcesContent"] as readonly (string | null)[] }
      : {}),
    names: Array.isArray(record["names"]) ? (record["names"] as readonly string[]) : [],
    mappings: record["mappings"],
  };
}

function parseJSONOrThrow(jsonText: string): unknown {
  try {
    return JSON.parse(jsonText);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new SourceMapError(`Invalid source map JSON: ${message}`, { cause: error });
  }
}

function copyStringList(
  entries: readonly unknown[],
  fieldName: string,
  allowNull: true,
): readonly (string | null)[];
function copyStringList(
  entries: readonly unknown[],
  fieldName: string,
  allowNull: false,
): readonly string[];
function copyStringList(
  entries: readonly unknown[],
  fieldName: string,
  allowNull: boolean,
): readonly (string | null)[] {
  const result: (string | null)[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (typeof entry !== "string" && (!allowNull || entry !== null)) {
      const expected = allowNull ? "a string or null" : "a string";
      throw new SourceMapError(`Source map '${fieldName}[${String(index)}]' must be ${expected}`);
    }
    result.push(entry);
  }
  return result;
}

function resolveSourcePath(sourceRoot: string | undefined, source: string): string {
  if (sourceRoot === undefined || sourceRoot.length === 0) {
    return source;
  }
  if (source.startsWith("/") || hasURLScheme(source)) {
    return source;
  }
  return sourceRoot.endsWith("/") ? `${sourceRoot}${source}` : `${sourceRoot}/${source}`;
}

function findGreatestLowerBoundSegment(
  lineSegments: readonly DecodedSegment[],
  targetColumn: number,
): DecodedSegment | null {
  let low = 0;
  let high = lineSegments.length - 1;
  let matchedIndex = -1;

  while (low <= high) {
    const mid = (low + high) >>> 1;
    const candidate = lineSegments[mid];
    if (candidate === undefined) {
      break;
    }
    if (candidate.generatedColumn <= targetColumn) {
      matchedIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (matchedIndex === -1) {
    return null;
  }
  return lineSegments[matchedIndex] ?? null;
}

function createMappingsIterator(
  lines: readonly (readonly DecodedSegment[])[],
  resolvedSources: readonly (string | null)[],
  names: readonly string[],
): IterableIterator<SourceMapping> {
  let lineIndex = 0;
  let segmentIndex = 0;

  const iterator: IterableIterator<SourceMapping> = {
    next(): IteratorResult<SourceMapping> {
      while (lineIndex < lines.length) {
        const currentLine = lines[lineIndex];
        if (currentLine !== undefined && segmentIndex < currentLine.length) {
          const segment = currentLine[segmentIndex];
          segmentIndex += 1;
          if (segment !== undefined) {
            return {
              done: false,
              value: buildPublicMapping(lineIndex, segment, resolvedSources, names),
            };
          }
        }
        lineIndex += 1;
        segmentIndex = 0;
      }
      return { done: true, value: undefined };
    },
    [Symbol.iterator](): IterableIterator<SourceMapping> {
      return iterator;
    },
  };

  return iterator;
}

function buildPublicMapping(
  zeroBasedLine: number,
  segment: DecodedSegment,
  resolvedSources: readonly (string | null)[],
  names: readonly string[],
): SourceMapping {
  const generatedLine = zeroBasedLine + 1;
  const generatedColumn = segment.generatedColumn + 1;

  if (segment.sourceIndex === NO_INDEX) {
    return { generatedLine, generatedColumn };
  }

  const source = resolvedSources[segment.sourceIndex];
  const name = segment.nameIndex === NO_INDEX ? undefined : names[segment.nameIndex];
  return {
    generatedLine,
    generatedColumn,
    ...(source !== undefined && source !== null ? { source } : {}),
    originalLine: segment.originalLine + 1,
    originalColumn: segment.originalColumn + 1,
    ...(name === undefined ? {} : { name }),
  };
}
