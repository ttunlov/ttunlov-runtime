/**
 * `ttunlov:text/_fluent/parser`: Recursive-descent parser turning FTL source
 * strings into compact internal message and pattern ASTs. Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */

import type {
  CallArgumentNode,
  FluentExpression,
  FluentPattern,
  IndentToken,
  NumberLiteralNode,
  ParsedMessage,
  ParsedResource,
  ParserState,
  PatternElement,
  SelectVariantNode,
  StringLiteralNode,
} from "ttunlov:text/_fluent/types";
import { FUNCTION_NAME_PATTERN } from "ttunlov:text/_fluent/types";

// --- Character & Literal Constants ------------------------------------------

const CHAR_LF = 10;
const CHAR_CR = 13;
const CHAR_SPACE = 32;
const CHAR_QUOTE = 34;
const CHAR_HASH = 35;
const CHAR_DOLLAR = 36;
const CHAR_LPAREN = 40;
const CHAR_RPAREN = 41;
const CHAR_STAR = 42;
const CHAR_COMMA = 44;
const CHAR_MINUS = 45;
const CHAR_DOT = 46;
const CHAR_DIGIT_0 = 48;
const CHAR_DIGIT_9 = 57;
const CHAR_COLON = 58;
const CHAR_EQUAL = 61;
const CHAR_GT = 62;
const CHAR_UPPER_A = 65;
const CHAR_UPPER_F = 70;
const CHAR_UPPER_U = 85;
const CHAR_UPPER_Z = 90;
const CHAR_LBRACKET = 91;
const CHAR_BACKSLASH = 92;
const CHAR_RBRACKET = 93;
const CHAR_UNDERSCORE = 95;
const CHAR_LOWER_A = 97;
const CHAR_LOWER_F = 102;
const CHAR_LOWER_U = 117;
const CHAR_LOWER_Z = 122;
const CHAR_LBRACE = 123;
const CHAR_RBRACE = 125;

const REPLACEMENT_CHARACTER = "\uFFFD";
const MAXIMUM_UNICODE_CODE_POINT = 0x10ffff;
const SURROGATE_START = 0xd800;
const SURROGATE_END = 0xdfff;

// --- Character Classification Helpers ---------------------------------------

function isAsciiLetter(code: number): boolean {
  return (
    (code >= CHAR_UPPER_A && code <= CHAR_UPPER_Z) || (code >= CHAR_LOWER_A && code <= CHAR_LOWER_Z)
  );
}

function isAsciiDigit(code: number): boolean {
  return code >= CHAR_DIGIT_0 && code <= CHAR_DIGIT_9;
}

function isIdentifierContinue(code: number): boolean {
  return (
    isAsciiLetter(code) || isAsciiDigit(code) || code === CHAR_UNDERSCORE || code === CHAR_MINUS
  );
}

function hexDigitValue(code: number): number {
  if (code >= CHAR_DIGIT_0 && code <= CHAR_DIGIT_9) {
    return code - CHAR_DIGIT_0;
  }
  if (code >= CHAR_UPPER_A && code <= CHAR_UPPER_F) {
    return code - CHAR_UPPER_A + 10;
  }
  if (code >= CHAR_LOWER_A && code <= CHAR_LOWER_F) {
    return code - CHAR_LOWER_A + 10;
  }
  return -1;
}

// --- FTL Recursive-Descent Parser -------------------------------------------

function computeLineNumber(source: string, offset: number): number {
  let lineNumber = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source.charCodeAt(index) === CHAR_LF) {
      lineNumber += 1;
    }
  }
  return lineNumber;
}

function recordSyntaxError(state: ParserState, message: string): void {
  const lineNumber = computeLineNumber(state.source, state.position);
  state.errors.push(`Line ${lineNumber}: ${message}`);
}

function isAtLineEnd(state: ParserState): boolean {
  const { length, position, source } = state;
  if (position >= length) {
    return true;
  }
  const code = source.charCodeAt(position);
  if (code === CHAR_LF) {
    return true;
  }
  return code === CHAR_CR && position + 1 < length && source.charCodeAt(position + 1) === CHAR_LF;
}

