/**
 * Block and flow collection parsers for YAML documents.
 *
 * @module
 * @internal
 */
import type { ParserState } from "ttunlov:serialize/_yaml/types";
import {
  consumeOptionalNewline,
  consumeSpacesForIndent,
  createSyntaxError,
  currentColumn,
  isEndOfDocumentAhead,
  isExplicitKeyIndicatorHere,
  isFlowWhitespace,
  isSequenceIndicatorHere,
  isValueIndicatorHere,
  isWhitespaceOrEnd,
  measureCurrentLineIndent,
  peekChar,
  skipBlankAndCommentLines,
  skipFlowWhitespaceAndComments,
  skipOptionalSpacesAndComment,
  skipSpacesAndTabs,
} from "ttunlov:serialize/_yaml/cursor";
import {
  applyCoreTagToScalar,
  parseNodeProperties,
  registerAnchorIfPresent,
  resolveAlias,
  validateCollectionTag,
} from "ttunlov:serialize/_yaml/properties";
import {
  parseBlockPlainScalar,
  parseBlockScalar,
  parseDoubleQuotedScalar,
  parseFlowPlainScalar,
  parseSingleQuotedScalar,
} from "ttunlov:serialize/_yaml/scalars";
import { FLOW_INDICATOR_CHARS, MERGE_KEY_NAME } from "ttunlov:serialize/_yaml/types";
import { defineOwnProperty } from "ttunlov:shared/values";

export function parseBlockNode(state: ParserState, indentLevel: number): unknown {
  skipBlankAndCommentLines(state);
  if (isEndOfDocumentAhead(state)) {
    return null;
  }

  consumeSpacesForIndent(state, indentLevel);
  const properties = parseNodeProperties(state, false);
  const hasProperties = properties.anchorName !== undefined || properties.tagName !== undefined;

  if (hasProperties) {
    const nextCharacter = peekChar(state);
    if (nextCharacter === "" || nextCharacter === "\n" || nextCharacter === "#") {
      skipOptionalSpacesAndComment(state);
      consumeOptionalNewline(state);
      const nestedValue = parseIndentedNestedValue(state, indentLevel, false);
      return registerAnchorIfPresent(
        state,
        properties.anchorName,
        validateCollectionTag(state, nestedValue, properties.tagName),
      );
    }
  }

  const nextCharacter = peekChar(state);
  if (nextCharacter === "*") {
    const aliasedValue = resolveAlias(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(state, properties.anchorName, aliasedValue);
  }

  if (nextCharacter === "|" || nextCharacter === ">") {
    const blockScalar = parseBlockScalar(state, indentLevel);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, blockScalar, properties.tagName),
    );
  }

  if (isSequenceIndicatorHere(state)) {
    const sequence = parseBlockSequence(state, indentLevel);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, sequence, properties.tagName),
    );
  }

  if (isExplicitKeyIndicatorHere(state) || hasBlockMappingKeyAhead(state)) {
    const mapping = parseBlockMapping(state, indentLevel);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, mapping, properties.tagName),
    );
  }

  if (nextCharacter === "[") {
    const flowSequence = parseFlowSequence(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowSequence, properties.tagName),
    );
  }

  if (nextCharacter === "{") {
    const flowMapping = parseFlowMapping(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowMapping, properties.tagName),
    );
  }

  if (nextCharacter === '"') {
    const doubleQuoted = parseDoubleQuotedScalar(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, doubleQuoted, properties.tagName),
    );
  }

  if (nextCharacter === "'") {
    const singleQuoted = parseSingleQuotedScalar(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, singleQuoted, properties.tagName),
    );
  }

  const plainScalar = parseBlockPlainScalar(state, indentLevel);
  return registerAnchorIfPresent(
    state,
    properties.anchorName,
    applyCoreTagToScalar(state, plainScalar, properties.tagName),
  );
}

