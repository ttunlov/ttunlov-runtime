/**
 * Public types, error class, and internal segment representations for Source Map v3.
 *
 * @module ttunlov:toolchain/_sourcemap/types
 * @internal
 */

/**
 * Error thrown when a Source Map v3 payload cannot be decoded or fails
 * structural validation.
 *
 * @example
 * ```ts
 * import { parse, SourceMapError } from "ttunlov:toolchain/sourcemap";
 *
 * try {
 *   parse('{"version": 2}');
 * } catch (error) {
 *   if (error instanceof SourceMapError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class SourceMapError extends Error {
  /**
   * Creates a new `SourceMapError`.
   *
   * @param message Human-readable description of the validation or decoding failure.
   * @param options Optional standard `ErrorOptions` carrying a `cause`.
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "SourceMapError";
  }
}

/**
 * Serialized Source Map v3 JSON payload.
 *
 * @example
 * ```ts
 * import type { RawSourceMap } from "ttunlov:toolchain/sourcemap";
 * import { parse } from "ttunlov:toolchain/sourcemap";
 *
 * const raw: RawSourceMap = {
 *   version: 3,
 *   file: "bundle.js",
 *   sources: ["src/mod.ts"],
 *   names: ["greet"],
 *   mappings: "AAAA,SAASA",
 * };
 * const map = parse(raw);
 * console.log(map.sources);
 * ```
 */
export interface RawSourceMap {
  /** Optional filename of the generated output artifact. */
  readonly file?: string;
  /** Optional list of source indices marking third-party or generated files to ignore. */
  readonly ignoreList?: readonly number[];
  /** Base64 VLQ-encoded mappings string. */
  readonly mappings: string;
  /** Ordered list of original identifier names referenced by mappings. */
  readonly names: readonly string[];
  /** Optional prefix prepended to relative entries in `sources`. */
  readonly sourceRoot?: string;
  /** Ordered list of original source paths referenced by mappings. */
  readonly sources: readonly (string | null)[];
  /** Optional inline source contents aligned by index with `sources`. */
  readonly sourcesContent?: readonly (string | null)[];
  /** Source map format version (always `3`). */
  readonly version: 3;
}

/**
 * Original source position returned by `SourceMap.lookup()` using 1-based line
 * and column numbers.
 *
 * @example
 * ```ts
 * import type { SourceLocation } from "ttunlov:toolchain/sourcemap";
 * import { parse } from "ttunlov:toolchain/sourcemap";
 *
 * const map = parse({
 *   version: 3,
 *   sources: ["src/mod.ts"],
 *   names: ["run"],
 *   mappings: "AAAAA",
 * });
 * const location: SourceLocation | null = map.lookup(1, 1);
 * console.log(location?.source, location?.line, location?.column);
 * ```
 */
export interface SourceLocation {
  /** 1-based original column number. */
  readonly column: number;
  /** 1-based original line number. */
  readonly line: number;
  /** Original identifier name associated with this mapping, if present. */
  readonly name?: string;
  /** Resolved original source path (incorporating `sourceRoot` when present). */
  readonly source: string;
}

/**
 * Single decoded Source Map v3 segment using 1-based line and column numbers.
 *
 * @example
 * ```ts
 * import type { SourceMapping } from "ttunlov:toolchain/sourcemap";
 * import { parse } from "ttunlov:toolchain/sourcemap";
 *
 * const map = parse({
 *   version: 3,
 *   sources: ["src/mod.ts"],
 *   names: [],
 *   mappings: "AAAA",
 * });
 * for (const mapping of map.mappings()) {
 *   const entry: SourceMapping = mapping;
 *   console.log(entry.generatedLine, entry.generatedColumn, entry.source);
 * }
 * ```
 */
export interface SourceMapping {
  /** 1-based generated column number. */
  readonly generatedColumn: number;
  /** 1-based generated line number. */
  readonly generatedLine: number;
  /** Original identifier name, omitted when the segment has no name field. */
  readonly name?: string;
  /** 1-based original column number, omitted for unmapped 1-field segments. */
  readonly originalColumn?: number;
  /** 1-based original line number, omitted for unmapped 1-field segments. */
  readonly originalLine?: number;
  /** Resolved original source path, omitted for unmapped 1-field segments. */
  readonly source?: string;
}

/**
 * Parsed, read-only Source Map v3 handle supporting position lookup,
 * embedded source content access, mapping iteration, and stack-trace
 * symbolication.
 *
 * @example
 * ```ts
 * import type { SourceMap } from "ttunlov:toolchain/sourcemap";
 * import { parse } from "ttunlov:toolchain/sourcemap";
 *
 * const map: SourceMap = parse({
 *   version: 3,
 *   sources: ["src/app.ts"],
 *   sourcesContent: ["export function fail() { throw new Error('boom'); }\n"],
 *   names: ["fail"],
 *   mappings: "AAAAA",
 * });
 * console.log(map.lookup(1, 1));
 * console.log(map.sourceContentFor("src/app.ts"));
 * ```
 */