function consumeLineEnd(state: ParserState): boolean {
  const { length, position, source } = state;
  if (position >= length) {
    return false;
  }
  const code = source.charCodeAt(position);
  if (code === CHAR_LF) {
    state.position = position + 1;
    return true;
  }
  if (code === CHAR_CR && position + 1 < length && source.charCodeAt(position + 1) === CHAR_LF) {
    state.position = position + 2;
    return true;
  }
  return false;
}

function skipInlineSpaces(state: ParserState): number {
  const { length, source } = state;
  const start = state.position;
  while (state.position < length && source.charCodeAt(state.position) === CHAR_SPACE) {
    state.position += 1;
  }
  return state.position - start;
}

function skipBlank(state: ParserState): void {
  const { length, source } = state;
  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_SPACE || code === CHAR_LF) {
      state.position += 1;
    } else if (
      code === CHAR_CR &&
      state.position + 1 < length &&
      source.charCodeAt(state.position + 1) === CHAR_LF
    ) {
      state.position += 2;
    } else {
      break;
    }
  }
}

function skipLine(state: ParserState): void {
  const { length, source } = state;
  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_LF) {
      state.position += 1;
      return;
    }
    if (
      code === CHAR_CR &&
      state.position + 1 < length &&
      source.charCodeAt(state.position + 1) === CHAR_LF
    ) {
      state.position += 2;
      return;
    }
    state.position += 1;
  }
}

function recoverToNextEntry(state: ParserState): void {
  const { length, source } = state;
  if (state.position > 0 && source.charCodeAt(state.position - 1) !== CHAR_LF) {
    skipLine(state);
  }
  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_HASH || code === CHAR_MINUS || isAsciiLetter(code)) {
      return;
    }
    if (code === CHAR_SPACE || code === CHAR_LF || code === CHAR_CR) {
      const lineStart = state.position;
      skipInlineSpaces(state);
      if (isAtLineEnd(state)) {
        consumeLineEnd(state);
        continue;
      }
      state.position = lineStart;
    }
    skipLine(state);
  }
}

function parseIdentifier(state: ParserState): string | undefined {
  const { length, source } = state;
  const start = state.position;
  if (start >= length || !isAsciiLetter(source.charCodeAt(start))) {
    return undefined;
  }
  let cursor = start + 1;
  while (cursor < length && isIdentifierContinue(source.charCodeAt(cursor))) {
    cursor += 1;
  }
  state.position = cursor;
  return source.slice(start, cursor);
}

function parseNumberLiteral(state: ParserState): NumberLiteralNode | undefined {
  const { length, source } = state;
  const start = state.position;
  let cursor = start;

  if (cursor < length && source.charCodeAt(cursor) === CHAR_MINUS) {
    cursor += 1;
  }
  const digitsStart = cursor;
  while (cursor < length && isAsciiDigit(source.charCodeAt(cursor))) {
    cursor += 1;
  }
  if (cursor === digitsStart) {
    return undefined;
  }

  let precision = 0;
  if (
    cursor + 1 < length &&
    source.charCodeAt(cursor) === CHAR_DOT &&
    isAsciiDigit(source.charCodeAt(cursor + 1))
  ) {
    cursor += 1;
    const fractionStart = cursor;
    while (cursor < length && isAsciiDigit(source.charCodeAt(cursor))) {
      cursor += 1;
    }
    precision = cursor - fractionStart;
  }

  state.position = cursor;
  const rawNumber = source.slice(start, cursor);
  return {
    precision,
    type: "num",
    value: Number(rawNumber),
  };
}

function parseUnicodeEscape(state: ParserState, digitCount: number): string | undefined {
  const { length, source } = state;
  if (state.position + digitCount > length) {
    recordSyntaxError(state, "Incomplete Unicode escape sequence");
    return undefined;
  }
  let codePoint = 0;
  for (let index = 0; index < digitCount; index += 1) {
    const digit = hexDigitValue(source.charCodeAt(state.position + index));
    if (digit < 0) {
      recordSyntaxError(state, "Invalid Unicode escape sequence");
      return undefined;
    }
    codePoint = (codePoint << 4) | digit;
  }
  state.position += digitCount;
  if (
    codePoint > MAXIMUM_UNICODE_CODE_POINT ||
    (codePoint >= SURROGATE_START && codePoint <= SURROGATE_END)
  ) {
    return REPLACEMENT_CHARACTER;
  }
  return String.fromCodePoint(codePoint);
}