function parseIndentedNestedValue(
  state: ParserState,
  parentIndent: number,
  allowSameIndentSequence: boolean,
): unknown {
  skipBlankAndCommentLines(state);
  if (isEndOfDocumentAhead(state)) {
    return null;
  }

  const nextIndent = measureCurrentLineIndent(state);
  if (nextIndent > parentIndent) {
    return parseBlockNode(state, nextIndent);
  }
  if (allowSameIndentSequence && nextIndent === parentIndent) {
    const savedOffset = state.offset;
    consumeSpacesForIndent(state, nextIndent);
    const isSequence = isSequenceIndicatorHere(state);
    state.offset = savedOffset;
    if (isSequence) {
      return parseBlockNode(state, nextIndent);
    }
  }
  return null;
}

function parseBlockSequence(state: ParserState, sequenceIndent: number): unknown[] {
  const items: unknown[] = [];

  while (true) {
    skipBlankAndCommentLines(state);
    if (isEndOfDocumentAhead(state)) {
      break;
    }

    const lineStartOffset = state.offset;
    const isFirstItem = items.length === 0;
    const lineColumn = currentColumn(state);

    if (isFirstItem && lineColumn === sequenceIndent) {
      if (!isSequenceIndicatorHere(state)) {
        break;
      }
    } else {
      const lineIndent = measureCurrentLineIndent(state);
      if (lineIndent !== sequenceIndent) {
        state.offset = lineStartOffset;
        break;
      }
      consumeSpacesForIndent(state, sequenceIndent);
      if (!isSequenceIndicatorHere(state)) {
        state.offset = lineStartOffset;
        break;
      }
    }

    state.offset += 1;
    skipSpacesAndTabs(state);
    const entryColumn = currentColumn(state);
    const nextCharacter = peekChar(state);

    if (nextCharacter === "" || nextCharacter === "\n" || nextCharacter === "#") {
      skipOptionalSpacesAndComment(state);
      consumeOptionalNewline(state);
      items.push(parseIndentedNestedValue(state, sequenceIndent, false));
      continue;
    }

    items.push(parseInlineBlockValue(state, entryColumn, sequenceIndent));
  }

  return items;
}

function parseInlineBlockValue(
  state: ParserState,
  entryColumn: number,
  parentIndent: number,
): unknown {
  const properties = parseNodeProperties(state, false);
  const hasProperties = properties.anchorName !== undefined || properties.tagName !== undefined;
  const nextCharacter = peekChar(state);

  if (hasProperties && (nextCharacter === "" || nextCharacter === "\n" || nextCharacter === "#")) {
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    const nestedValue = parseIndentedNestedValue(state, parentIndent, false);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, nestedValue, properties.tagName),
    );
  }

  if (nextCharacter === "*") {
    const aliasedValue = resolveAlias(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(state, properties.anchorName, aliasedValue);
  }

  if (nextCharacter === "|" || nextCharacter === ">") {
    const blockScalar = parseBlockScalar(state, parentIndent);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, blockScalar, properties.tagName),
    );
  }

  if (isSequenceIndicatorHere(state)) {
    const sequence = parseBlockSequence(state, entryColumn);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, sequence, properties.tagName),
    );
  }

  if (isExplicitKeyIndicatorHere(state) || hasBlockMappingKeyAhead(state)) {
    const mapping = parseBlockMapping(state, entryColumn);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, mapping, properties.tagName),
    );
  }

  if (nextCharacter === "[") {
    const flowSequence = parseFlowSequence(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowSequence, properties.tagName),
    );
  }

  if (nextCharacter === "{") {
    const flowMapping = parseFlowMapping(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowMapping, properties.tagName),
    );
  }

  if (nextCharacter === '"') {
    const doubleQuoted = parseDoubleQuotedScalar(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, doubleQuoted, properties.tagName),
    );
  }

  if (nextCharacter === "'") {
    const singleQuoted = parseSingleQuotedScalar(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, singleQuoted, properties.tagName),
    );
  }

  const plainScalar = parseBlockPlainScalar(state, parentIndent);
  return registerAnchorIfPresent(
    state,
    properties.anchorName,
    applyCoreTagToScalar(state, plainScalar, properties.tagName),
  );
}

