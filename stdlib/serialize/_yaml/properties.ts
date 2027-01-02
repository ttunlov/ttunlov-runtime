/**
 * Node property, anchor, alias, and core schema tag helpers for the YAML parser.
 *
 * @module ttunlov:serialize/_yaml/properties
 * @internal
 */
import type { NodeProperties, ParsedScalar, ParserState } from "ttunlov:serialize/_yaml/types";
import {
  createSyntaxError,
  isFlowWhitespace,
  peekChar,
  skipFlowWhitespaceAndComments,
  skipSpacesAndTabs,
} from "ttunlov:serialize/_yaml/cursor";
import {
  parseYamlFloat,
  parseYamlInteger,
  resolvePlainScalar,
} from "ttunlov:serialize/_yaml/resolver";
import {
  CORE_TAG_BOOL,
  CORE_TAG_FLOAT,
  CORE_TAG_INT,
  CORE_TAG_MAP,
  CORE_TAG_NULL,
  CORE_TAG_SEQ,
  CORE_TAG_STRING,
  FLOW_INDICATOR_CHARS,
} from "ttunlov:serialize/_yaml/types";
import { defineOwnProperty } from "ttunlov:shared/values";

export function parseNodeProperties(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
  isFlowContext: boolean,
): NodeProperties {
  let anchorName: string | undefined;
  let tagName: string | undefined;

  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (character === "&" && anchorName === undefined) {
      state.offset += 1;
      anchorName = readAnchorOrAliasName(state, "anchor");
      if (isFlowContext) {
        skipFlowWhitespaceAndComments(state);
      } else {
        skipSpacesAndTabs(state);
      }
      continue;
    }
    if (character === "!" && tagName === undefined) {
      tagName = readTagName(state);
      if (isFlowContext) {
        skipFlowWhitespaceAndComments(state);
      } else {
        skipSpacesAndTabs(state);
      }
      continue;
    }
    break;
  }

  return { anchorName, tagName };
}

function readAnchorOrAliasName(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
  kind: "anchor" | "alias",
): string {
  const startOffset = state.offset;
  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (isFlowWhitespace(character) || FLOW_INDICATOR_CHARS.has(character)) {
      break;
    }
    state.offset += 1;
  }
  const name = state.source.slice(startOffset, state.offset);
  if (name.length === 0) {
    throw createSyntaxError(state, `Expected ${kind} name`);
  }
  return name;
}

function readTagName(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): string {
  const startOffset = state.offset;
  if (peekChar(state, 1) === "<") {
    state.offset += 2;
    while (state.offset < state.source.length && peekChar(state) !== ">") {
      if (peekChar(state) === "\n") {
        throw createSyntaxError(state, "Unclosed verbatim tag");
      }
      state.offset += 1;
    }
    if (peekChar(state) !== ">") {
      throw createSyntaxError(state, "Unclosed verbatim tag");
    }
    state.offset += 1;
    return state.source.slice(startOffset, state.offset);
  }
  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (isFlowWhitespace(character) || FLOW_INDICATOR_CHARS.has(character)) {
      break;
    }
    state.offset += 1;
  }
  return state.source.slice(startOffset, state.offset);
}

export function registerAnchorIfPresent(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers YAML anchor in state map in place
  state: ParserState,
  anchorName: string | undefined,
  parsedValue: unknown,
): unknown {
  if (anchorName !== undefined) {
    state.anchors.set(anchorName, parsedValue);
  }
  return parsedValue;
}

export function resolveAlias(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): unknown {
  state.offset += 1;
  const aliasName = readAnchorOrAliasName(state, "alias");
  if (!state.anchors.has(aliasName)) {
    throw createSyntaxError(state, `Unknown YAML alias: *${aliasName}`);
  }
  return cloneYamlValue(state.anchors.get(aliasName));
}

function cloneYamlValue(candidate: unknown): unknown {
  const clonedObjects = new Map<object, unknown>();

  function cloneEntry(entry: unknown): unknown {
    if (typeof entry !== "object" || entry === null) {
      return entry;
    }
    if (clonedObjects.has(entry)) {
      return clonedObjects.get(entry);
    }
    if (Array.isArray(entry)) {
      const arrayClone: unknown[] = [];
      clonedObjects.set(entry, arrayClone);
      for (let index = 0; index < entry.length; index += 1) {
        arrayClone.push(cloneEntry(entry[index]));
      }
      return arrayClone;
    }
    const recordClone: Record<string, unknown> = {};
    clonedObjects.set(entry, recordClone);
    const keys = Object.keys(entry);
    for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
      const propertyKey = keys[keyIndex];
      if (propertyKey === undefined) {
        continue;
      }
      defineOwnProperty(recordClone, propertyKey, cloneEntry(Reflect.get(entry, propertyKey)));
    }
    return recordClone;
  }

  return cloneEntry(candidate);
}

export function applyCoreTagToScalar(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
  scalar: ParsedScalar,
  tagName: string | undefined,
): unknown {
  if (tagName === undefined) {
    return scalar.style === "plain" ? resolvePlainScalar(scalar.text) : scalar.text;
  }
  if (tagName === CORE_TAG_STRING || tagName === "!") {
    return scalar.text;
  }
  if (tagName === CORE_TAG_NULL) {
    const trimmed = scalar.text.trim();
    if (
      trimmed === "" ||
      trimmed === "null" ||
      trimmed === "Null" ||
      trimmed === "NULL" ||
      trimmed === "~"
    ) {
      return null;
    }
    throw createSyntaxError(state, `Invalid !!null value: ${JSON.stringify(scalar.text)}`);
  }
  if (tagName === CORE_TAG_BOOL) {
    const trimmed = scalar.text.trim();
    if (trimmed === "true" || trimmed === "True" || trimmed === "TRUE") {
      return true;
    }
    if (trimmed === "false" || trimmed === "False" || trimmed === "FALSE") {
      return false;
    }
    throw createSyntaxError(state, `Invalid !!bool value: ${JSON.stringify(scalar.text)}`);
  }
  if (tagName === CORE_TAG_INT) {
    const parsedInt = parseYamlInteger(scalar.text.trim());
    if (parsedInt === undefined) {
      throw createSyntaxError(state, `Invalid !!int value: ${JSON.stringify(scalar.text)}`);
    }
    return parsedInt;
  }
  if (tagName === CORE_TAG_FLOAT) {
    const parsedFloat = parseYamlFloat(scalar.text.trim());
    if (parsedFloat === undefined) {
      throw createSyntaxError(state, `Invalid !!float value: ${JSON.stringify(scalar.text)}`);
    }
    return parsedFloat;
  }
  if (tagName === CORE_TAG_SEQ) {
    throw createSyntaxError(state, `Expected sequence for !!seq tag`);
  }
  if (tagName === CORE_TAG_MAP) {
    throw createSyntaxError(state, `Expected mapping for !!map tag`);
  }
  return scalar.style === "plain" ? resolvePlainScalar(scalar.text) : scalar.text;
}

export function validateCollectionTag(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
  parsedValue: unknown,
  tagName: string | undefined,
): unknown {
  if (tagName === CORE_TAG_SEQ && !Array.isArray(parsedValue)) {
    throw createSyntaxError(state, "Expected sequence for !!seq tag");
  }
  if (
    tagName === CORE_TAG_MAP &&
    (typeof parsedValue !== "object" || parsedValue === null || Array.isArray(parsedValue))
  ) {
    throw createSyntaxError(state, "Expected mapping for !!map tag");
  }
  return parsedValue;
}
