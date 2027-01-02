/**
 * Key path, table header, array, inline table, and value parsers for TOML documents.
 *
 * @module ttunlov:serialize/_toml/parser
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { ArrayKind, ParserState, TableKind, TomlRecord } from "ttunlov:serialize/_toml/types";
import type { Reviver } from "ttunlov:serialize/types";
import {
  consumeNewline,
  createSyntaxError,
  expectLineEnd,
  isAsciiDigit,
  isBareKeyCharacter,
  isNewlineStart,
  isValueTerminator,
  skipComment,
  skipHorizontalWhitespace,
  skipWhitespaceAndComments,
} from "ttunlov:serialize/_toml/cursor";
import { parseNumberOrDateTime } from "ttunlov:serialize/_toml/scalars";
import {
  parseBasicString,
  parseLiteralString,
  parseMultilineBasicString,
  parseMultilineLiteralString,
} from "ttunlov:serialize/_toml/strings";
import { walkReviver } from "ttunlov:serialize/values";
import { defineOwnProperty } from "ttunlov:shared/values";

/**
 * Parses a TOML string into a JavaScript object.
 *
 * TOML datetimes are returned as standard date-time strings and can be
 * converted to `Temporal` values with `reviver`.
 *
 * @param text TOML document string to parse.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @returns Parsed JavaScript value.
 * @throws `SyntaxError` When `text` is not valid TOML.
 *
 * @example
 * ```ts
 * import * as TOML from "ttunlov:serialize/toml";
 *
 * interface AppConfig {
 *   readonly host: string;
 *   readonly port: number;
 * }
 *
 * const raw = 'host = "127.0.0.1"\nport = 8080\n';
 * const parsed = TOML.parse(raw) as AppConfig;
 * console.log(`${parsed.host}:${parsed.port}`);
 * ```
 */
export function parse(text: string, reviver?: Reviver): unknown {
  const source = text;
  const rootTable: TomlRecord = {};
  const state: ParserState = {
    source,
    length: source.length,
    position: 0,
    tableKinds: new WeakMap<object, TableKind>(),
    arrayKinds: new WeakMap<unknown[], ArrayKind>(),
  };
  state.tableKinds.set(rootTable, "root");

  let currentTable: TomlRecord = rootTable;

  while (state.position < state.length) {
    skipHorizontalWhitespace(state);
    if (state.position >= state.length) {
      break;
    }

    const character = source.charCodeAt(state.position);
    if (isNewlineStart(state)) {
      consumeNewline(state);
      continue;
    }
    if (character === 0x23 /* # */) {
      skipComment(state);
      continue;
    }
    if (character === 0x5b /* [ */) {
      currentTable = parseTableHeader(state, rootTable);
      skipHorizontalWhitespace(state);
      if (state.position < state.length && source.charCodeAt(state.position) === 0x23 /* # */) {
        skipComment(state);
      }
      expectLineEnd(state, "Expected newline or end of input after table header");
      continue;
    }

    parseKeyValuePair(state, currentTable, false);
    skipHorizontalWhitespace(state);
    if (state.position < state.length && source.charCodeAt(state.position) === 0x23 /* # */) {
      skipComment(state);
    }
    expectLineEnd(state, "Expected newline or end of input after key-value pair");
  }

  return typeof reviver === "function" ? walkReviver(rootTable, reviver) : rootTable;
}

export function parseTableHeader(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor and table metadata in place
  state: ParserState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates parsed TOML table entries in place
  rootTable: TomlRecord,
): TomlRecord {
  state.position += 1; // consume '['
  const isArrayOfTables =
    state.position < state.length && state.source.charCodeAt(state.position) === 0x5b; /* [ */
  if (isArrayOfTables) {
    state.position += 1;
  }

  const keyPath = parseKeyPath(state);
  if (isArrayOfTables) {
    if (
      state.source.charCodeAt(state.position) !== 0x5d ||
      state.source.charCodeAt(state.position + 1) !== 0x5d
    ) {
      throw createSyntaxError(state, "Expected closing ']]' for array of tables header");
    }
    state.position += 2;
    return enterArrayOfTables(state, rootTable, keyPath);
  }

  if (state.source.charCodeAt(state.position) !== 0x5d) {
    throw createSyntaxError(state, "Expected closing ']' for table header");
  }
  state.position += 1;
  return enterStandardTable(state, rootTable, keyPath);
}

