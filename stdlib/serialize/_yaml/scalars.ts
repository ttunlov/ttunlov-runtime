/**
 * Block scalar, quoted scalar, and plain scalar parsers for YAML documents.
 *
 * @module ttunlov:serialize/_yaml/scalars
 * @internal
 */
import type {
  ChompingMode,
  ParsedScalar,
  ParserState,
  ScalarStyle,
} from "ttunlov:serialize/_yaml/types";
import {
  consumeOptionalNewline,
  createSyntaxError,
  findLineEndOffset,
  isEndOfDocumentAhead,
  isFlowWhitespace,
  measureCurrentLineIndent,
  peekChar,
  skipSpacesAndTabs,
  skipToEndOfLine,
} from "ttunlov:serialize/_yaml/cursor";
import { FLOW_INDICATOR_CHARS } from "ttunlov:serialize/_yaml/types";

export function parseBlockScalar(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
  parentIndent: number,
): ParsedScalar {
  const styleIndicator = peekChar(state);
  const scalarStyle: ScalarStyle = styleIndicator === "|" ? "literal" : "folded";
  state.offset += 1;

  const { chompingMode, explicitIndentOffset } = parseBlockScalarHeader(state);

  const minimumIndent = parentIndent < 0 ? 0 : parentIndent + 1;
  let contentIndent =
    explicitIndentOffset === undefined
      ? undefined
      : Math.max(0, parentIndent) + explicitIndentOffset;

  const rawLines: string[] = [];
  let maxLeadingBlankSpaces = 0;

  while (state.offset < state.source.length) {
    const lineStartOffset = state.offset;
    let leadingSpaces = 0;
    while (state.offset + leadingSpaces < state.source.length) {
      if (state.source.charAt(state.offset + leadingSpaces) === " ") {
        leadingSpaces += 1;
      } else {
        break;
      }
    }

    const lineEndOffset = findLineEndOffset(state.source, state.offset);
    const fullLine = state.source.slice(lineStartOffset, lineEndOffset);
    const isBlankLine = leadingSpaces === fullLine.length;

    if (isBlankLine) {
      if (contentIndent === undefined && leadingSpaces > maxLeadingBlankSpaces) {
        maxLeadingBlankSpaces = leadingSpaces;
      }
      rawLines.push(fullLine);
      state.offset = lineEndOffset < state.source.length ? lineEndOffset + 1 : lineEndOffset;
      continue;
    }

    if (contentIndent === undefined) {
      if (leadingSpaces < minimumIndent) {
        state.offset = lineStartOffset;
        break;
      }
      if (maxLeadingBlankSpaces > leadingSpaces) {
        throw createSyntaxError(state, "Leading blank line has more indentation than block scalar");
      }
      contentIndent = leadingSpaces;
    } else if (leadingSpaces < contentIndent) {
      state.offset = lineStartOffset;
      break;
    }

    rawLines.push(fullLine.slice(contentIndent));
    state.offset = lineEndOffset < state.source.length ? lineEndOffset + 1 : lineEndOffset;
  }

  let trailingEmptyCount = 0;
  while (rawLines.length > 0) {
    const lastLine = rawLines.at(-1);
    if (lastLine !== undefined && lastLine.length === 0) {
      rawLines.pop();
      trailingEmptyCount += 1;
      continue;
    }
    if (
      contentIndent !== undefined &&
      lastLine !== undefined &&
      isAllSpaces(lastLine) &&
      lastLine.length <= contentIndent
    ) {
      rawLines.pop();
      trailingEmptyCount += 1;
      continue;
    }
    break;
  }

  const normalizedLines = rawLines.map((line: string): string => {
    if (contentIndent !== undefined && isAllSpaces(line) && line.length <= contentIndent) {
      return "";
    }
    return line;
  });

  if (normalizedLines.length === 0) {
    if (chompingMode === "keep") {
      return { text: "\n".repeat(trailingEmptyCount), style: scalarStyle };
    }
    return { text: "", style: scalarStyle };
  }

  const body =
    scalarStyle === "literal" ? normalizedLines.join("\n") : foldBlockScalarLines(normalizedLines);

  if (chompingMode === "strip") {
    return { text: body, style: scalarStyle };
  }
  if (chompingMode === "keep") {
    return { text: `${body}\n${"\n".repeat(trailingEmptyCount)}`, style: scalarStyle };
  }
  return { text: `${body}\n`, style: scalarStyle };
}

