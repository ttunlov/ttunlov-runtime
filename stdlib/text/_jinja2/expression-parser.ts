/**
 * `ttunlov:text/_jinja2/expression-parser`: Recursive-descent Jinja2
 * expression parser and shared token-cursor primitives. Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */

import type {
  CallArgumentNode,
  CompareOperator,
  ComparisonPairNode,
  ExpressionNode,
  FilterCallNode,
  ParserState,
  Token,
  TokenType,
} from "ttunlov:text/_jinja2/types";
import { TOKEN_TYPE } from "ttunlov:text/_jinja2/types";

export function peekToken(parser: Readonly<ParserState>, offset = 0): Token {
  const targetIndex = parser.position + offset;
  const candidate =
    targetIndex < parser.tokens.length ? parser.tokens[targetIndex] : parser.tokens.at(-1);
  if (candidate === undefined) {
    throw new SyntaxError("Unexpected empty token stream");
  }
  return candidate;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function advanceToken(parser: ParserState): Token {
  const current = peekToken(parser);
  if (parser.position < parser.tokens.length - 1) {
    parser.position += 1;
  }
  return current;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function expectToken(parser: ParserState, type: TokenType, value?: string): Token {
  const current = peekToken(parser);
  if (current.type !== type || (value !== undefined && current.value !== value)) {
    const expected = value === undefined ? type : `'${value}'`;
    throw new SyntaxError(
      `Expected ${expected} but found '${current.value || current.type}' at line ${current.line}, column ${current.column}`,
    );
  }
  return advanceToken(parser);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function matchKeyword(parser: ParserState, keyword: string): boolean {
  const current = peekToken(parser);
  if (current.type === TOKEN_TYPE.identifier && current.value === keyword) {
    advanceToken(parser);
    return true;
  }
  return false;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function matchPunctuation(parser: ParserState, symbol: string): boolean {
  const current = peekToken(parser);
  if (current.type === TOKEN_TYPE.punctuation && current.value === symbol) {
    advanceToken(parser);
    return true;
  }
  return false;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function matchOperator(parser: ParserState, symbol: string): boolean {
  const current = peekToken(parser);
  if (current.type === TOKEN_TYPE.operator && current.value === symbol) {
    advanceToken(parser);
    return true;
  }
  return false;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function parseExpression(parser: ParserState): ExpressionNode {
  const consequent = parseOrExpression(parser);
  if (matchKeyword(parser, "if")) {
    const test = parseOrExpression(parser);
    let alternate: ExpressionNode | undefined;
    if (matchKeyword(parser, "else")) {
      alternate = parseExpression(parser);
    }
    return { type: "conditional", consequent, test, alternate };
  }
  return consequent;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function parseExpressionNoConditional(parser: ParserState): ExpressionNode {
  return parseOrExpression(parser);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
export function parseFilterCall(parser: ParserState): FilterCallNode {
  const name = expectToken(parser, TOKEN_TYPE.identifier).value;
  let args: CallArgumentNode[] = [];
  if (peekToken(parser).type === TOKEN_TYPE.punctuation && peekToken(parser).value === "(") {
    args = parseCallArguments(parser);
  }
  return { name, arguments: args };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseOrExpression(parser: ParserState): ExpressionNode {
  let left = parseAndExpression(parser);
  while (matchKeyword(parser, "or")) {
    const right = parseAndExpression(parser);
    left = { type: "logical", operator: "or", left, right };
  }
  return left;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseAndExpression(parser: ParserState): ExpressionNode {
  let left = parseNotExpression(parser);
  while (matchKeyword(parser, "and")) {
    const right = parseNotExpression(parser);
    left = { type: "logical", operator: "and", left, right };
  }
  return left;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseNotExpression(parser: ParserState): ExpressionNode {
  if (matchKeyword(parser, "not")) {
    return { type: "unary", operator: "not", operand: parseNotExpression(parser) };
  }
  return parseCompareExpression(parser);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseCompareExpression(parser: ParserState): ExpressionNode {
  let left = parseTildeExpression(parser);

  while (true) {
    const current = peekToken(parser);

    if (current.type === TOKEN_TYPE.identifier && current.value === "is") {
      advanceToken(parser);
      const negated = matchKeyword(parser, "not");
      const testName = parseTestName(parser);
      const args = parseTestArguments(parser);
      left = { type: "test", value: left, testName, negated, arguments: args };
      continue;
    }

    const operator = matchCompareOperator(parser);
    if (operator === undefined) {
      break;
    }

    const comparisons: ComparisonPairNode[] = [{ operator, right: parseTildeExpression(parser) }];
    while (true) {
      const nextOperator = matchCompareOperator(parser);
      if (nextOperator === undefined) {
        break;
      }
      comparisons.push({ operator: nextOperator, right: parseTildeExpression(parser) });
    }
    left = { type: "compare", left, comparisons };
  }

  return left;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseTestName(parser: ParserState): string {
  const token = peekToken(parser);
  if (token.type === TOKEN_TYPE.identifier || token.type === TOKEN_TYPE.operator) {
    advanceToken(parser);
    return token.value;
  }
  throw new SyntaxError(
    `Expected test name after 'is' at line ${token.line}, column ${token.column}`,
  );
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseTestArguments(parser: ParserState): CallArgumentNode[] {
  if (peekToken(parser).type === TOKEN_TYPE.punctuation && peekToken(parser).value === "(") {
    return parseCallArguments(parser);
  }
  const next = peekToken(parser);
  if (next.type === TOKEN_TYPE.operator && (next.value === "-" || next.value === "+")) {
    return [{ name: undefined, value: parseUnaryExpression(parser) }];
  }
  if (
    next.type === TOKEN_TYPE.number ||
    next.type === TOKEN_TYPE.string ||
    (next.type === TOKEN_TYPE.punctuation && (next.value === "[" || next.value === "{")) ||
    (next.type === TOKEN_TYPE.identifier &&
      next.value !== "and" &&
      next.value !== "or" &&
      next.value !== "else" &&
      next.value !== "if" &&
      next.value !== "is" &&
      next.value !== "in" &&
      next.value !== "not")
  ) {
    return [{ name: undefined, value: parsePostfixExpression(parser) }];
  }
  return [];
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function matchCompareOperator(parser: ParserState): CompareOperator | undefined {
  const current = peekToken(parser);
  if (current.type === TOKEN_TYPE.operator) {
    const op = current.value;
    if (op === "==" || op === "!=" || op === "<" || op === "<=" || op === ">" || op === ">=") {
      advanceToken(parser);
      return op;
    }
  }
  if (current.type === TOKEN_TYPE.identifier) {
    if (current.value === "in") {
      advanceToken(parser);
      return "in";
    }
    if (current.value === "not") {
      const following = peekToken(parser, 1);
      if (following.type === TOKEN_TYPE.identifier && following.value === "in") {
        advanceToken(parser);
        advanceToken(parser);
        return "not in";
      }
    }
  }
  return undefined;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseTildeExpression(parser: ParserState): ExpressionNode {
  let left = parseAdditiveExpression(parser);
  while (matchOperator(parser, "~")) {
    const right = parseAdditiveExpression(parser);
    left = { type: "binary", operator: "~", left, right };
  }
  return left;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseAdditiveExpression(parser: ParserState): ExpressionNode {
  let left = parseMultiplicativeExpression(parser);
  while (true) {
    if (matchOperator(parser, "+")) {
      left = { type: "binary", operator: "+", left, right: parseMultiplicativeExpression(parser) };
    } else if (matchOperator(parser, "-")) {
      left = { type: "binary", operator: "-", left, right: parseMultiplicativeExpression(parser) };
    } else {
      break;
    }
  }
  return left;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseMultiplicativeExpression(parser: ParserState): ExpressionNode {
  let left = parseFilterExpression(parser);
  while (true) {
    if (matchOperator(parser, "*")) {
      left = { type: "binary", operator: "*", left, right: parseFilterExpression(parser) };
    } else if (matchOperator(parser, "/")) {
      left = { type: "binary", operator: "/", left, right: parseFilterExpression(parser) };
    } else if (matchOperator(parser, "//")) {
      left = { type: "binary", operator: "//", left, right: parseFilterExpression(parser) };
    } else if (matchOperator(parser, "%")) {
      left = { type: "binary", operator: "%", left, right: parseFilterExpression(parser) };
    } else {
      break;
    }
  }
  return left;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseFilterExpression(parser: ParserState): ExpressionNode {
  let target = parseUnaryExpression(parser);
  while (matchPunctuation(parser, "|")) {
    const filter = parseFilterCall(parser);
    target = {
      type: "filter",
      target,
      filterName: filter.name,
      arguments: filter.arguments,
    };
  }
  return target;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseUnaryExpression(parser: ParserState): ExpressionNode {
  if (matchOperator(parser, "-")) {
    return { type: "unary", operator: "-", operand: parseUnaryExpression(parser) };
  }
  if (matchOperator(parser, "+")) {
    return { type: "unary", operator: "+", operand: parseUnaryExpression(parser) };
  }
  return parsePowerExpression(parser);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parsePowerExpression(parser: ParserState): ExpressionNode {
  const base = parsePostfixExpression(parser);
  if (matchOperator(parser, "**")) {
    const exponent = parseUnaryExpression(parser);
    return { type: "binary", operator: "**", left: base, right: exponent };
  }
  return base;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parsePostfixExpression(parser: ParserState): ExpressionNode {
  let current = parsePrimaryExpression(parser);

  while (true) {
    if (matchPunctuation(parser, ".")) {
      const propertyToken = peekToken(parser);
      if (
        propertyToken.type === TOKEN_TYPE.identifier ||
        propertyToken.type === TOKEN_TYPE.number
      ) {
        advanceToken(parser);
        current = { type: "member", object: current, property: propertyToken.value };
        continue;
      }
      throw new SyntaxError(
        `Expected property name after '.' at line ${propertyToken.line}, column ${propertyToken.column}`,
      );
    }

    if (matchPunctuation(parser, "[")) {
      current = parseBracketAccess(parser, current);
      continue;
    }

    if (peekToken(parser).type === TOKEN_TYPE.punctuation && peekToken(parser).value === "(") {
      const args = parseCallArguments(parser);
      current = { type: "call", callee: current, arguments: args };
      continue;
    }

    break;
  }

  return current;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseBracketAccess(parser: ParserState, object: ExpressionNode): ExpressionNode {
  let start: ExpressionNode | undefined;
  let isSlice = false;

  if (peekToken(parser).type === TOKEN_TYPE.punctuation && peekToken(parser).value === ":") {
    isSlice = true;
  } else {
    start = parseExpression(parser);
    if (peekToken(parser).type === TOKEN_TYPE.punctuation && peekToken(parser).value === ":") {
      isSlice = true;
    }
  }

  if (!isSlice) {
    expectToken(parser, TOKEN_TYPE.punctuation, "]");
    if (start === undefined) {
      throw new SyntaxError("Expected index expression inside brackets");
    }
    return { type: "index", object, index: start };
  }

  expectToken(parser, TOKEN_TYPE.punctuation, ":");
  let stop: ExpressionNode | undefined;
  let step: ExpressionNode | undefined;

  const afterFirstColon = peekToken(parser);
  if (!(
    afterFirstColon.type === TOKEN_TYPE.punctuation &&
    (afterFirstColon.value === ":" || afterFirstColon.value === "]")
  )) {
    stop = parseExpression(parser);
  }

  if (matchPunctuation(parser, ":")) {
    const afterSecondColon = peekToken(parser);
    if (!(afterSecondColon.type === TOKEN_TYPE.punctuation && afterSecondColon.value === "]")) {
      step = parseExpression(parser);
    }
  }

  expectToken(parser, TOKEN_TYPE.punctuation, "]");
  return { type: "slice", object, start, stop, step };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseCallArguments(parser: ParserState): CallArgumentNode[] {
  const args: CallArgumentNode[] = [];
  expectToken(parser, TOKEN_TYPE.punctuation, "(");

  while (!matchPunctuation(parser, ")")) {
    const current = peekToken(parser);
    const next = peekToken(parser, 1);
    if (
      current.type === TOKEN_TYPE.identifier &&
      next.type === TOKEN_TYPE.operator &&
      next.value === "="
    ) {
      advanceToken(parser);
      advanceToken(parser);
      const value = parseExpression(parser);
      args.push({ name: current.value, value });
    } else {
      const value = parseExpression(parser);
      args.push({ name: undefined, value });
    }

    if (!matchPunctuation(parser, ",")) {
      expectToken(parser, TOKEN_TYPE.punctuation, ")");
      break;
    }
  }

  return args;
}

function parseNumberValue(rawNumber: string): number {
  const cleaned = rawNumber.replaceAll("_", "");
  if (cleaned.startsWith("0x") || cleaned.startsWith("0X")) {
    return Number.parseInt(cleaned.slice(2), 16);
  }
  if (cleaned.startsWith("0o") || cleaned.startsWith("0O")) {
    return Number.parseInt(cleaned.slice(2), 8);
  }
  if (cleaned.startsWith("0b") || cleaned.startsWith("0B")) {
    return Number.parseInt(cleaned.slice(2), 2);
  }
  return Number(cleaned);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parsePrimaryExpression(parser: ParserState): ExpressionNode {
  const token = peekToken(parser);

  if (token.type === TOKEN_TYPE.number) {
    advanceToken(parser);
    return { type: "literal", value: parseNumberValue(token.value) };
  }

  if (token.type === TOKEN_TYPE.string) {
    advanceToken(parser);
    let combined = token.value;
    while (peekToken(parser).type === TOKEN_TYPE.string) {
      combined += advanceToken(parser).value;
    }
    return { type: "literal", value: combined };
  }

  if (token.type === TOKEN_TYPE.identifier) {
    advanceToken(parser);
    if (token.value === "true" || token.value === "True") {
      return { type: "literal", value: true };
    }
    if (token.value === "false" || token.value === "False") {
      return { type: "literal", value: false };
    }
    if (token.value === "none" || token.value === "None") {
      return { type: "literal", value: null };
    }
    return { type: "identifier", name: token.value };
  }

  if (token.type === TOKEN_TYPE.punctuation && token.value === "(") {
    advanceToken(parser);
    if (matchPunctuation(parser, ")")) {
      return { type: "list", elements: [] };
    }
    const first = parseExpression(parser);
    if (matchPunctuation(parser, ",")) {
      const elements: ExpressionNode[] = [first];
      while (!matchPunctuation(parser, ")")) {
        elements.push(parseExpression(parser));
        if (!matchPunctuation(parser, ",")) {
          expectToken(parser, TOKEN_TYPE.punctuation, ")");
          break;
        }
      }
      return { type: "list", elements };
    }
    expectToken(parser, TOKEN_TYPE.punctuation, ")");
    return first;
  }

  if (token.type === TOKEN_TYPE.punctuation && token.value === "[") {
    advanceToken(parser);
    const elements: ExpressionNode[] = [];
    while (!matchPunctuation(parser, "]")) {
      elements.push(parseExpression(parser));
      if (!matchPunctuation(parser, ",")) {
        expectToken(parser, TOKEN_TYPE.punctuation, "]");
        break;
      }
    }
    return { type: "list", elements };
  }

  if (token.type === TOKEN_TYPE.punctuation && token.value === "{") {
    advanceToken(parser);
    const entries: { readonly key: ExpressionNode; readonly value: ExpressionNode }[] = [];
    while (!matchPunctuation(parser, "}")) {
      const key = parseExpression(parser);
      expectToken(parser, TOKEN_TYPE.punctuation, ":");
      const value = parseExpression(parser);
      entries.push({ key, value });
      if (!matchPunctuation(parser, ",")) {
        expectToken(parser, TOKEN_TYPE.punctuation, "}");
        break;
      }
    }
    return { type: "dict", entries };
  }

  throw new SyntaxError(
    `Unexpected token '${token.value || token.type}' at line ${token.line}, column ${token.column}`,
  );
}
