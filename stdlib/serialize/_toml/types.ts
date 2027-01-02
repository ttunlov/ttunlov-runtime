/**
 * Shared parser state, stringify context, and constants for TOML serialization.
 *
 * @module ttunlov:serialize/_toml/types
 * @internal
 */
import type { JSONReplacerFunction } from "ttunlov:serialize/types";

export type TableKind = "root" | "explicit" | "implicit" | "dotted" | "inline";
export type ArrayKind = "static" | "tables";
export type TomlRecord = Record<string, unknown>;

export interface ParserState {
  readonly source: string;
  readonly length: number;
  position: number;
  readonly tableKinds: WeakMap<object, TableKind>;
  readonly arrayKinds: WeakMap<unknown[], ArrayKind>;
}

export interface StringifyContext {
  readonly ancestors: Set<object>;
  readonly allowedKeys: ReadonlySet<string> | undefined;
  readonly replacerFunction: JSONReplacerFunction | undefined;
}

export const BARE_KEY_PATTERN: RegExp = /^[A-Za-z0-9_-]+$/u;
export const MAXIMUM_INDENT_LENGTH: number = 10;
export const MAXIMUM_UNICODE_CODE_POINT: number = 0x10ffff;
export const SURROGATE_START: number = 0xd800;
export const SURROGATE_END: number = 0xdfff;