function parseBlockScalarHeader(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): {
  chompingMode: ChompingMode;
  explicitIndentOffset: number | undefined;
} {
  let chompingMode: ChompingMode = "clip";
  let explicitIndentOffset: number | undefined;

  for (let index = 0; index < 2; index += 1) {
    const indicator = peekChar(state);
    if (indicator === "-" && chompingMode === "clip") {
      chompingMode = "strip";
      state.offset += 1;
    } else if (indicator === "+" && chompingMode === "clip") {
      chompingMode = "keep";
      state.offset += 1;
    } else if (indicator >= "1" && indicator <= "9" && explicitIndentOffset === undefined) {
      explicitIndentOffset = Math.trunc(Number(indicator));
      state.offset += 1;
    }
  }

  skipSpacesAndTabs(state);
  if (peekChar(state) === "#") {
    skipToEndOfLine(state);
  }
  if (peekChar(state) !== "\n" && state.offset < state.source.length) {
    throw createSyntaxError(state, "Invalid block scalar header");
  }
  consumeOptionalNewline(state);
  return { chompingMode, explicitIndentOffset };
}

function isAllSpaces(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (text.charAt(index) !== " ") {
      return false;
    }
  }
  return true;
}

function foldBlockScalarLines(lines: readonly string[]): string {
  let result = "";
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";
    const isIndented = line.length > 0 && (line.charAt(0) === " " || line.charAt(0) === "\t");

    if (line.length === 0) {
      result += "\n";
      index += 1;
      continue;
    }

    if (isIndented) {
      result += line;
      if (index + 1 < lines.length) {
        result += "\n";
      }
      index += 1;
      continue;
    }

    result += line;
    index += 1;

    let emptyLineCount = 0;
    while (index < lines.length && (lines[index] ?? "").length === 0) {
      emptyLineCount += 1;
      index += 1;
    }

    if (index >= lines.length) {
      break;
    }

    const nextLine = lines[index] ?? "";
    const nextIsIndented =
      nextLine.length > 0 && (nextLine.charAt(0) === " " || nextLine.charAt(0) === "\t");

    if (nextIsIndented) {
      result += "\n".repeat(emptyLineCount + 1);
    } else if (emptyLineCount === 0) {
      result += " ";
    } else {
      result += "\n".repeat(emptyLineCount);
    }
  }

  return result;
}

export function parseDoubleQuotedScalar(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): ParsedScalar {
  state.offset += 1;
  let output = "";

  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (character === '"') {
      state.offset += 1;
      return { text: output, style: "double" };
    }
    if (character === "\\") {
      state.offset += 1;
      if (state.offset >= state.source.length) {
        throw createSyntaxError(state, "Unterminated escape sequence in double-quoted string");
      }
      const escaped = peekChar(state);
      if (escaped === "\n") {
        state.offset += 1;
        skipSpacesAndTabs(state);
        continue;
      }
      output += decodeDoubleQuotedEscape(state, escaped);
      continue;
    }
    if (character === "\n") {
      output = output.replace(/[ \t]+$/u, "");
      let newlineCount = 0;
      while (state.offset < state.source.length) {
        skipSpacesAndTabs(state);
        if (peekChar(state) === "\n") {
          newlineCount += 1;
          state.offset += 1;
          continue;
        }
        break;
      }
      output += newlineCount === 1 ? " " : "\n".repeat(newlineCount - 1);
      continue;
    }
    output += character;
    state.offset += 1;
  }

  throw createSyntaxError(state, "Unclosed double-quoted string");
}

function decodeDoubleQuotedEscape(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
  escaped: string,
): string {
  state.offset += 1;
  switch (escaped) {
    case "0":
      return "\u0000";
    case "a":
      return "\u0007";
    case "b":
      return "\u0008";
    case "t":
    case "\t":
      return "\t";
    case "n":
      return "\n";
    case "v":
      return "\u000B";
    case "f":
      return "\u000C";
    case "r":
      return "\r";
    case "e":
      return "\u001B";
    case " ":
      return " ";
    case '"':
      return '"';
    case "/":
      return "/";
    case "\\":
      return "\\";
    case "N":
      return "\u0085";
    case "_":
      return "\u00A0";
    case "L":
      return "\u2028";
    case "P":
      return "\u2029";
    case "x":
      return readHexEscapeCodePoint(state, 2);
    case "u":
      return readHexEscapeCodePoint(state, 4);
    case "U":
      return readHexEscapeCodePoint(state, 8);
    default:
      throw createSyntaxError(state, `Unknown escape sequence: \\${escaped}`);
  }
}

