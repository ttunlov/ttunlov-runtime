/**
 * Mutable Source Map v3 builder plus chaining and shifting transforms.
 *
 * @module ttunlov:toolchain/_sourcemap/builder
 * @internal
 */
import type {
  DecodedSegment,
  RawSourceMap,
  SourceMap,
  SourceMapBuilder,
  SourceMapBuilderOptions,
  SourceMapping,
} from "ttunlov:toolchain/_sourcemap/types";
import { parse } from "ttunlov:toolchain/_sourcemap/parser";
import { NO_INDEX, SourceMapError } from "ttunlov:toolchain/_sourcemap/types";
import { encodeMappings } from "ttunlov:toolchain/_sourcemap/vlq";

/**
 * Creates a mutable Source Map v3 builder for encoding new, chained,
 * or transformed source maps.
 *
 * @param options Optional `file` and `sourceRoot` metadata for the generated map.
 * @returns Mutable `SourceMapBuilder` handle.
 *
 * @example
 * ```ts
 * import { createSourceMapBuilder } from "ttunlov:toolchain/sourcemap";
 *
 * const builder = createSourceMapBuilder({ file: "out.js" });
 * builder.addMapping({
 *   generatedLine: 1,
 *   generatedColumn: 1,
 *   source: "src/app.ts",
 *   originalLine: 3,
 *   originalColumn: 5,
 *   name: "greet",
 * });
 * const map = builder.toSourceMap();
 * console.log(map.lookup(1, 1));
 * ```
 */
export function createSourceMapBuilder(options?: SourceMapBuilderOptions): SourceMapBuilder {
  const file = options?.file;
  const sourceRoot = options?.sourceRoot;
  const sources: string[] = [];
  const sourceIndices = new Map<string, number>();
  const names: string[] = [];
  const nameIndices = new Map<string, number>();
  const sourceContents = new Map<number, string | null>();
  const lines: DecodedSegment[][] = [];

  const builder: SourceMapBuilder = {
    addMapping(mapping: SourceMapping): void {
      assertPositiveInt(
        mapping.generatedLine,
        `Source map generatedLine must be a positive integer, received ${String(mapping.generatedLine)}`,
      );
      assertPositiveInt(
        mapping.generatedColumn,
        `Source map generatedColumn must be a positive integer, received ${String(mapping.generatedColumn)}`,
      );

      const zeroBasedLine = mapping.generatedLine - 1;
      while (lines.length <= zeroBasedLine) {
        lines.push([]);
      }
      const lineSegments = lines[zeroBasedLine];
      if (lineSegments === undefined) {
        return;
      }

      if (mapping.source === undefined) {
        lineSegments.push({
          generatedColumn: mapping.generatedColumn - 1,
          sourceIndex: NO_INDEX,
          originalLine: 0,
          originalColumn: 0,
          nameIndex: NO_INDEX,
        });
        return;
      }

      assertPositiveInt(
        mapping.originalLine,
        "Source map originalLine must be a positive integer when source is provided",
      );
      assertPositiveInt(
        mapping.originalColumn,
        "Source map originalColumn must be a positive integer when source is provided",
      );

      const sourceIndex = intern(sources, sourceIndices, mapping.source);
      const nameIndex =
        mapping.name === undefined ? NO_INDEX : intern(names, nameIndices, mapping.name);
      lineSegments.push({
        generatedColumn: mapping.generatedColumn - 1,
        sourceIndex,
        originalLine: mapping.originalLine - 1,
        originalColumn: mapping.originalColumn - 1,
        nameIndex,
      });
    },

    setSourceContent(source: string, content: string | null): void {
      const sourceIndex = intern(sources, sourceIndices, source);
      sourceContents.set(sourceIndex, content);
    },

    toRawSourceMap(): RawSourceMap {
      const encodedMappings = encodeMappings(lines);
      const hasSourcesContent = sourceContents.size > 0;
      let sourcesContentList: (string | null)[] | undefined;
      if (hasSourcesContent) {
        sourcesContentList = [];
        for (let index = 0; index < sources.length; index += 1) {
          sourcesContentList.push(sourceContents.get(index) ?? null);
        }
      }

      return {
        version: 3,
        ...(file === undefined ? {} : { file }),
        ...(sourceRoot === undefined ? {} : { sourceRoot }),
        sources: [...sources],
        ...(sourcesContentList === undefined ? {} : { sourcesContent: sourcesContentList }),
        names: [...names],
        mappings: encodedMappings,
      };
    },

    toSourceMap(): SourceMap {
      return parse(builder.toRawSourceMap());
    },

    toString(): string {
      return JSON.stringify(builder.toRawSourceMap());
    },
  };

  return builder;
}

/**
 * Collapses a multi-stage source map chain (`generated -> intermediate -> original`)
 * into a single `SourceMap` by resolving each intermediate source through
 * `resolveUpstream`.
 *
 * `resolveUpstream` is invoked at most once per unique source path in
 * `generatedMap`. Mappings whose source has no upstream map (or no matching
 * upstream position) are preserved as-is.
 *
 * @param generatedMap Downstream `SourceMap` produced by the final transform or bundler.
 * @param resolveUpstream Callback returning the upstream `SourceMap` for an intermediate source path, or `null`.
 * @returns Single composed `SourceMap` mapping generated coordinates directly to original sources.
 *
 * @example
 * ```ts
 * import { chain, createSourceMapBuilder } from "ttunlov:toolchain/sourcemap";
 *
 * const upstream = createSourceMapBuilder({ file: "compiled.js" });
 * upstream.addMapping({
 *   generatedLine: 1,
 *   generatedColumn: 1,
 *   source: "src/mod.ts",
 *   originalLine: 10,
 *   originalColumn: 3,
 *   name: "start",
 * });
 * const downstream = createSourceMapBuilder({ file: "bundle.js" });
 * downstream.addMapping({
 *   generatedLine: 5,
 *   generatedColumn: 1,
 *   source: "compiled.js",
 *   originalLine: 1,
 *   originalColumn: 1,
 * });
 * const composed = chain(downstream.toSourceMap(), (src) =>
 *   src === "compiled.js" ? upstream.toSourceMap() : null,
 * );
 * console.log(composed.lookup(5, 1));
 * ```
 */
