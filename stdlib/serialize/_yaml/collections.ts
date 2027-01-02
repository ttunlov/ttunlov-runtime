/**
 * Block collection parsers for YAML documents.
 *
 * @module ttunlov:serialize/_yaml/collections
 * @internal
 */
import type { NodeProperties, ParserState } from "ttunlov:serialize/_yaml/types";
import {
  consumeOptionalNewline,
  consumeSpacesForIndent,
  createSyntaxError,
  currentColumn,
  isEndOfDocumentAhead,
  isExplicitKeyIndicatorHere,
  isSequenceIndicatorHere,
  isValueIndicatorHere,
  isWhitespaceOrEnd,
  measureCurrentLineIndent,
  peekChar,
  skipBlankAndCommentLines,
  skipOptionalSpacesAndComment,
  skipSpacesAndTabs,
} from "ttunlov:serialize/_yaml/cursor";
import { applyMergeEntry, parseFlowMapping, parseFlowSequence } from "ttunlov:serialize/_yaml/flow";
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
  parseSingleQuotedScalar,
} from "ttunlov:serialize/_yaml/scalars";
import { MERGE_KEY_NAME } from "ttunlov:serialize/_yaml/types";
import { defineOwnProperty } from "ttunlov:shared/values";

export function parseBlockNode(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
  state: ParserState,
  indentLevel: number,
): unknown {
  skipBlankAndCommentLines(state);
  if (isEndOfDocumentAhead(state)) {
    return null;
  }

  consumeSpacesForIndent(state, indentLevel);
  const properties = parseNodeProperties(state, false);
  const hasProperties = properties.anchorName !== undefined || properties.tagName !== undefined;
  const nextCharacter = peekChar(state);

  if (hasProperties && (nextCharacter === "" || nextCharacter === "\n" || nextCharacter === "#")) {
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    const nestedValue = parseIndentedNestedValue(state, indentLevel, false);
    return registerAnchorIfPresent(
      state,
      properties.anchorName,
      validateCollectionTag(state, nestedValue, properties.tagName),
    );
  }

  if (nextCharacter === "*" || nextCharacter === "|" || nextCharacter === ">") {
    return parseBlockScalarOrFlowValue(state, properties, indentLevel);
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

  return parseBlockScalarOrFlowValue(state, properties, indentLevel);
}

function parseBlockScalarOrFlowValue(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
  state: ParserState,
  properties: NodeProperties,
  scalarIndent: number,
): unknown {
  const nextCharacter = peekChar(state);

  if (nextCharacter === "*") {
    const aliasedValue = resolveAlias(state);
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    return registerAnchorIfPresent(state, properties.anchorName, aliasedValue);
  }

  if (nextCharacter === "|" || nextCharacter === ">") {
    const blockScalar = parseBlockScalar(state, scalarIndent);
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

  const plainScalar = parseBlockPlainScalar(state, scalarIndent);
  return registerAnchorIfPresent(
    state,
    properties.anchorName,
    applyCoreTagToScalar(state, plainScalar, properties.tagName),
  );
}

function parseIndentedNestedValue(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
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

function parseBlockSequence(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
  state: ParserState,
  sequenceIndent: number,
): unknown[] {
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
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

  if (nextCharacter === "*" || nextCharacter === "|" || nextCharacter === ">") {
    return parseBlockScalarOrFlowValue(state, properties, parentIndent);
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

  return parseBlockScalarOrFlowValue(state, properties, parentIndent);
}

function parseBlockMapping(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
  state: ParserState,
  mappingIndent: number,
): Record<string, unknown> {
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

    if (!isFirstEntry || lineColumn !== mappingIndent) {
      const lineIndent = measureCurrentLineIndent(state);
      if (lineIndent !== mappingIndent) {
        state.offset = lineStartOffset;
        break;
      }
      consumeSpacesForIndent(state, mappingIndent);
    }
    isFirstEntry = false;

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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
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

function hasBlockMappingKeyAhead(state: Readonly<Pick<ParserState, "source" | "offset">>): boolean {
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

function parseBlockMappingValue(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor and anchor state in place
  state: ParserState,
  mappingIndent: number,
): unknown {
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

  return parseBlockScalarOrFlowValue(state, properties, mappingIndent);
}