function parseStringLiteral(state: ParserState): StringLiteralNode | undefined {
  const { length, source } = state;
  if (state.position >= length || source.charCodeAt(state.position) !== CHAR_QUOTE) {
    return undefined;
  }
  state.position += 1;
  let segmentStart = state.position;
  let result = "";
  let hasEscapes = false;

  while (state.position < length) {
    const code = source.charCodeAt(state.position);
    if (code === CHAR_QUOTE) {
      const value = hasEscapes
        ? result + source.slice(segmentStart, state.position)
        : source.slice(segmentStart, state.position);
      state.position += 1;
      return { type: "str", value };
    }
    if (
      code === CHAR_LF ||
      (code === CHAR_CR && source.charCodeAt(state.position + 1) === CHAR_LF)
    ) {
      recordSyntaxError(state, "Unclosed string literal");
      return undefined;
    }
    if (code === CHAR_BACKSLASH) {
      hasEscapes = true;
      result += source.slice(segmentStart, state.position);
      state.position += 1;
      if (state.position >= length) {
        recordSyntaxError(state, "Unclosed escape sequence in string literal");
        return undefined;
      }
      const escaped = source.charCodeAt(state.position);
      if (escaped === CHAR_QUOTE) {
        result += '"';
        state.position += 1;
      } else if (escaped === CHAR_BACKSLASH) {
        result += "\\";
        state.position += 1;
      } else if (escaped === CHAR_LOWER_U) {
        state.position += 1;
        const decoded = parseUnicodeEscape(state, 4);
        if (decoded === undefined) {
          return undefined;
        }
        result += decoded;
      } else if (escaped === CHAR_UPPER_U) {
        state.position += 1;
        const decoded = parseUnicodeEscape(state, 6);
        if (decoded === undefined) {
          return undefined;
        }
        result += decoded;
      } else {
        recordSyntaxError(state, `Unknown escape sequence '\\${source[state.position]}'`);
        return undefined;
      }
      segmentStart = state.position;
      continue;
    }
    state.position += 1;
  }

  recordSyntaxError(state, "Unclosed string literal");
  return undefined;
}

function parseLiteral(state: ParserState): StringLiteralNode | NumberLiteralNode | undefined {
  const { length, source } = state;
  if (state.position >= length) {
    return undefined;
  }
  const code = source.charCodeAt(state.position);
  if (code === CHAR_QUOTE) {
    return parseStringLiteral(state);
  }
  if (
    isAsciiDigit(code) ||
    (code === CHAR_MINUS && isAsciiDigit(source.charCodeAt(state.position + 1)))
  ) {
    return parseNumberLiteral(state);
  }
  return undefined;
}

function parseCallArguments(state: ParserState): readonly CallArgumentNode[] | undefined {
  const { length, source } = state;
  const parsedArguments: CallArgumentNode[] = [];
  skipBlank(state);

  while (state.position < length) {
    if (source.charCodeAt(state.position) === CHAR_RPAREN) {
      state.position += 1;
      return parsedArguments;
    }

    const argument = parseSingleCallArgument(state);
    if (argument === undefined) {
      return undefined;
    }
    parsedArguments.push(argument);

    skipBlank(state);
    if (state.position < length && source.charCodeAt(state.position) === CHAR_COMMA) {
      state.position += 1;
      skipBlank(state);
    } else if (state.position < length && source.charCodeAt(state.position) === CHAR_RPAREN) {
      state.position += 1;
      return parsedArguments;
    } else {
      recordSyntaxError(state, "Expected ',' or ')' in call arguments");
      return undefined;
    }
  }

  recordSyntaxError(state, "Unclosed argument list");
  return undefined;
}

function parseSingleCallArgument(state: ParserState): CallArgumentNode | undefined {
  const expression = parseInlineExpression(state);
  if (expression === undefined) {
    return undefined;
  }
  if (expression.type === "mesg" && expression.attribute === undefined) {
    const savedPosition = state.position;
    skipBlank(state);
    if (state.position < state.length && state.source.charCodeAt(state.position) === CHAR_COLON) {
      state.position += 1;
      skipBlank(state);
      const literalValue = parseLiteral(state);
      if (literalValue === undefined) {
        recordSyntaxError(state, "Named arguments must have string or number literal values");
        return undefined;
      }
      return {
        name: expression.name,
        type: "narg",
        value: literalValue,
      };
    }
    state.position = savedPosition;
  }
  return expression;
}