export function parseKeyValuePair(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor and table metadata in place
  state: ParserState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates parsed TOML table entries in place
  targetTable: TomlRecord,
  isInline: boolean,
): void {
  const keyPath = parseKeyPath(state);
  if (state.position >= state.length || state.source.charCodeAt(state.position) !== 0x3d /* = */) {
    throw createSyntaxError(state, "Expected '=' after key");
  }
  state.position += 1;
  skipHorizontalWhitespace(state);
  const parsedValue = parseValue(state);

  let destinationTable = targetTable;
  for (let index = 0; index < keyPath.length - 1; index += 1) {
    const segment = keyPath[index] ?? "";
    if (!Object.hasOwn(destinationTable, segment)) {
      const subTable: TomlRecord = {};
      state.tableKinds.set(subTable, "dotted");
      defineOwnProperty(destinationTable, segment, subTable);
      destinationTable = subTable;
      continue;
    }

    const existing = destinationTable[segment];
    if (!isRecordObject(existing)) {
      throw createSyntaxError(state, `Cannot extend non-table key '${segment}' with dotted key`);
    }
    const existingKind = state.tableKinds.get(existing);
    if (existingKind === "inline") {
      throw createSyntaxError(state, `Cannot extend inline table '${segment}'`);
    }
    if (!isInline && existingKind === "explicit") {
      throw createSyntaxError(state, `Cannot extend explicitly defined table '${segment}'`);
    }
    destinationTable = existing;
  }

  const finalSegment = keyPath.at(-1) ?? "";
  if (Object.hasOwn(destinationTable, finalSegment)) {
    throw createSyntaxError(state, `Duplicate key '${finalSegment}'`);
  }
  defineOwnProperty(destinationTable, finalSegment, parsedValue);
}