function parseBlockMapping(state: ParserState, mappingIndent: number): Record<string, unknown> {
  const mapping: Record<string, unknown> = {};
  const explicitKeys = new Set<string>();
  const pendingMerges: unknown[] = [];
  let isFirstEntry = true;

  while (true) {
    skipBlankAndCommentLines(state);
    if (isEndOfDocumentAhead(state)) {
      break;
    }

    const lineStartOffset = state.offset;
    const lineColumn = currentColumn(state);

    if (isFirstEntry && lineColumn === mappingIndent) {
      isFirstEntry = false;
    } else {
      const lineIndent = measureCurrentLineIndent(state);
      if (lineIndent !== mappingIndent) {
        state.offset = lineStartOffset;
        break;
      }
      consumeSpacesForIndent(state, mappingIndent);
      isFirstEntry = false;
    }

    let keyText: string;
    let isMergeCandidate = false;
    let parsedValue: unknown;

    if (isExplicitKeyIndicatorHere(state)) {
      state.offset += 1;
      skipSpacesAndTabs(state);
      const keyNext = peekChar(state);
      let keyValue: unknown;
      if (keyNext === "" || keyNext === "\n" || keyNext === "#") {
        skipOptionalSpacesAndComment(state);
        consumeOptionalNewline(state);
        keyValue = parseIndentedNestedValue(state, mappingIndent, false);
      } else {
        keyValue = parseInlineBlockValue(state, currentColumn(state), mappingIndent);
      }
      keyText = String(keyValue);
      skipBlankAndCommentLines(state);
      const valueLineStart = state.offset;
      const valueIndent = isEndOfDocumentAhead(state) ? -1 : measureCurrentLineIndent(state);
      if (valueIndent === mappingIndent) {
        consumeSpacesForIndent(state, mappingIndent);
        if (isValueIndicatorHere(state)) {
          state.offset += 1;
          parsedValue = parseBlockMappingValue(state, mappingIndent);
        } else {
          state.offset = valueLineStart;
          parsedValue = null;
        }
      } else {
        state.offset = valueLineStart;
        parsedValue = null;
      }
    } else {
      const keyInfo = parseBlockMappingKey(state);
      if (keyInfo === undefined) {
        state.offset = lineStartOffset;
        break;
      }
      keyText = keyInfo.keyText;
      isMergeCandidate = keyInfo.isMergeCandidate;
      skipSpacesAndTabs(state);
      if (!isValueIndicatorHere(state)) {
        throw createSyntaxError(state, "Expected ':' after mapping key");
      }
      state.offset += 1;
      parsedValue = parseBlockMappingValue(state, mappingIndent);
    }

    if (isMergeCandidate && keyText === MERGE_KEY_NAME) {
      pendingMerges.push(parsedValue);
      continue;
    }
    explicitKeys.add(keyText);
    defineOwnProperty(mapping, keyText, parsedValue);
  }

  for (let mergeIndex = 0; mergeIndex < pendingMerges.length; mergeIndex += 1) {
    applyMergeEntry(state, mapping, explicitKeys, pendingMerges[mergeIndex]);
  }

  return mapping;
}

function parseBlockMappingKey(
  state: ParserState,
): { readonly keyText: string; readonly isMergeCandidate: boolean } | undefined {
  const properties = parseNodeProperties(state, false);
  const nextCharacter = peekChar(state);

  if (nextCharacter === '"') {
    const scalar = parseDoubleQuotedScalar(state);
    const resolved = applyCoreTagToScalar(state, scalar, properties.tagName);
    registerAnchorIfPresent(state, properties.anchorName, resolved);
    return { keyText: String(resolved), isMergeCandidate: false };
  }

  if (nextCharacter === "'") {
    const scalar = parseSingleQuotedScalar(state);
    const resolved = applyCoreTagToScalar(state, scalar, properties.tagName);
    registerAnchorIfPresent(state, properties.anchorName, resolved);
    return { keyText: String(resolved), isMergeCandidate: false };
  }

  if (nextCharacter === "" || nextCharacter === "\n" || nextCharacter === "#") {
    return undefined;
  }

  const startOffset = state.offset;
  let cursor = state.offset;
  while (cursor < state.source.length) {
    const character = state.source.charAt(cursor);
    if (character === "\n") {
      return undefined;
    }
    if (character === ":" && isWhitespaceOrEnd(state.source.charAt(cursor + 1))) {
      const rawKey = state.source.slice(startOffset, cursor).trimEnd();
      if (rawKey.length === 0 && properties.tagName === undefined) {
        return undefined;
      }
      state.offset = cursor;
      const isMergeCandidate = properties.tagName === undefined && rawKey === MERGE_KEY_NAME;
      registerAnchorIfPresent(state, properties.anchorName, rawKey);
      return { keyText: rawKey, isMergeCandidate };
    }
    cursor += 1;
  }
  return undefined;
}