function parseAttributeSuffix(state: ParserState): string | undefined {
  if (state.position < state.length && state.source.charCodeAt(state.position) === CHAR_DOT) {
    state.position += 1;
    const attributeName = parseIdentifier(state);
    if (attributeName === undefined) {
      recordSyntaxError(state, "Expected attribute identifier after '.'");
    }
    return attributeName;
  }
  return undefined;
}

function parseInlineExpression(state: ParserState): FluentExpression | undefined {
  const { length, source } = state;
  if (state.position >= length) {
    recordSyntaxError(state, "Unexpected end of input in expression");
    return undefined;
  }
  const code = source.charCodeAt(state.position);

  if (code === CHAR_LBRACE) {
    return parsePlaceable(state);
  }
  if (code === CHAR_QUOTE) {
    return parseStringLiteral(state);
  }
  if (isAsciiDigit(code)) {
    return parseNumberLiteral(state);
  }
  if (code === CHAR_DOLLAR) {
    state.position += 1;
    const name = parseIdentifier(state);
    if (name === undefined) {
      recordSyntaxError(state, "Expected variable identifier after '$'");
      return undefined;
    }
    return { name, type: "var" };
  }
  if (code === CHAR_MINUS) {
    if (state.position + 1 < length && isAsciiDigit(source.charCodeAt(state.position + 1))) {
      return parseNumberLiteral(state);
    }
    state.position += 1;
    const name = parseIdentifier(state);
    if (name === undefined) {
      recordSyntaxError(state, "Expected term identifier after '-'");
      return undefined;
    }
    const hasDot = state.position < length && source.charCodeAt(state.position) === CHAR_DOT;
    const attribute = parseAttributeSuffix(state);
    if (hasDot && attribute === undefined) {
      return undefined;
    }
    let callArguments: readonly CallArgumentNode[] = [];
    const savedPosition = state.position;
    skipBlank(state);
    if (state.position < length && source.charCodeAt(state.position) === CHAR_LPAREN) {
      state.position += 1;
      const parsedArguments = parseCallArguments(state);
      if (parsedArguments === undefined) {
        return undefined;
      }
      callArguments = parsedArguments;
    } else {
      state.position = savedPosition;
    }
    return {
      arguments: callArguments,
      attribute,
      name,
      type: "term",
    };
  }
  if (isAsciiLetter(code)) {
    const name = parseIdentifier(state);
    if (name === undefined) {
      return undefined;
    }
    if (state.position < length && source.charCodeAt(state.position) === CHAR_DOT) {
      const attribute = parseAttributeSuffix(state);
      if (attribute === undefined) {
        return undefined;
      }
      return { attribute, name, type: "mesg" };
    }
    const savedPosition = state.position;
    skipBlank(state);
    if (state.position < length && source.charCodeAt(state.position) === CHAR_LPAREN) {
      if (!FUNCTION_NAME_PATTERN.test(name)) {
        recordSyntaxError(state, `Function name '${name}' must be uppercase`);
        return undefined;
      }
      state.position += 1;
      const callArguments = parseCallArguments(state);
      if (callArguments === undefined) {
        return undefined;
      }
      return {
        arguments: callArguments,
        name,
        type: "func",
      };
    }
    state.position = savedPosition;
    return { attribute: undefined, name, type: "mesg" };
  }

  recordSyntaxError(state, "Invalid expression");
  return undefined;
}

function parseVariantKey(state: ParserState): StringLiteralNode | NumberLiteralNode | undefined {
  const { length, source } = state;
  if (state.position >= length || source.charCodeAt(state.position) !== CHAR_LBRACKET) {
    recordSyntaxError(state, "Expected '[' to start variant key");
    return undefined;
  }
  state.position += 1;
  skipBlank(state);

  let key: StringLiteralNode | NumberLiteralNode | undefined;
  const code = state.position < length ? source.charCodeAt(state.position) : -1;
  if (
    isAsciiDigit(code) ||
    (code === CHAR_MINUS &&
      state.position + 1 < length &&
      isAsciiDigit(source.charCodeAt(state.position + 1)))
  ) {
    key = parseNumberLiteral(state);
  } else {
    const identifier = parseIdentifier(state);
    if (identifier !== undefined) {
      key = { type: "str", value: identifier };
    }
  }

  if (key === undefined) {
    recordSyntaxError(state, "Expected variant key identifier or number");
    return undefined;
  }

  skipBlank(state);
  if (state.position >= length || source.charCodeAt(state.position) !== CHAR_RBRACKET) {
    recordSyntaxError(state, "Expected ']' after variant key");
    return undefined;
  }
  state.position += 1;
  return key;
}

