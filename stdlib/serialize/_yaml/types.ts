/**
 * Shared parser state, stringify context, and schema constants for YAML serialization.
 *
 * @module ttunlov:serialize/_yaml/types
 * @internal
 */
import type { JSONReplacerFunction } from "ttunlov:serialize/types";

export type ChompingMode = "strip" | "clip" | "keep";

export type ScalarStyle = "plain" | "single" | "double" | "literal" | "folded";

export interface NodeProperties {
  readonly anchorName: string | undefined;
  readonly tagName: string | undefined;
}

export interface ParsedScalar {
  readonly text: string;
  readonly style: ScalarStyle;
}

export interface ParserState {
  readonly source: string;
  offset: number;
  readonly anchors: Map<string, unknown>;
}

export interface StringifyContext {
  readonly activeAncestors: Set<object>;
  readonly propertyAllowlist: ReadonlySet<string> | undefined;
  readonly replacerFunction: JSONReplacerFunction | undefined;
}

export const INDENT_WIDTH: number = 2;
export const MERGE_KEY_NAME: string = "<<";

export const CORE_TAG_STRING: string = "!!str";
export const CORE_TAG_NULL: string = "!!null";
export const CORE_TAG_BOOL: string = "!!bool";
export const CORE_TAG_INT: string = "!!int";
export const CORE_TAG_FLOAT: string = "!!float";
export const CORE_TAG_SEQ: string = "!!seq";
export const CORE_TAG_MAP: string = "!!map";

export const UNSAFE_START_CHARS: ReadonlySet<string> = new Set([
  "-",
  "?",
  ":",
  ",",
  "[",
  "]",
  "{",
  "}",
  "#",
  "&",
  "*",
  "!",
  "|",
  ">",
  "'",
  '"',
  "%",
  "@",
  "`",
]);

export const FLOW_INDICATOR_CHARS: ReadonlySet<string> = new Set([",", "[", "]", "{", "}"]);
