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
import {
  bakePatternElements,
  CHAR_COLON,
  CHAR_COMMA,
  CHAR_CR,
  CHAR_DOLLAR,
  CHAR_DOT,
  CHAR_EQUAL,
  CHAR_GT,
  CHAR_HASH,
  CHAR_LBRACE,
  CHAR_LBRACKET,
  CHAR_LF,
  CHAR_LPAREN,
  CHAR_MINUS,
  CHAR_QUOTE,
  CHAR_RBRACE,
  CHAR_RBRACKET,
  CHAR_RPAREN,
  CHAR_SPACE,
  CHAR_STAR,
  consumeLineEnd,
  isAsciiDigit,
  isAsciiLetter,
  isAtLineEnd,
  parseIdentifier,
  parseLiteral,
  parseNumberLiteral,
  readTextRun,
  recordSyntaxError,
  recoverToNextEntry,
  scanContinuationIndent,
  skipBlank,
  skipInlineSpaces,
  skipLine,
  trimTrailingSpaces,
} from "ttunlov:text/_fluent/lexer";
import { FUNCTION_NAME_PATTERN } from "ttunlov:text/_fluent/types";

// --- FTL Recursive-Descent Parser -------------------------------------------

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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
  if (
    code === CHAR_QUOTE ||
    isAsciiDigit(code) ||
    (code === CHAR_MINUS &&
      state.position + 1 < length &&
      isAsciiDigit(source.charCodeAt(state.position + 1)))
  ) {
    return parseLiteral(state);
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
function parsePattern(state: ParserState): FluentPattern | undefined {
  const firstText = readTextRun(state);
  const nextCode = state.position < state.length ? state.source.charCodeAt(state.position) : -1;

  if (nextCode !== CHAR_LBRACE && nextCode !== CHAR_RBRACE) {
    const indent = scanContinuationIndent(state);
    if (indent === undefined) {
      return firstText === undefined ? undefined : trimTrailingSpaces(firstText);
    }
    const elements: readonly (PatternElement | IndentToken)[] =
      firstText === undefined
        ? [{ newlineCount: 0, spaces: indent.spaces, type: "indent" }]
        : [firstText, indent];
    return parseComplexPatternTail(state, elements, indent.spaces);
  }

  const initialElements: readonly (PatternElement | IndentToken)[] =
    firstText === undefined ? [] : [firstText];
  return parseComplexPatternTail(state, initialElements, Number.POSITIVE_INFINITY);
}

function parseComplexPatternTail(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
  state: ParserState,
  initialElements: readonly (PatternElement | IndentToken)[],
  initialCommonIndent: number,
): FluentPattern | undefined {
  const elements: (PatternElement | IndentToken)[] = [...initialElements];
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates parser cursor and errors in place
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