function hasBlockMappingKeyAhead(state: ParserState): boolean {
  let cursor = state.offset;
  if (cursor >= state.source.length) {
    return false;
  }
  const firstCharacter = state.source.charAt(cursor);
  if (
    firstCharacter === "#" ||
    firstCharacter === "\n" ||
    firstCharacter === "[" ||
    firstCharacter === "{"
  ) {
    return false;
  }
  if (firstCharacter === '"') {
    cursor += 1;
    while (cursor < state.source.length) {
      const character = state.source.charAt(cursor);
      if (character === "\\") {
        cursor += 2;
        continue;
      }
      if (character === '"') {
        cursor += 1;
        break;
      }
      cursor += 1;
    }
    while (
      cursor < state.source.length &&
      (state.source.charAt(cursor) === " " || state.source.charAt(cursor) === "\t")
    ) {
      cursor += 1;
    }
    return (
      state.source.charAt(cursor) === ":" && isWhitespaceOrEnd(state.source.charAt(cursor + 1))
    );
  }
  if (firstCharacter === "'") {
    cursor += 1;
    while (cursor < state.source.length) {
      const character = state.source.charAt(cursor);
      if (character === "'") {
        if (state.source.charAt(cursor + 1) === "'") {
          cursor += 2;
          continue;
        }
        cursor += 1;
        break;
      }
      cursor += 1;
    }
    while (
      cursor < state.source.length &&
      (state.source.charAt(cursor) === " " || state.source.charAt(cursor) === "\t")
    ) {
      cursor += 1;
    }
    return (
      state.source.charAt(cursor) === ":" && isWhitespaceOrEnd(state.source.charAt(cursor + 1))
    );
  }
  while (cursor < state.source.length) {
    const character = state.source.charAt(cursor);
    if (character === "\n") {
      return false;
    }
    if (
      character === "#" &&
      (cursor === state.offset ||
        state.source.charAt(cursor - 1) === " " ||
        state.source.charAt(cursor - 1) === "\t")
    ) {
      return false;
    }
    if (character === ":" && isWhitespaceOrEnd(state.source.charAt(cursor + 1))) {
      return true;
    }
    cursor += 1;
  }
  return false;
}

function parseBlockMappingValue(state: ParserState, mappingIndent: number): unknown {
  skipSpacesAndTabs(state);
  const properties = parseNodeProperties(state, false);
  const nextCharacter = peekChar(state);

  if (nextCharacter === "" || nextCharacter === "\n" || nextCharacter === "#") {
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    const nestedValue = parseIndentedNestedValue(state, mappingIndent, true);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, nestedValue, properties.tagName),
    );
  }

  if (nextCharacter === "*") {
    const aliasedValue = resolveAlias(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(state, properties.anchorName, aliasedValue);
  }

  if (nextCharacter === "|" || nextCharacter === ">") {
    const blockScalar = parseBlockScalar(state, mappingIndent);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, blockScalar, properties.tagName),
    );
  }

  if (nextCharacter === "[") {
    const flowSequence = parseFlowSequence(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowSequence, properties.tagName),
    );
  }

  if (nextCharacter === "{") {
    const flowMapping = parseFlowMapping(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowMapping, properties.tagName),
    );
  }

  if (nextCharacter === '"') {
    const doubleQuoted = parseDoubleQuotedScalar(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, doubleQuoted, properties.tagName),
    );
  }

  if (nextCharacter === "'") {
    const singleQuoted = parseSingleQuotedScalar(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, singleQuoted, properties.tagName),
    );
  }

  const plainScalar = parseBlockPlainScalar(state, mappingIndent);
  return registerAnchorIfPresent(
    state,
    properties.anchorName,
    applyCoreTagToScalar(state, plainScalar, properties.tagName),
  );
}