function readHexEscapeCodePoint(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
  digitCount: number,
): string {
  const hexSlice = state.source.slice(state.offset, state.offset + digitCount);
  if (hexSlice.length !== digitCount || !/^[0-9a-fA-F]+$/u.test(hexSlice)) {
    throw createSyntaxError(state, `Invalid hex escape sequence: \\${hexSlice}`);
  }
  state.offset += digitCount;
  const codePoint = Number.parseInt(hexSlice, 16);
  if (codePoint > 0x10ffff) {
    throw createSyntaxError(state, `Unicode escape out of range: 0x${hexSlice}`);
  }
  return String.fromCodePoint(codePoint);
}

export function parseSingleQuotedScalar(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): ParsedScalar {
  state.offset += 1;
  let output = "";

  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (character === "'") {
      if (peekChar(state, 1) === "'") {
        output += "'";
        state.offset += 2;
        continue;
      }
      state.offset += 1;
      return { text: output, style: "single" };
    }
    if (character === "\n") {
      output = output.replace(/[ \t]+$/u, "");
      let newlineCount = 0;
      while (state.offset < state.source.length) {
        skipSpacesAndTabs(state);
        if (peekChar(state) === "\n") {
          newlineCount += 1;
          state.offset += 1;
          continue;
        }
        break;
      }
      output += newlineCount === 1 ? " " : "\n".repeat(newlineCount - 1);
      continue;
    }
    output += character;
    state.offset += 1;
  }

  throw createSyntaxError(state, "Unclosed single-quoted string");
}

export function parseBlockPlainScalar(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
  parentIndent: number,
): ParsedScalar {
  const segments: string[] = [];
  const firstLineEnd = findLineEndOffset(state.source, state.offset);
  const firstLineRaw = state.source.slice(state.offset, firstLineEnd);
  segments.push(stripInlineCommentAndTrailingWhitespace(firstLineRaw));
  state.offset = firstLineEnd < state.source.length ? firstLineEnd + 1 : firstLineEnd;

  while (state.offset < state.source.length) {
    if (isEndOfDocumentAhead(state)) {
      break;
    }
    const lineStartOffset = state.offset;
    const nextLineEnd = findLineEndOffset(state.source, state.offset);
    const rawLine = state.source.slice(lineStartOffset, nextLineEnd);

    if (rawLine.trim().length === 0) {
      segments.push("");
      state.offset = nextLineEnd < state.source.length ? nextLineEnd + 1 : nextLineEnd;
      continue;
    }

    const lineIndent = measureCurrentLineIndent(state);
    if (lineIndent <= parentIndent) {
      state.offset = lineStartOffset;
      break;
    }

    const trimmedContent = rawLine.slice(lineIndent);
    if (trimmedContent.startsWith("#")) {
      state.offset = lineStartOffset;
      break;
    }

    segments.push(stripInlineCommentAndTrailingWhitespace(trimmedContent));
    state.offset = nextLineEnd < state.source.length ? nextLineEnd + 1 : nextLineEnd;
  }

  while (segments.length > 1 && segments.at(-1) === "") {
    segments.pop();
  }

  const foldedText = foldPlainScalarSegments(segments);
  return { text: foldedText, style: "plain" };
}

export function parseFlowPlainScalar(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances YAML parser cursor in place
  state: ParserState,
): ParsedScalar {
  const startOffset = state.offset;
  while (state.offset < state.source.length) {
    const character = peekChar(state);
    if (FLOW_INDICATOR_CHARS.has(character)) {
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
  const rawText = state.source.slice(startOffset, state.offset);
  return { text: rawText.trim(), style: "plain" };
}

function stripInlineCommentAndTrailingWhitespace(lineText: string): string {
  for (let index = 0; index < lineText.length; index += 1) {
    if (
      lineText.charAt(index) === "#" &&
      (index === 0 || lineText.charAt(index - 1) === " " || lineText.charAt(index - 1) === "\t")
    ) {
      return lineText.slice(0, index).trimEnd();
    }
  }
  return lineText.trimEnd();
}

function foldPlainScalarSegments(segments: readonly string[]): string {
  if (segments.length === 1) {
    return segments[0] ?? "";
  }
  let output = "";
  let index = 0;
  while (index < segments.length) {
    const current = segments[index] ?? "";
    if (current.length === 0) {
      index += 1;
      continue;
    }
    output += current;
    index += 1;
    let emptyCount = 0;
    while (index < segments.length && (segments[index] ?? "").length === 0) {
      emptyCount += 1;
      index += 1;
    }
    if (index < segments.length) {
      output += emptyCount === 0 ? " " : "\n".repeat(emptyCount);
    }
  }
  return output;
}
