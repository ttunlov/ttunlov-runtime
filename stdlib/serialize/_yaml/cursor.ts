/**
 * Line, indentation, whitespace, and syntax error cursor helpers for the YAML parser.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { ParserState } from "ttunlov:serialize/_yaml/types";

export function normalizeInputText(rawText: string): string {
  const withoutBom = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  return withoutBom.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

export function createSyntaxError(state: ParserState, message: string): SyntaxError {
  let lineNumber = 1;
  let lineStartOffset = 0;
  for (let index = 0; index < state.offset && index < state.source.length; index += 1) {
    if (state.source.charCodeAt(index) === 10) {
      lineNumber += 1;
      lineStartOffset = index + 1;
    }
  }
  const columnNumber = state.offset - lineStartOffset + 1;
  return new SyntaxError(`${message} (line ${String(lineNumber)}, column ${String(columnNumber)})`);
}

export function currentColumn(state: ParserState): number {
  let lineStartOffset = state.offset;
  while (lineStartOffset > 0 && state.source.charCodeAt(lineStartOffset - 1) !== 10) {
    lineStartOffset -= 1;
  }
  return state.offset - lineStartOffset;
}

export function peekChar(state: ParserState, delta: number = 0): string {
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

export function isDocumentMarkerAtLineStart(state: ParserState, marker: "---" | "..."): boolean {
  if (currentColumn(state) !== 0) {
    return false;
  }
  if (!state.source.startsWith(marker, state.offset)) {
    return false;
  }
  return isWhitespaceOrEnd(peekChar(state, 3));
}

export function skipPrologueLinesAndDirectives(state: ParserState): void {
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

export function consumeInlineRestAfterDocumentMarker(state: ParserState): void {
  skipSpacesAndTabs(state);
  if (peekChar(state) === "#") {
    skipToEndOfLine(state);
  }
  if (peekChar(state) === "\n") {
    state.offset += 1;
  }
}

export function skipSpacesAndTabs(state: ParserState): void {
  while (state.offset < state.source.length) {
    const codeUnit = state.source.charCodeAt(state.offset);
    if (codeUnit === 0x20 || codeUnit === 0x09) {
      state.offset += 1;
    } else {
      break;
    }
  }
}

export function skipToEndOfLine(state: ParserState): void {
  const newlineIndex = state.source.indexOf("\n", state.offset);
  state.offset = newlineIndex === -1 ? state.source.length : newlineIndex;
}

export function consumeOptionalNewline(state: ParserState): void {
  if (peekChar(state) === "\n") {
    state.offset += 1;
  }
}

export function skipOptionalSpacesAndComment(state: ParserState): void {
  skipSpacesAndTabs(state);
  if (peekChar(state) === "#") {
    skipToEndOfLine(state);
  }
}

export function skipBlankAndCommentLines(state: ParserState): void {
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

export function skipFlowWhitespaceAndComments(state: ParserState): void {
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

export function measureCurrentLineIndent(state: ParserState): number {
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

export function consumeSpacesForIndent(state: ParserState, indentCount: number): void {
  for (let index = 0; index < indentCount; index += 1) {
    if (peekChar(state) !== " ") {
      break;
    }
    state.offset += 1;
  }
}

export function isSequenceIndicatorHere(state: ParserState): boolean {
  return peekChar(state) === "-" && isWhitespaceOrEnd(peekChar(state, 1));
}

export function isExplicitKeyIndicatorHere(state: ParserState): boolean {
  return peekChar(state) === "?" && isWhitespaceOrEnd(peekChar(state, 1));
}

export function isValueIndicatorHere(state: ParserState): boolean {
  return peekChar(state) === ":" && isWhitespaceOrEnd(peekChar(state, 1));
}

export function isEndOfDocumentAhead(state: ParserState): boolean {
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