function parseVariants(
  state: ParserState,
): { readonly defaultIndex: number; readonly variants: readonly SelectVariantNode[] } | undefined {
  const { length, source } = state;
  const variants: SelectVariantNode[] = [];
  let defaultIndex = -1;

  while (true) {
    skipBlank(state);
    if (state.position >= length) {
      break;
    }
    const code = source.charCodeAt(state.position);
    if (code !== CHAR_STAR && code !== CHAR_LBRACKET) {
      break;
    }
    if (code === CHAR_STAR) {
      if (defaultIndex !== -1) {
        recordSyntaxError(state, "Multiple default variants in select expression");
        return undefined;
      }
      defaultIndex = variants.length;
      state.position += 1;
    }

    const key = parseVariantKey(state);
    if (key === undefined) {
      return undefined;
    }
    skipInlineSpaces(state);
    const value = parsePattern(state);
    if (value === undefined) {
      if (state.errors.length === 0) {
        recordSyntaxError(state, "Expected variant value");
      }
      return undefined;
    }
    variants.push({ key, value });
  }

  if (variants.length === 0) {
    recordSyntaxError(state, "Expected at least one variant in select expression");
    return undefined;
  }
  if (defaultIndex === -1) {
    recordSyntaxError(state, "Expected default variant marked with '*'");
    return undefined;
  }

  return { defaultIndex, variants };
}

function parsePlaceable(state: ParserState): FluentExpression | undefined {
  const { length, source } = state;
  if (state.position >= length || source.charCodeAt(state.position) !== CHAR_LBRACE) {
    recordSyntaxError(state, "Expected '{'");
    return undefined;
  }
  state.position += 1;
  skipBlank(state);

  const selector = parseInlineExpression(state);
  if (selector === undefined) {
    return undefined;
  }
  skipBlank(state);

  if (state.position < length && source.charCodeAt(state.position) === CHAR_RBRACE) {
    state.position += 1;
    return selector;
  }

  if (
    state.position + 1 < length &&
    source.charCodeAt(state.position) === CHAR_MINUS &&
    source.charCodeAt(state.position + 1) === CHAR_GT
  ) {
    state.position += 2;
    const variantList = parseVariants(state);
    if (variantList === undefined) {
      return undefined;
    }
    skipBlank(state);
    if (state.position >= length || source.charCodeAt(state.position) !== CHAR_RBRACE) {
      recordSyntaxError(state, "Expected '}' after select expression");
      return undefined;
    }
    state.position += 1;
    return {
      defaultIndex: variantList.defaultIndex,
      selector,
      type: "select",
      variants: variantList.variants,
    };
  }

  recordSyntaxError(state, "Unclosed placeable");
  return undefined;
}

function readTextRun(state: ParserState): string | undefined {
  const { length, source } = state;
  const start = state.position;
  let cursor = start;
  while (cursor < length) {
    const code = source.charCodeAt(cursor);
    if (code === CHAR_LBRACE || code === CHAR_RBRACE || code === CHAR_LF) {
      break;
    }
    if (code === CHAR_CR && cursor + 1 < length && source.charCodeAt(cursor + 1) === CHAR_LF) {
      break;
    }
    cursor += 1;
  }
  if (cursor === start) {
    return undefined;
  }
  state.position = cursor;
  return source.slice(start, cursor);
}

function scanContinuationIndent(state: ParserState): IndentToken | undefined {
  const savedPosition = state.position;
  let newlineCount = 0;
  let spaces = 0;

  while (true) {
    spaces = skipInlineSpaces(state);
    if (!consumeLineEnd(state)) {
      break;
    }
    newlineCount += 1;
  }

  if (newlineCount === 0) {
    state.position = savedPosition;
    return undefined;
  }

  if (state.position >= state.length) {
    state.position = savedPosition;
    return undefined;
  }

  const nextCode = state.source.charCodeAt(state.position);
  if (
    nextCode === CHAR_DOT ||
    nextCode === CHAR_LBRACKET ||
    nextCode === CHAR_STAR ||
    nextCode === CHAR_RBRACE
  ) {
    state.position = savedPosition;
    return undefined;
  }

  if (nextCode === CHAR_LBRACE || spaces > 0) {
    return {
      newlineCount,
      spaces,
      type: "indent",
    };
  }

  state.position = savedPosition;
  return undefined;
}