export interface SourceMap {
  /** Generated output filename declared by the map, if present. */
  readonly file?: string;
  /** Ordered list of original identifier names declared by the map. */
  readonly names: readonly string[];
  /** Optional prefix prepended to relative entries in `sources`. */
  readonly sourceRoot?: string;
  /** Ordered list of original source paths declared by the map. */
  readonly sources: readonly (string | null)[];
  /** Source map format version (always `3`). */
  readonly version: 3;
  /**
   * Looks up the original source position for a 1-based generated `(line, column)`
   * using greatest-lower-bound column matching.
   *
   * @param line 1-based generated line number.
   * @param column 1-based generated column number.
   * @returns Original `SourceLocation`, or `null` when no mapping covers that position.
   */
  readonly lookup: (line: number, column: number) => SourceLocation | null;
  /**
   * Iterates all decoded mappings in generated `(line, column)` order.
   *
   * @returns Synchronous iterator yielding each `SourceMapping`.
   */
  readonly mappings: () => IterableIterator<SourceMapping>;
  /**
   * Returns the embedded `sourcesContent` entry for `source`, matching either
   * the raw entry in `sources` or its `sourceRoot`-resolved path.
   *
   * @param source Original source path to look up.
   * @returns Embedded source text, or `null` when unavailable.
   */
  readonly sourceContentFor: (source: string) => string | null;
  /**
   * Rewrites JavaScript stack frames in `stackTrace` using this
   * source map, preserving error headers, native frames, and unmapped lines
   * verbatim.
   *
   * @param stackTrace Raw stack trace text to symbolicate.
   * @returns Symbolicated stack trace text.
   */
  readonly symbolicateStackTrace: (stackTrace: string) => string;
}

/**
 * Accepted input forms for `parse()` and `symbolicateStackTrace()`: a JSON
 * string, UTF-8 encoded JSON bytes, or a pre-parsed `RawSourceMap` object.
 *
 * @example
 * ```ts
 * import type { SourceMapInput } from "ttunlov:toolchain/sourcemap";
 * import { parse } from "ttunlov:toolchain/sourcemap";
 *
 * const input: SourceMapInput = new TextEncoder().encode(
 *   JSON.stringify({ version: 3, sources: ["src/mod.ts"], names: [], mappings: "AAAA" }),
 * );
 * const map = parse(input);
 * console.log(map.lookup(1, 1));
 * ```
 */
export type SourceMapInput = string | Readonly<Uint8Array> | RawSourceMap;

/**
 * Configuration options for `createSourceMapBuilder()`.
 *
 * @example
 * ```ts
 * import type { SourceMapBuilderOptions } from "ttunlov:toolchain/sourcemap";
 * import { createSourceMapBuilder } from "ttunlov:toolchain/sourcemap";
 *
 * const options: SourceMapBuilderOptions = {
 *   file: "bundle.js",
 *   sourceRoot: "src",
 * };
 * const builder = createSourceMapBuilder(options);
 * console.log(builder.toRawSourceMap().file);
 * ```
 */
export interface SourceMapBuilderOptions {
  /** Optional filename of the generated output artifact. */
  readonly file?: string;
  /** Optional prefix prepended to relative entries in `sources`. */
  readonly sourceRoot?: string;
}

/**
 * Mutable Source Map v3 builder returned by `createSourceMapBuilder()`.
 *
 * @example
 * ```ts
 * import type { SourceMapBuilder } from "ttunlov:toolchain/sourcemap";
 * import { createSourceMapBuilder } from "ttunlov:toolchain/sourcemap";
 *
 * const builder: SourceMapBuilder = createSourceMapBuilder({ file: "bundle.js" });
 * builder.addMapping({
 *   generatedLine: 1,
 *   generatedColumn: 1,
 *   source: "src/mod.ts",
 *   originalLine: 1,
 *   originalColumn: 1,
 *   name: "main",
 * });
 * console.log(builder.toString());
 * ```
 */
export interface SourceMapBuilder {
  /**
   * Appends a decoded mapping segment using 1-based line and column numbers.
   *
   * @param mapping Mapping segment to record.
   * @throws `SourceMapError` If any line or column is not a positive integer or a mapped segment omits `originalLine` or `originalColumn`.
   */
  readonly addMapping: (mapping: SourceMapping) => void;
  /**
   * Associates inline source text with a source path in `sourcesContent`.
   *
   * @param source Original source path.
   * @param content Inline source text, or `null` to clear it.
   */
  readonly setSourceContent: (source: string, content: string | null) => void;
  /**
   * Serializes the accumulated mappings into a plain `RawSourceMap` object.
   *
   * @returns Encoded `RawSourceMap` payload.
   */
  readonly toRawSourceMap: () => RawSourceMap;
  /**
   * Finalizes the accumulated mappings into a read-only `SourceMap` handle.
   *
   * @returns Read-only `SourceMap` ready for lookup or symbolication.
   */
  readonly toSourceMap: () => SourceMap;
  /**
   * Serializes the accumulated mappings into a Source Map v3 JSON string.
   *
   * @returns JSON-encoded Source Map v3 string.
   */
  readonly toString: () => string;
}

export interface DecodedSegment {
  readonly generatedColumn: number;
  readonly nameIndex: number;
  readonly originalColumn: number;
  readonly originalLine: number;
  readonly sourceIndex: number;
}

export const NO_INDEX: number = -1;
export const SOURCE_MAP_BRAND: unique symbol = Symbol("ttunlov.toolchain.SourceMap");

export interface BrandedSourceMap extends SourceMap {
  readonly [SOURCE_MAP_BRAND]: true;
}

export function isParsedSourceMap(candidate: SourceMapInput | SourceMap): candidate is SourceMap {
  return typeof candidate === "object" && candidate !== null && SOURCE_MAP_BRAND in candidate;
}
