/**
 * `ttunlov:toolchain/sourcemap`: Source Map v3 parsing, binary-search
 * position lookup, and stack-trace symbolication.
 *
 * @module
 */
export { chain, createSourceMapBuilder, shift } from "ttunlov:toolchain/_sourcemap/builder";
export { parse, symbolicateStackTrace } from "ttunlov:toolchain/_sourcemap/parser";
export type {
  RawSourceMap,
  SourceLocation,
  SourceMap,
  SourceMapBuilder,
  SourceMapBuilderOptions,
  SourceMapInput,
  SourceMapping,
} from "ttunlov:toolchain/_sourcemap/types";
export { SourceMapError } from "ttunlov:toolchain/_sourcemap/types";