export function chain(
  generatedMap: SourceMap,
  resolveUpstream: (source: string) => SourceMap | null,
): SourceMap {
  const builder = createSourceMapBuilder(
    generatedMap.file === undefined ? undefined : { file: generatedMap.file },
  );
  const upstreamCache = new Map<string, SourceMap | null>();
  const copiedContents = new Set<string>();

  for (const mapping of generatedMap.mappings()) {
    if (
      mapping.source === undefined ||
      mapping.originalLine === undefined ||
      mapping.originalColumn === undefined
    ) {
      builder.addMapping(mapping);
      continue;
    }

    let upstreamMap = upstreamCache.get(mapping.source);
    if (upstreamMap === undefined) {
      upstreamMap = resolveUpstream(mapping.source);
      upstreamCache.set(mapping.source, upstreamMap);
    }

    if (upstreamMap !== null) {
      const upstreamLocation = upstreamMap.lookup(mapping.originalLine, mapping.originalColumn);
      if (upstreamLocation !== null) {
        const resolvedName = upstreamLocation.name ?? mapping.name;
        builder.addMapping({
          generatedLine: mapping.generatedLine,
          generatedColumn: mapping.generatedColumn,
          source: upstreamLocation.source,
          originalLine: upstreamLocation.line,
          originalColumn: upstreamLocation.column,
          ...(resolvedName === undefined ? {} : { name: resolvedName }),
        });
        copySourceContent(builder, upstreamMap, copiedContents, upstreamLocation.source);
        continue;
      }
    }

    builder.addMapping(mapping);
    copySourceContent(builder, generatedMap, copiedContents, mapping.source);
  }

  return builder.toSourceMap();
}

/**
 * Returns a new `SourceMap` with every generated mapping shifted by
 * `(lineOffset, columnOffset)`, useful when wrapping a bundle inside a
 * bootstrap header or envelope.
 *
 * @param sourceMap Source map whose generated coordinates should be shifted.
 * @param lineOffset Signed integer line delta applied to every `generatedLine`.
 * @param columnOffset Optional signed integer column delta applied to every `generatedColumn` (defaults to `0`).
 * @returns New shifted `SourceMap`.
 * @throws `SourceMapError` If an offset is not an integer or shifts any mapping below line `1` or column `1`.
 *
 * @example
 * ```ts
 * import { parse, shift } from "ttunlov:toolchain/sourcemap";
 *
 * const map = parse({
 *   version: 3,
 *   file: "bundle.js",
 *   sources: ["src/mod.ts"],
 *   names: ["run"],
 *   mappings: "AAAAA",
 * });
 * const shifted = shift(map, 2, 4);
 * console.log(shifted.lookup(3, 5));
 * ```
 */
export function shift(
  sourceMap: SourceMap,
  lineOffset: number,
  columnOffset: number = 0,
): SourceMap {
  if (!Number.isInteger(lineOffset)) {
    throw new SourceMapError(
      `Source map lineOffset must be an integer, received ${String(lineOffset)}`,
    );
  }
  if (!Number.isInteger(columnOffset)) {
    throw new SourceMapError(
      `Source map columnOffset must be an integer, received ${String(columnOffset)}`,
    );
  }

  const builder = createSourceMapBuilder(
    sourceMap.file === undefined ? undefined : { file: sourceMap.file },
  );
  const copiedContents = new Set<string>();

  for (const mapping of sourceMap.mappings()) {
    const shiftedLine = mapping.generatedLine + lineOffset;
    const shiftedColumn = mapping.generatedColumn + columnOffset;
    if (shiftedLine < 1 || shiftedColumn < 1) {
      throw new SourceMapError(
        `Shifted mapping (${String(shiftedLine)}, ${String(shiftedColumn)}) falls before line 1, column 1`,
      );
    }

    builder.addMapping({
      ...mapping,
      generatedLine: shiftedLine,
      generatedColumn: shiftedColumn,
    });

    if (mapping.source !== undefined) {
      copySourceContent(builder, sourceMap, copiedContents, mapping.source);
    }
  }

  return builder.toSourceMap();
}

function intern(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- interns strings into caller-owned table in place
  list: string[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates caller-owned intern index map in place
  indexMap: Map<string, number>,
  entry: string,
): number {
  const existing = indexMap.get(entry);
  if (existing !== undefined) {
    return existing;
  }
  const index = list.length;
  list.push(entry);
  indexMap.set(entry, index);
  return index;
}

function assertPositiveInt(candidate: unknown, message: string): asserts candidate is number {
  if (typeof candidate !== "number" || !Number.isInteger(candidate) || candidate < 1) {
    throw new SourceMapError(message);
  }
}

function copySourceContent(
  builder: SourceMapBuilder,
  sourceMap: SourceMap,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- tracks copied source paths in place across mapping loop
  copiedContents: Set<string>,
  source: string,
): void {
  if (copiedContents.has(source)) {
    return;
  }
  const content = sourceMap.sourceContentFor(source);
  if (content !== null) {
    builder.setSourceContent(source, content);
    copiedContents.add(source);
  }
}