function isPlainRecord(candidate: unknown): candidate is Readonly<Record<string, unknown>> {
  return typeof candidate === "object" && candidate !== null && !Array.isArray(candidate);
}

function applyMergeEntry(
  state: ParserState,
  targetMapping: Record<string, unknown>,
  explicitKeys: ReadonlySet<string>,
  mergeValue: unknown,
): void {
  if (isPlainRecord(mergeValue)) {
    mergeRecordIntoMapping(targetMapping, explicitKeys, mergeValue);
    return;
  }
  if (Array.isArray(mergeValue)) {
    for (let index = 0; index < mergeValue.length; index += 1) {
      const entry = mergeValue[index];
      if (!isPlainRecord(entry)) {
        throw createSyntaxError(state, "YAML merge sequence entries must be mappings");
      }
      mergeRecordIntoMapping(targetMapping, explicitKeys, entry);
    }
    return;
  }
  throw createSyntaxError(state, "YAML merge key value must be a mapping or sequence of mappings");
}

function mergeRecordIntoMapping(
  targetMapping: Record<string, unknown>,
  explicitKeys: ReadonlySet<string>,
  sourceRecord: Readonly<Record<string, unknown>>,
): void {
  const keys = Object.keys(sourceRecord);
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
    const propertyKey = keys[keyIndex];
    if (propertyKey === undefined) {
      continue;
    }
    if (explicitKeys.has(propertyKey) || Object.hasOwn(targetMapping, propertyKey)) {
      continue;
    }
    defineOwnProperty(targetMapping, propertyKey, sourceRecord[propertyKey]);
  }
}

function parseFlowNode(state: ParserState): unknown {
  skipFlowWhitespaceAndComments(state);
  const properties = parseNodeProperties(state, true);
  const nextCharacter = peekChar(state);

  if (nextCharacter === "*") {
    const aliasedValue = resolveAlias(state);
    return registerAnchorIfPresent(state, properties.anchorName, aliasedValue);
  }
  if (nextCharacter === "[") {
    const flowSequence = parseFlowSequence(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowSequence, properties.tagName),
    );
  }
  if (nextCharacter === "{") {
    const flowMapping = parseFlowMapping(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, flowMapping, properties.tagName),
    );
  }
  if (nextCharacter === '"') {
    const doubleQuoted = parseDoubleQuotedScalar(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, doubleQuoted, properties.tagName),
    );
  }
  if (nextCharacter === "'") {
    const singleQuoted = parseSingleQuotedScalar(state);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      applyCoreTagToScalar(state, singleQuoted, properties.tagName),
    );
  }
  if (nextCharacter === "," || nextCharacter === "]" || nextCharacter === "}") {
    if (properties.anchorName !== undefined || properties.tagName !== undefined) {
      return registerAnchorIfPresent(
        state,
        properties.anchorName,
        applyCoreTagToScalar(state, { text: "", style: "plain" }, properties.tagName),
      );
    }
    return null;
  }

  const plainScalar = parseFlowPlainScalar(state);
  return registerAnchorIfPresent(
    state,
    properties.anchorName,
    applyCoreTagToScalar(state, plainScalar, properties.tagName),
  );
}

function parseFlowSequence(state: ParserState): unknown[] {
  state.offset += 1;
  const items: unknown[] = [];

  while (true) {
    skipFlowWhitespaceAndComments(state);
    if (state.offset >= state.source.length) {
      throw createSyntaxError(state, "Unclosed flow sequence");
    }
    if (peekChar(state) === "]") {
      state.offset += 1;
      return items;
    }

    items.push(parseFlowNode(state));
    skipFlowWhitespaceAndComments(state);

    const separator = peekChar(state);
    if (separator === ",") {
      state.offset += 1;
      continue;
    }
    if (separator === "]") {
      state.offset += 1;
      return items;
    }
    throw createSyntaxError(state, "Expected ',' or ']' in flow sequence");
  }
}

