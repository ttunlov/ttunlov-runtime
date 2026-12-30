/**
 * Flow collection parsers and merge key helpers for YAML documents.
 *
 * @module
 * @internal
 */
import type { ParserState } from "ttunlov:serialize/_yaml/types";
import {
  createSyntaxError,
  isExplicitKeyIndicatorHere,
  isFlowWhitespace,
  peekChar,
  skipFlowWhitespaceAndComments,
} from "ttunlov:serialize/_yaml/cursor";
import {
  applyCoreTagToScalar,
  parseNodeProperties,
  registerAnchorIfPresent,
  resolveAlias,
  validateCollectionTag,
} from "ttunlov:serialize/_yaml/properties";
import {
  parseDoubleQuotedScalar,
  parseFlowPlainScalar,
  parseSingleQuotedScalar,
} from "ttunlov:serialize/_yaml/scalars";
import { FLOW_INDICATOR_CHARS, MERGE_KEY_NAME } from "ttunlov:serialize/_yaml/types";
import { defineOwnProperty, isPlainRecord } from "ttunlov:shared/values";

export function applyMergeEntry(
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

export function parseFlowNode(state: ParserState): unknown {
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

export function parseFlowSequence(state: ParserState): unknown[] {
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

export function parseFlowMapping(state: ParserState): Record<string, unknown> {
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