function trimTrailingSpaces(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === CHAR_SPACE) {
    end -= 1;
  }
  return end === text.length ? text : text.slice(0, end);
}

function bakePatternElements(
  rawElements: readonly (PatternElement | IndentToken)[],
  commonIndent: number,
): FluentPattern | undefined {
  const normalizedIndent = commonIndent === Number.POSITIVE_INFINITY ? 0 : commonIndent;
  const lastIndex = rawElements.length - 1;
  const baked: PatternElement[] = [];

  for (let index = 0; index <= lastIndex; index += 1) {
    const rawElement = rawElements[index];
    if (rawElement === undefined) {
      continue;
    }
    let piece: PatternElement;
    if (typeof rawElement === "string") {
      piece = index === lastIndex ? trimTrailingSpaces(rawElement) : rawElement;
      if (piece.length === 0) {
        continue;
      }
    } else if (rawElement.type === "indent") {
      const extraSpaces =
        rawElement.spaces > normalizedIndent ? rawElement.spaces - normalizedIndent : 0;
      const prefix =
        (rawElement.newlineCount > 0 ? "\n".repeat(rawElement.newlineCount) : "") +
        (extraSpaces > 0 ? " ".repeat(extraSpaces) : "");
      if (prefix.length === 0) {
        continue;
      }
      piece = prefix;
    } else {
      piece = rawElement;
    }

    if (typeof piece === "string" && baked.length > 0 && typeof baked.at(-1) === "string") {
      baked[baked.length - 1] = `${baked.at(-1) as string}${piece}`;
    } else {
      baked.push(piece);
    }
  }

  if (baked.length === 0) {
    return undefined;
  }
  if (baked.length === 1 && typeof baked[0] === "string") {
    return baked[0];
  }
  return baked;
}

function parsePattern(state: ParserState): FluentPattern | undefined {
  const firstText = readTextRun(state);
  const nextCode = state.position < state.length ? state.source.charCodeAt(state.position) : -1;

  if (nextCode !== CHAR_LBRACE && nextCode !== CHAR_RBRACE) {
    const indent = scanContinuationIndent(state);
    if (indent === undefined) {
      return firstText === undefined ? undefined : trimTrailingSpaces(firstText);
    }
    const elements: (PatternElement | IndentToken)[] = [];
    if (firstText === undefined) {
      elements.push({
        newlineCount: 0,
        spaces: indent.spaces,
        type: "indent",
      });
    } else {
      elements.push(firstText, indent);
    }
    return parseComplexPatternTail(state, elements, indent.spaces);
  }

  const initialElements: (PatternElement | IndentToken)[] =
    firstText === undefined ? [] : [firstText];
  return parseComplexPatternTail(state, initialElements, Number.POSITIVE_INFINITY);
}

function parseComplexPatternTail(
  state: ParserState,
  elements: (PatternElement | IndentToken)[],
  initialCommonIndent: number,
): FluentPattern | undefined {
  let commonIndent = initialCommonIndent;
  const { length, source } = state;

  while (state.position < length) {
    const textRun = readTextRun(state);
    if (textRun !== undefined) {
      elements.push(textRun);
      continue;
    }

    const code = state.position < length ? source.charCodeAt(state.position) : -1;
    if (code === CHAR_LBRACE) {
      const placeable = parsePlaceable(state);
      if (placeable === undefined) {
        return undefined;
      }
      elements.push(placeable);
      continue;
    }

    if (code === CHAR_RBRACE) {
      recordSyntaxError(state, "Unbalanced closing brace '}'");
      return undefined;
    }

    const indent = scanContinuationIndent(state);
    if (indent !== undefined) {
      elements.push(indent);
      if (indent.spaces < commonIndent) {
        commonIndent = indent.spaces;
      }
      continue;
    }

    break;
  }

  return bakePatternElements(elements, commonIndent);
}

