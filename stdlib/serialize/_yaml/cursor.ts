/**
 * Line, indentation, whitespace, and syntax error cursor helpers for the YAML parser.
 *
 * @module ttunlov:serialize/_yaml/cursor
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { ParserState } from "ttunlov:serialize/_yaml/types";
import { normalizeLineEndings, resolveLineColumn, stripByteOrderMark } from "ttunlov:text/lines";

export function normalizeInputText(rawText: string): string {
  return normalizeLineEndings(stripByteOrderMark(rawText));
}

export function createSyntaxError(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
  message: string,
): SyntaxError {
  const { line, column } = resolveLineColumn(state.source, state.offset);
  return new SyntaxError(`${message} (line ${String(line)}, column ${String(column)})`);
}

export function currentColumn(state: Readonly<Pick<ParserState, "source" | "offset">>): number {
  let lineStartOffset = state.offset;
  while (lineStartOffset > 0 && state.source.charCodeAt(lineStartOffset - 1) !== 10) {
    lineStartOffset -= 1;
  }
  return state.offset - lineStartOffset;
}

export function peekChar(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
  delta: number = 0,
): string {
  const index = state.offset + delta;
  if (index >= state.source.length) {
    return "";
  }
  return state.source.charAt(index);
}

export function isWhitespaceOrEnd(character: string): boolean {
  return character === "" || character === " " || character === "\t" || character === "\n";
}

export function isFlowWhitespace(character: string): boolean {
  return character === " " || character === "\t" || character === "\n";
}

export function isDocumentMarkerAtLineStart(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
  marker: "---" | "...",
): boolean {
  if (currentColumn(state) !== 0) {
    return false;
  }
  if (!state.source.startsWith(marker, state.offset)) {
    return false;
  }
  return isWhitespaceOrEnd(peekChar(state, 3));
}

export function skipPrologueLinesAndDirectives(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  while (state.offset < state.source.length) {
    skipBlankAndCommentLines(state);
    if (currentColumn(state) === 0 && peekChar(state) === "%") {
      skipToEndOfLine(state);
      consumeOptionalNewline(state);
      continue;
    }
    break;
  }
}

export function consumeInlineRestAfterDocumentMarker(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  skipSpacesAndTabs(state);
  if (peekChar(state) === "#") {
    skipToEndOfLine(state);
  }
  if (peekChar(state) === "\n") {
    state.offset += 1;
  }
}

export function skipSpacesAndTabs(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  while (state.offset < state.source.length) {
    const codeUnit = state.source.charCodeAt(state.offset);
    if (codeUnit === 0x20 || codeUnit === 0x09) {
      state.offset += 1;
    } else {
      break;
    }
  }
}

export function skipToEndOfLine(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  const newlineIndex = state.source.indexOf("\n", state.offset);
  state.offset = newlineIndex === -1 ? state.source.length : newlineIndex;
}

export function consumeOptionalNewline(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  if (peekChar(state) === "\n") {
    state.offset += 1;
  }
}

export function skipOptionalSpacesAndComment(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  skipSpacesAndTabs(state);
  if (peekChar(state) === "#") {
    skipToEndOfLine(state);
  }
}

export function skipBlankAndCommentLines(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  while (state.offset < state.source.length) {
    const savedOffset = state.offset;
    skipSpacesAndTabs(state);
    const nextCharacter = peekChar(state);
    if (nextCharacter === "\n") {
      state.offset += 1;
      continue;
    }
    if (nextCharacter === "#") {
      skipToEndOfLine(state);
      consumeOptionalNewline(state);
      continue;
    }
    if (nextCharacter === "") {
      return;
    }
    state.offset = savedOffset;
    return;
  }
}

export function skipFlowWhitespaceAndComments(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): void {
  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (isFlowWhitespace(character)) {
      state.offset += 1;
      continue;
    }
    if (character === "#") {
      skipToEndOfLine(state);
      continue;
    }
    break;
  }
}

export function measureCurrentLineIndent(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
): number {
  let cursor = state.offset;
  let spaces = 0;
  while (cursor < state.source.length) {
    const codeUnit = state.source.charCodeAt(cursor);
    if (codeUnit === 0x20) {
      spaces += 1;
      cursor += 1;
      continue;
    }
    if (codeUnit === 0x09) {
      throw createSyntaxError(state, "Tab characters are not allowed for block indentation");
    }
    break;
  }
  return spaces;
}

export function consumeSpacesForIndent(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
  indentCount: number,
): void {
  for (let index = 0; index < indentCount; index += 1) {
    if (peekChar(state) !== " ") {
      break;
    }
    state.offset += 1;
  }
}

export function isSequenceIndicatorHere(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
): boolean {
  return peekChar(state) === "-" && isWhitespaceOrEnd(peekChar(state, 1));
}

export function isExplicitKeyIndicatorHere(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
): boolean {
  return peekChar(state) === "?" && isWhitespaceOrEnd(peekChar(state, 1));
}

export function isValueIndicatorHere(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
): boolean {
  return peekChar(state) === ":" && isWhitespaceOrEnd(peekChar(state, 1));
}

export function isEndOfDocumentAhead(
  state: Readonly<Pick<ParserState, "source" | "offset">>,
): boolean {
  return (
    state.offset >= state.source.length ||
    isDocumentMarkerAtLineStart(state, "...") ||
    isDocumentMarkerAtLineStart(state, "---")
  );
}

export function findLineEndOffset(source: string, startOffset: number): number {
  const newlineIndex = source.indexOf("\n", startOffset);
  return newlineIndex === -1 ? source.length : newlineIndex;
}
