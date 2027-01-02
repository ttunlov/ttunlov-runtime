/** YAML 1.2 document parser entrypoint.
 *
 * @module ttunlov:serialize/_yaml/parser
 * @internal
 */
import type { ParserState } from "ttunlov:serialize/_yaml/types";
import type { Reviver } from "ttunlov:serialize/types";
import { parseBlockNode } from "ttunlov:serialize/_yaml/collections";
import {
  consumeInlineRestAfterDocumentMarker,
  consumeOptionalNewline,
  createSyntaxError,
  isDocumentMarkerAtLineStart,
  measureCurrentLineIndent,
  normalizeInputText,
  skipBlankAndCommentLines,
  skipOptionalSpacesAndComment,
  skipPrologueLinesAndDirectives,
} from "ttunlov:serialize/_yaml/cursor";
import { walkReviver } from "ttunlov:serialize/values";

/**
 * Parses a YAML string into a JavaScript value.
 *
 * @param text YAML document string to parse.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @returns Parsed JavaScript value.
 * @throws `SyntaxError` When `text` is not valid YAML.
 *
 * @example
 * ```ts
 * import * as YAML from "ttunlov:serialize/yaml";
 *
 * interface AppConfig {
 *   readonly host: string;
 *   readonly port: number;
 * }
 *
 * const parsed = YAML.parse("host: 127.0.0.1\nport: 8080\n") as AppConfig;
 * console.log(`${parsed.host}:${parsed.port}`);
 * ```
 */
export function parse(text: string, reviver?: Reviver): unknown {
  const normalizedSource = normalizeInputText(text);
  const state: ParserState = {
    source: normalizedSource,
    offset: 0,
    anchors: new Map<string, unknown>(),
  };

  skipPrologueLinesAndDirectives(state);
  if (state.offset >= state.source.length) {
    return applyReviver(null, reviver);
  }

  if (isDocumentMarkerAtLineStart(state, "---")) {
    state.offset += 3;
    consumeInlineRestAfterDocumentMarker(state);
    skipBlankAndCommentLines(state);
    if (state.offset >= state.source.length || isDocumentMarkerAtLineStart(state, "...")) {
      return applyReviver(null, reviver);
    }
  } else if (isDocumentMarkerAtLineStart(state, "...")) {
    return applyReviver(null, reviver);
  }

  const startIndent = measureCurrentLineIndent(state);
  const parsedValue = parseBlockNode(state, startIndent);

  skipBlankAndCommentLines(state);
  if (state.offset < state.source.length && isDocumentMarkerAtLineStart(state, "...")) {
    state.offset += 3;
    skipOptionalSpacesAndComment(state);
    consumeOptionalNewline(state);
    skipBlankAndCommentLines(state);
  }

  if (state.offset < state.source.length) {
    throw createSyntaxError(state, "Unexpected trailing content after YAML document");
  }

  return applyReviver(parsedValue, reviver);
}

function applyReviver(parsedValue: unknown, reviver: Reviver | undefined): unknown {
  return typeof reviver === "function" ? walkReviver(parsedValue, reviver) : parsedValue;
}