function parseAttributes(state: ParserState): Map<string, FluentPattern> | undefined {
  const attributes = new Map<string, FluentPattern>();

  while (true) {
    const savedPosition = state.position;
    let sawNewline = false;

    while (true) {
      skipInlineSpaces(state);
      if (!consumeLineEnd(state)) {
        break;
      }
      sawNewline = true;
    }

    if (!sawNewline) {
      state.position = savedPosition;
      break;
    }

    skipInlineSpaces(state);
    if (state.position >= state.length || state.source.charCodeAt(state.position) !== CHAR_DOT) {
      state.position = savedPosition;
      break;
    }
    state.position += 1;

    const attributeName = parseIdentifier(state);
    if (attributeName === undefined) {
      recordSyntaxError(state, "Expected attribute identifier after '.'");
      return undefined;
    }

    skipInlineSpaces(state);
    if (state.position >= state.length || state.source.charCodeAt(state.position) !== CHAR_EQUAL) {
      recordSyntaxError(state, `Expected '=' after attribute '.${attributeName}'`);
      return undefined;
    }
    state.position += 1;
    skipInlineSpaces(state);

    const errorCountBefore = state.errors.length;
    const pattern = parsePattern(state);
    if (pattern === undefined) {
      if (state.errors.length === errorCountBefore) {
        recordSyntaxError(state, `Expected value for attribute '.${attributeName}'`);
      }
      return undefined;
    }

    attributes.set(attributeName, pattern);
  }

  return attributes;
}

function parseEntry(state: ParserState): ParsedMessage | undefined {
  const isTerm = state.source.charCodeAt(state.position) === CHAR_MINUS;
  if (isTerm) {
    state.position += 1;
  }

  const id = parseIdentifier(state);
  if (id === undefined) {
    recordSyntaxError(
      state,
      isTerm ? "Expected term identifier after '-'" : "Expected message identifier",
    );
    return undefined;
  }

  skipInlineSpaces(state);
  if (state.position >= state.length || state.source.charCodeAt(state.position) !== CHAR_EQUAL) {
    recordSyntaxError(state, `Expected '=' after '${isTerm ? `-${id}` : id}'`);
    return undefined;
  }
  state.position += 1;
  skipInlineSpaces(state);

  const errorCountBefore = state.errors.length;
  const value = parsePattern(state);
  if (state.errors.length > errorCountBefore) {
    return undefined;
  }

  const attributes = parseAttributes(state);
  if (attributes === undefined) {
    return undefined;
  }

  if (isTerm && value === undefined) {
    recordSyntaxError(state, `Expected value for term '-${id}'`);
    return undefined;
  }
  if (!isTerm && value === undefined && attributes.size === 0) {
    recordSyntaxError(state, `Expected value or attribute for message '${id}'`);
    return undefined;
  }

  return {
    attributes,
    id,
    isTerm,
    value,
  };
}

/**
 * Parses an FTL resource string into message and term entries plus any syntax errors.
 */
export function parseFluentResource(source: string): ParsedResource {
  const state: ParserState = {
    errors: [],
    length: source.length,
    position: 0,
    source,
  };
  const entries: ParsedMessage[] = [];

  while (state.position < state.length) {
    const lineStart = state.position;
    const code = source.charCodeAt(state.position);

    if (code === CHAR_LF || code === CHAR_CR) {
      if (!consumeLineEnd(state)) {
        state.position += 1;
      }
      continue;
    }

    if (code === CHAR_SPACE) {
      skipInlineSpaces(state);
      if (isAtLineEnd(state)) {
        consumeLineEnd(state);
        continue;
      }
      state.position = lineStart;
      recordSyntaxError(state, "Unexpected leading indentation at top level");
      recoverToNextEntry(state);
      continue;
    }

    if (code === CHAR_HASH) {
      skipLine(state);
      continue;
    }

    if (code === CHAR_MINUS || isAsciiLetter(code)) {
      const entry = parseEntry(state);
      if (entry === undefined) {
        recoverToNextEntry(state);
      } else {
        entries.push(entry);
        skipInlineSpaces(state);
        if (isAtLineEnd(state)) {
          consumeLineEnd(state);
        } else {
          recordSyntaxError(state, "Unexpected trailing content after entry");
          recoverToNextEntry(state);
        }
      }
      continue;
    }

    recordSyntaxError(state, "Unexpected character at start of entry");
    recoverToNextEntry(state);
  }

  return { entries, errors: state.errors };
}