function parseFlowMapping(state: ParserState): Record<string, unknown> {
  state.offset += 1;
  const mapping: Record<string, unknown> = {};
  const explicitKeys = new Set<string>();
  const pendingMerges: unknown[] = [];

  while (true) {
    skipFlowWhitespaceAndComments(state);
    if (state.offset >= state.source.length) {
      throw createSyntaxError(state, "Unclosed flow mapping");
    }
    if (peekChar(state) === "}") {
      state.offset += 1;
      for (let mergeIndex = 0; mergeIndex < pendingMerges.length; mergeIndex += 1) {
        applyMergeEntry(state, mapping, explicitKeys, pendingMerges[mergeIndex]);
      }
      return mapping;
    }

    if (isExplicitKeyIndicatorHere(state)) {
      state.offset += 1;
      skipFlowWhitespaceAndComments(state);
    }

    const keyInfo = parseFlowMappingKey(state);
    skipFlowWhitespaceAndComments(state);

    let entryValue: unknown = null;
    if (peekChar(state) === ":") {
      state.offset += 1;
      skipFlowWhitespaceAndComments(state);
      const nextCharacter = peekChar(state);
      if (nextCharacter !== "," && nextCharacter !== "}") {
        entryValue = parseFlowNode(state);
      }
    } else if (peekChar(state) !== "," && peekChar(state) !== "}") {
      throw createSyntaxError(state, "Expected ':' in flow mapping");
    }

    if (keyInfo.isMergeCandidate && keyInfo.keyText === MERGE_KEY_NAME) {
      pendingMerges.push(entryValue);
    } else {
      explicitKeys.add(keyInfo.keyText);
      defineOwnProperty(mapping, keyInfo.keyText, entryValue);
    }

    skipFlowWhitespaceAndComments(state);
    const separator = peekChar(state);
    if (separator === ",") {
      state.offset += 1;
      continue;
    }
    if (separator === "}") {
      state.offset += 1;
      for (let mergeIndex = 0; mergeIndex < pendingMerges.length; mergeIndex += 1) {
        applyMergeEntry(state, mapping, explicitKeys, pendingMerges[mergeIndex]);
      }
      return mapping;
    }
    throw createSyntaxError(state, "Expected ',' or '}' in flow mapping");
  }
}

function parseFlowMappingKey(state: ParserState): {
  readonly keyText: string;
  readonly isMergeCandidate: boolean;
} {
  const properties = parseNodeProperties(state, true);
  const nextCharacter = peekChar(state);

  if (nextCharacter === '"') {
    const scalar = parseDoubleQuotedScalar(state);
    const resolved = applyCoreTagToScalar(state, scalar, properties.tagName);
    registerAnchorIfPresent(state, properties.anchorName, resolved);
    return { keyText: String(resolved), isMergeCandidate: false };
  }
  if (nextCharacter === "'") {
    const scalar = parseSingleQuotedScalar(state);
    const resolved = applyCoreTagToScalar(state, scalar, properties.tagName);
    registerAnchorIfPresent(state, properties.anchorName, resolved);
    return { keyText: String(resolved), isMergeCandidate: false };
  }

  const startOffset = state.offset;
  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (FLOW_INDICATOR_CHARS.has(character)) {
      break;
    }
    if (
      character === ":" &&
      (isFlowWhitespace(peekChar(state, 1)) ||
        FLOW_INDICATOR_CHARS.has(peekChar(state, 1)) ||
        peekChar(state, 1) === "")
    ) {
      break;
    }
    if (
      character === "#" &&
      state.offset > startOffset &&
      isFlowWhitespace(state.source.charAt(state.offset - 1))
    ) {
      break;
    }
    state.offset += 1;
  }
  const rawKey = state.source.slice(startOffset, state.offset).trim();
  const isMergeCandidate = properties.tagName === undefined && rawKey === MERGE_KEY_NAME;
  registerAnchorIfPresent(state, properties.anchorName, rawKey);
  return { keyText: rawKey, isMergeCandidate };
}