function parseKeyPath(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string[] {
  const segments: string[] = [];
  while (true) {
    skipHorizontalWhitespace(state);
    segments.push(parseSimpleKey(state));
    skipHorizontalWhitespace(state);
    if (state.position < state.length && state.source.charCodeAt(state.position) === 0x2e /* . */) {
      state.position += 1;
      continue;
    }
    break;
  }
  return segments;
}

function parseSimpleKey(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor in place
  state: ParserState,
): string {
  if (state.position >= state.length) {
    throw createSyntaxError(state, "Expected key");
  }
  const characterCode = state.source.charCodeAt(state.position);
  if (characterCode === 0x22 /* " */) {
    if (
      state.source.charCodeAt(state.position + 1) === 0x22 &&
      state.source.charCodeAt(state.position + 2) === 0x22
    ) {
      throw createSyntaxError(state, "Multiline basic strings cannot be used as keys");
    }
    return parseBasicString(state);
  }
  if (characterCode === 0x27 /* ' */) {
    if (
      state.source.charCodeAt(state.position + 1) === 0x27 &&
      state.source.charCodeAt(state.position + 2) === 0x27
    ) {
      throw createSyntaxError(state, "Multiline literal strings cannot be used as keys");
    }
    return parseLiteralString(state);
  }
  const start = state.position;
  while (
    state.position < state.length &&
    isBareKeyCharacter(state.source.charCodeAt(state.position))
  ) {
    state.position += 1;
  }
  if (state.position === start) {
    throw createSyntaxError(state, "Expected bare or quoted key");
  }
  return state.source.slice(start, state.position);
}

function enterStandardTable(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates TOML table metadata in place
  state: ParserState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates parsed TOML table entries in place
  rootTable: TomlRecord,
  keyPath: readonly string[],
): TomlRecord {
  let targetTable = rootTable;
  for (let index = 0; index < keyPath.length - 1; index += 1) {
    const segment = keyPath[index] ?? "";
    targetTable = descendHeaderSegment(state, targetTable, segment);
  }

  const finalSegment = keyPath.at(-1) ?? "";
  if (Object.hasOwn(targetTable, finalSegment)) {
    const existing = targetTable[finalSegment];
    if (Array.isArray(existing)) {
      throw createSyntaxError(state, `Cannot redefine array '${finalSegment}' as a table`);
    }
    if (!isRecordObject(existing)) {
      throw createSyntaxError(state, `Cannot redefine key '${finalSegment}' as a table`);
    }
    const existingKind = state.tableKinds.get(existing);
    if (existingKind === "explicit") {
      throw createSyntaxError(state, `Duplicate table definition '${finalSegment}'`);
    }
    if (existingKind === "dotted") {
      throw createSyntaxError(
        state,
        `Cannot redefine table '${finalSegment}' that was already defined via dotted keys`,
      );
    }
    if (existingKind === "inline") {
      throw createSyntaxError(state, `Cannot extend inline table '${finalSegment}'`);
    }
    state.tableKinds.set(existing, "explicit");
    return existing;
  }

  const newTable: TomlRecord = {};
  state.tableKinds.set(newTable, "explicit");
  defineOwnProperty(targetTable, finalSegment, newTable);
  return newTable;
}

function enterArrayOfTables(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates TOML table and array metadata in place
  state: ParserState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates parsed TOML table entries in place
  rootTable: TomlRecord,
  keyPath: readonly string[],
): TomlRecord {
  let targetTable = rootTable;
  for (let index = 0; index < keyPath.length - 1; index += 1) {
    const segment = keyPath[index] ?? "";
    targetTable = descendHeaderSegment(state, targetTable, segment);
  }

  const finalSegment = keyPath.at(-1) ?? "";
  let tableArray: TomlRecord[];
  if (Object.hasOwn(targetTable, finalSegment)) {
    const existing = targetTable[finalSegment];
    if (!Array.isArray(existing) || state.arrayKinds.get(existing) !== "tables") {
      throw createSyntaxError(state, `Cannot redefine '${finalSegment}' as an array of tables`);
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- arrayKinds === "tables" guarantees elements are TomlRecord entries created by this parser
    tableArray = existing as TomlRecord[];
  } else {
    tableArray = [];
    state.arrayKinds.set(tableArray, "tables");
    defineOwnProperty(targetTable, finalSegment, tableArray);
  }

  const elementTable: TomlRecord = {};
  state.tableKinds.set(elementTable, "explicit");
  tableArray.push(elementTable);
  return elementTable;
}

function descendHeaderSegment(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates TOML table metadata in place
  state: ParserState,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- creates implicit TOML subtables in place
  parentTable: TomlRecord,
  segment: string,
): TomlRecord {
  if (!Object.hasOwn(parentTable, segment)) {
    const implicitTable: TomlRecord = {};
    state.tableKinds.set(implicitTable, "implicit");
    defineOwnProperty(parentTable, segment, implicitTable);
    return implicitTable;
  }

  const existing = parentTable[segment];
  if (Array.isArray(existing)) {
    if (state.arrayKinds.get(existing) !== "tables" || existing.length === 0) {
      throw createSyntaxError(state, `Cannot traverse into static array '${segment}'`);
    }
    const lastElement: unknown = existing.at(-1);
    if (!isRecordObject(lastElement)) {
      throw createSyntaxError(state, `Cannot traverse into non-table element in '${segment}'`);
    }
    return lastElement;
  }
  if (!isRecordObject(existing)) {
    throw createSyntaxError(state, `Cannot traverse into non-table key '${segment}'`);
  }
  if (state.tableKinds.get(existing) === "inline") {
    throw createSyntaxError(state, `Cannot extend inline table '${segment}'`);
  }
  return existing;
}

function parseValue(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor and metadata in place
  state: ParserState,
): unknown {
  if (state.position >= state.length) {
    throw createSyntaxError(state, "Expected value");
  }

  const characterCode = state.source.charCodeAt(state.position);
  if (characterCode === 0x22 /* " */) {
    if (
      state.source.charCodeAt(state.position + 1) === 0x22 &&
      state.source.charCodeAt(state.position + 2) === 0x22
    ) {
      return parseMultilineBasicString(state);
    }
    return parseBasicString(state);
  }
  if (characterCode === 0x27 /* ' */) {
    if (
      state.source.charCodeAt(state.position + 1) === 0x27 &&
      state.source.charCodeAt(state.position + 2) === 0x27
    ) {
      return parseMultilineLiteralString(state);
    }
    return parseLiteralString(state);
  }
  if (characterCode === 0x5b /* [ */) {
    return parseArray(state);
  }
  if (characterCode === 0x7b /* { */) {
    return parseInlineTable(state);
  }
  if (characterCode === 0x74 /* t */) {
    if (state.source.startsWith("true", state.position)) {
      state.position += 4;
      if (isValueTerminator(state)) {
        return true;
      }
    }
    throw createSyntaxError(state, "Invalid boolean or value");
  }
  if (characterCode === 0x66 /* f */) {
    if (state.source.startsWith("false", state.position)) {
      state.position += 5;
      if (isValueTerminator(state)) {
        return false;
      }
    }
    throw createSyntaxError(state, "Invalid boolean or value");
  }
  if (
    characterCode === 0x69 /* i */ ||
    characterCode === 0x6e /* n */ ||
    characterCode === 0x2b /* + */ ||
    characterCode === 0x2d /* - */ ||
    isAsciiDigit(characterCode)
  ) {
    return parseNumberOrDateTime(state);
  }

  throw createSyntaxError(state, "Unexpected character while parsing value");
}

function parseArray(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor and array metadata in place
  state: ParserState,
): unknown[] {
  state.position += 1; // consume '['
  const elements: unknown[] = [];
  state.arrayKinds.set(elements, "static");

  while (true) {
    skipWhitespaceAndComments(state);
    if (state.position >= state.length) {
      throw createSyntaxError(state, "Unterminated array");
    }
    if (state.source.charCodeAt(state.position) === 0x5d /* ] */) {
      state.position += 1;
      return elements;
    }

    elements.push(parseValue(state));
    skipWhitespaceAndComments(state);
    if (state.position >= state.length) {
      throw createSyntaxError(state, "Unterminated array");
    }

    const separatorCode = state.source.charCodeAt(state.position);
    if (separatorCode === 0x2c /* , */) {
      state.position += 1;
      continue;
    }
    if (separatorCode === 0x5d /* ] */) {
      state.position += 1;
      return elements;
    }
    throw createSyntaxError(state, "Expected ',' or ']' in array");
  }
}

function parseInlineTable(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances TOML parser cursor and table metadata in place
  state: ParserState,
): TomlRecord {
  state.position += 1; // consume '{'
  const inlineTable: TomlRecord = {};
  state.tableKinds.set(inlineTable, "inline");

  skipHorizontalWhitespace(state);
  if (state.position < state.length && state.source.charCodeAt(state.position) === 0x7d /* } */) {
    state.position += 1;
    return inlineTable;
  }

  while (true) {
    skipHorizontalWhitespace(state);
    if (state.position >= state.length) {
      throw createSyntaxError(state, "Unterminated inline table");
    }
    if (isNewlineStart(state)) {
      throw createSyntaxError(state, "Newlines are not allowed inside inline tables");
    }
    parseKeyValuePair(state, inlineTable, true);
    skipHorizontalWhitespace(state);
    if (state.position >= state.length) {
      throw createSyntaxError(state, "Unterminated inline table");
    }
    const separatorCode = state.source.charCodeAt(state.position);
    if (separatorCode === 0x2c /* , */) {
      state.position += 1;
      skipHorizontalWhitespace(state);
      if (
        state.position < state.length &&
        state.source.charCodeAt(state.position) === 0x7d /* } */
      ) {
        throw createSyntaxError(state, "Trailing comma is not allowed in inline tables");
      }
      continue;
    }
    if (separatorCode === 0x7d /* } */) {
      state.position += 1;
      sealInlineTable(state, inlineTable);
      return inlineTable;
    }
    throw createSyntaxError(state, "Expected ',' or '}' in inline table");
  }
}

function sealInlineTable(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates TOML inline table metadata in place
  state: ParserState,
  table: Readonly<TomlRecord>,
): void {
  state.tableKinds.set(table, "inline");
  for (const key of Object.keys(table)) {
    const entry = table[key];
    if (isRecordObject(entry) && state.tableKinds.get(entry) === "dotted") {
      sealInlineTable(state, entry);
    }
  }
}

function isRecordObject(candidate: unknown): candidate is TomlRecord {
  return typeof candidate === "object" && candidate !== null && !Array.isArray(candidate);
}
