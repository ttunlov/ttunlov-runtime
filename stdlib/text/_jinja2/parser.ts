/**
 * `ttunlov:text/_jinja2/parser`: Recursive-descent Jinja2 parser producing
 * single-pass compiled AST templates. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type {
  BlockStatementNode,
  CallArgumentNode,
  CompareOperator,
  ComparisonPairNode,
  CompiledTemplate,
  ExpressionNode,
  FilterCallNode,
  IfBranchNode,
  MacroParameterNode,
  ParserState,
  StatementNode,
  Token,
  TokenType,
} from "ttunlov:text/_jinja2/types";
import { tokenizeTemplate } from "ttunlov:text/_jinja2/lexer";
import { TOKEN_TYPE } from "ttunlov:text/_jinja2/types";

const IF_STOP_TAGS: ReadonlySet<string> = new Set(["elif", "else", "endif"]);
const FOR_STOP_TAGS: ReadonlySet<string> = new Set(["else", "endfor"]);
const ENDFOR_STOP_TAGS: ReadonlySet<string> = new Set(["endfor"]);
const ENDIF_STOP_TAGS: ReadonlySet<string> = new Set(["endif"]);
const ENDSET_STOP_TAGS: ReadonlySet<string> = new Set(["endset"]);
const ENDWITH_STOP_TAGS: ReadonlySet<string> = new Set(["endwith"]);
const ENDFILTER_STOP_TAGS: ReadonlySet<string> = new Set(["endfilter"]);
const ENDMACRO_STOP_TAGS: ReadonlySet<string> = new Set(["endmacro"]);
const ENDCALL_STOP_TAGS: ReadonlySet<string> = new Set(["endcall"]);
const ENDBLOCK_STOP_TAGS: ReadonlySet<string> = new Set(["endblock"]);
const ENDAUTOESCAPE_STOP_TAGS: ReadonlySet<string> = new Set(["endautoescape"]);

/**
 * Tokenizes and parses a Jinja2 template source string into a reusable
 * {@link CompiledTemplate}.
 */
export function compileTemplate(source: string): CompiledTemplate {
  const tokens = tokenizeTemplate(source);
  const parser: ParserState = { tokens, position: 0 };
  const body = parseStatements(parser, undefined);
  if (peekToken(parser).type !== TOKEN_TYPE.eof) {
    const unexpected = peekToken(parser);
    throw new SyntaxError(
      `Unexpected token '${unexpected.value}' at line ${unexpected.line}, column ${unexpected.column}`,
    );
  }

  let extendsExpression: ExpressionNode | undefined;
  const blocks = new Map<string, BlockStatementNode>();
  collectTemplateMetadata(body, blocks, (expression) => {
    if (extendsExpression !== undefined) {
      throw new SyntaxError("Template cannot contain multiple 'extends' tags");
    }
    extendsExpression = expression;
  });

  return { blocks, body, extendsExpression };
}

function collectTemplateMetadata(
  statements: readonly StatementNode[],
  blocks: Map<string, BlockStatementNode>,
  onExtends: (expression: ExpressionNode) => void,
): void {
  for (const statement of statements) {
    if (statement.type === "extends") {
      onExtends(statement.template);
    } else if (statement.type === "block") {
      blocks.set(statement.name, statement);
      collectTemplateMetadata(statement.body, blocks, onExtends);
    } else if (statement.type === "if") {
      for (const branch of statement.branches) {
        collectTemplateMetadata(branch.body, blocks, onExtends);
      }
      collectTemplateMetadata(statement.elseBody, blocks, onExtends);
    } else if (statement.type === "for") {
      collectTemplateMetadata(statement.body, blocks, onExtends);
      collectTemplateMetadata(statement.elseBody, blocks, onExtends);
    } else if (
      statement.type === "with" ||
      statement.type === "filterBlock" ||
      statement.type === "autoescape"
    ) {
      collectTemplateMetadata(statement.body, blocks, onExtends);
    }
  }
}

function peekToken(parser: ParserState, offset = 0): Token {
  const targetIndex = parser.position + offset;
  if (targetIndex < parser.tokens.length) {
    return parser.tokens[targetIndex] as Token;
  }
  return parser.tokens[parser.tokens.length - 1] as Token;
}

function advanceToken(parser: ParserState): Token {
  const current = peekToken(parser);
  if (parser.position < parser.tokens.length - 1) {
    parser.position += 1;
  }
  return current;
}

function expectToken(parser: ParserState, type: TokenType, value?: string): Token {
  const current = peekToken(parser);
  if (current.type !== type || (value !== undefined && current.value !== value)) {
    const expected = value !== undefined ? `'${value}'` : type;
    throw new SyntaxError(
      `Expected ${expected} but found '${current.value || current.type}' at line ${current.line}, column ${current.column}`,
    );
  }
  return advanceToken(parser);
}

function matchKeyword(parser: ParserState, keyword: string): boolean {
  const current = peekToken(parser);
  if (current.type === TOKEN_TYPE.identifier && current.value === keyword) {
    advanceToken(parser);
    return true;
  }
  return false;
}

function matchPunctuation(parser: ParserState, symbol: string): boolean {
  const current = peekToken(parser);
  if (current.type === TOKEN_TYPE.punctuation && current.value === symbol) {
    advanceToken(parser);
    return true;
  }
  return false;
}

function matchOperator(parser: ParserState, symbol: string): boolean {
  const current = peekToken(parser);
  if (current.type === TOKEN_TYPE.operator && current.value === symbol) {
    advanceToken(parser);
    return true;
  }
  return false;
}

function parseStatements(
  parser: ParserState,
  stopKeywords: ReadonlySet<string> | undefined,
): StatementNode[] {
  const statements: StatementNode[] = [];

  while (peekToken(parser).type !== TOKEN_TYPE.eof) {
    const current = peekToken(parser);
    if (current.type === TOKEN_TYPE.text) {
      advanceToken(parser);
      statements.push({ type: "text", value: current.value });
      continue;
    }

    if (current.type === TOKEN_TYPE.varStart) {
      advanceToken(parser);
      const expression = parseExpression(parser);
      expectToken(parser, TOKEN_TYPE.varEnd);
      statements.push({ type: "output", expression });
      continue;
    }

    if (current.type === TOKEN_TYPE.blockStart) {
      const tagToken = peekToken(parser, 1);
      if (
        stopKeywords !== undefined &&
        tagToken.type === TOKEN_TYPE.identifier &&
        stopKeywords.has(tagToken.value)
      ) {
        break;
      }
      statements.push(parseBlockStatement(parser));
      continue;
    }

    throw new SyntaxError(
      `Unexpected token '${current.value}' at line ${current.line}, column ${current.column}`,
    );
  }

  return statements;
}

function parseBlockStatement(parser: ParserState): StatementNode {
  const startToken = expectToken(parser, TOKEN_TYPE.blockStart);
  const tagToken = expectToken(parser, TOKEN_TYPE.identifier);

  switch (tagToken.value) {
    case "if":
      return parseIfStatement(parser, startToken);
    case "for":
      return parseForStatement(parser, startToken);
    case "set":
      return parseSetStatement(parser, startToken);
    case "with":
      return parseWithStatement(parser, startToken);
    case "filter":
      return parseFilterBlockStatement(parser, startToken);
    case "macro":
      return parseMacroStatement(parser, startToken);
    case "call":
      return parseCallBlockStatement(parser, startToken);
    case "extends":
      return parseExtendsStatement(parser);
    case "block":
      return parseBlockTagStatement(parser, startToken);
    case "include":
      return parseIncludeStatement(parser);
    case "do":
      return parseDoStatement(parser);
    case "autoescape":
      return parseAutoescapeStatement(parser, startToken);
    default:
      throw new SyntaxError(
        `Unknown tag '${tagToken.value}' at line ${tagToken.line}, column ${tagToken.column}`,
      );
  }
}

function parseIfStatement(parser: ParserState, startToken: Token): StatementNode {
  const branches: IfBranchNode[] = [];
  const firstTest = parseExpression(parser);
  expectToken(parser, TOKEN_TYPE.blockEnd);
  const firstBody = parseStatements(parser, IF_STOP_TAGS);
  branches.push({ test: firstTest, body: firstBody });

  let elseBody: StatementNode[] = [];
  let closed = false;

  while (peekToken(parser).type === TOKEN_TYPE.blockStart) {
    advanceToken(parser);
    const nextTag = expectToken(parser, TOKEN_TYPE.identifier);
    if (nextTag.value === "elif") {
      const test = parseExpression(parser);
      expectToken(parser, TOKEN_TYPE.blockEnd);
      const body = parseStatements(parser, IF_STOP_TAGS);
      branches.push({ test, body });
    } else if (nextTag.value === "else") {
      expectToken(parser, TOKEN_TYPE.blockEnd);
      elseBody = parseStatements(parser, ENDIF_STOP_TAGS);
    } else if (nextTag.value === "endif") {
      expectToken(parser, TOKEN_TYPE.blockEnd);
      closed = true;
      break;
    } else {
      throw new SyntaxError(
        `Unexpected tag '${nextTag.value}' in 'if' block at line ${nextTag.line}, column ${nextTag.column}`,
      );
    }
  }

  if (!closed) {
    throw new SyntaxError(
      `Unclosed 'if' tag starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }

  return { type: "if", branches, elseBody };
}

function parseForStatement(parser: ParserState, startToken: Token): StatementNode {
  const targets: string[] = [];
  const firstTarget = expectToken(parser, TOKEN_TYPE.identifier);
  targets.push(firstTarget.value);
  while (matchPunctuation(parser, ",")) {
    targets.push(expectToken(parser, TOKEN_TYPE.identifier).value);
  }
  expectToken(parser, TOKEN_TYPE.identifier, "in");
  const iterable = parseExpressionNoConditional(parser);

  let filter: ExpressionNode | undefined;
  if (matchKeyword(parser, "if")) {
    filter = parseExpression(parser);
  }
  const recursive = matchKeyword(parser, "recursive");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, FOR_STOP_TAGS);
  let elseBody: StatementNode[] = [];
  let closed = false;

  while (peekToken(parser).type === TOKEN_TYPE.blockStart) {
    advanceToken(parser);
    const nextTag = expectToken(parser, TOKEN_TYPE.identifier);
    if (nextTag.value === "else") {
      expectToken(parser, TOKEN_TYPE.blockEnd);
      elseBody = parseStatements(parser, ENDFOR_STOP_TAGS);
    } else if (nextTag.value === "endfor") {
      expectToken(parser, TOKEN_TYPE.blockEnd);
      closed = true;
      break;
    } else {
      throw new SyntaxError(
        `Unexpected tag '${nextTag.value}' in 'for' block at line ${nextTag.line}, column ${nextTag.column}`,
      );
    }
  }

  if (!closed) {
    throw new SyntaxError(
      `Unclosed 'for' tag starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }

  return { type: "for", targets, iterable, filter, recursive, body, elseBody };
}

function parseSetStatement(parser: ParserState, startToken: Token): StatementNode {
  const firstTarget = expectToken(parser, TOKEN_TYPE.identifier).value;

  if (matchPunctuation(parser, ".")) {
    const attribute = expectToken(parser, TOKEN_TYPE.identifier).value;
    expectToken(parser, TOKEN_TYPE.operator, "=");
    const value = parseExpression(parser);
    expectToken(parser, TOKEN_TYPE.blockEnd);
    return { type: "set", targets: [firstTarget], attribute, value };
  }

  const targets: string[] = [firstTarget];
  while (matchPunctuation(parser, ",")) {
    targets.push(expectToken(parser, TOKEN_TYPE.identifier).value);
  }

  if (matchOperator(parser, "=")) {
    const value = parseExpression(parser);
    expectToken(parser, TOKEN_TYPE.blockEnd);
    return { type: "set", targets, attribute: undefined, value };
  }

  if (targets.length !== 1) {
    throw new SyntaxError(
      `Block 'set' only accepts a single variable name at line ${startToken.line}, column ${startToken.column}`,
    );
  }

  const filters: FilterCallNode[] = [];
  while (matchPunctuation(parser, "|")) {
    filters.push(parseFilterCall(parser));
  }
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, ENDSET_STOP_TAGS);
  if (peekToken(parser).type !== TOKEN_TYPE.blockStart) {
    throw new SyntaxError(
      `Unclosed 'set' block starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  advanceToken(parser);
  expectToken(parser, TOKEN_TYPE.identifier, "endset");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return { type: "setBlock", target: firstTarget, filters, body };
}

function parseWithStatement(parser: ParserState, startToken: Token): StatementNode {
  const assignments: { readonly name: string; readonly value: ExpressionNode }[] = [];
  while (peekToken(parser).type !== TOKEN_TYPE.blockEnd) {
    const name = expectToken(parser, TOKEN_TYPE.identifier).value;
    expectToken(parser, TOKEN_TYPE.operator, "=");
    const value = parseExpression(parser);
    assignments.push({ name, value });
    if (!matchPunctuation(parser, ",")) {
      break;
    }
  }
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, ENDWITH_STOP_TAGS);
  if (peekToken(parser).type !== TOKEN_TYPE.blockStart) {
    throw new SyntaxError(
      `Unclosed 'with' block starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  advanceToken(parser);
  expectToken(parser, TOKEN_TYPE.identifier, "endwith");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return { type: "with", assignments, body };
}

function parseFilterBlockStatement(parser: ParserState, startToken: Token): StatementNode {
  const filters: FilterCallNode[] = [parseFilterCall(parser)];
  while (matchPunctuation(parser, "|")) {
    filters.push(parseFilterCall(parser));
  }
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, ENDFILTER_STOP_TAGS);
  if (peekToken(parser).type !== TOKEN_TYPE.blockStart) {
    throw new SyntaxError(
      `Unclosed 'filter' block starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  advanceToken(parser);
  expectToken(parser, TOKEN_TYPE.identifier, "endfilter");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return { type: "filterBlock", filters, body };
}

function parseParameterList(parser: ParserState): MacroParameterNode[] {
  const parameters: MacroParameterNode[] = [];
  expectToken(parser, TOKEN_TYPE.punctuation, "(");
  while (!matchPunctuation(parser, ")")) {
    const name = expectToken(parser, TOKEN_TYPE.identifier).value;
    let defaultValue: ExpressionNode | undefined;
    if (matchOperator(parser, "=")) {
      defaultValue = parseExpression(parser);
    }
    parameters.push({ name, defaultValue });
    if (!matchPunctuation(parser, ",")) {
      expectToken(parser, TOKEN_TYPE.punctuation, ")");
      break;
    }
  }
  return parameters;
}

function parseMacroStatement(parser: ParserState, startToken: Token): StatementNode {
  const name = expectToken(parser, TOKEN_TYPE.identifier).value;
  const parameters = parseParameterList(parser);
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, ENDMACRO_STOP_TAGS);
  if (peekToken(parser).type !== TOKEN_TYPE.blockStart) {
    throw new SyntaxError(
      `Unclosed 'macro' block starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  advanceToken(parser);
  expectToken(parser, TOKEN_TYPE.identifier, "endmacro");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return { type: "macro", name, parameters, body };
}

function parseCallBlockStatement(parser: ParserState, startToken: Token): StatementNode {
  let callerParameters: MacroParameterNode[] = [];
  if (peekToken(parser).type === TOKEN_TYPE.punctuation && peekToken(parser).value === "(") {
    callerParameters = parseParameterList(parser);
  }
  const callExpression = parseExpression(parser);
  if (callExpression.type !== "call") {
    throw new SyntaxError(
      `Expected macro call in 'call' block at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, ENDCALL_STOP_TAGS);
  if (peekToken(parser).type !== TOKEN_TYPE.blockStart) {
    throw new SyntaxError(
      `Unclosed 'call' block starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  advanceToken(parser);
  expectToken(parser, TOKEN_TYPE.identifier, "endcall");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return {
    type: "callBlock",
    callee: callExpression.callee,
    arguments: callExpression.arguments,
    callerParameters,
    body,
  };
}

function parseExtendsStatement(parser: ParserState): StatementNode {
  const template = parseExpression(parser);
  expectToken(parser, TOKEN_TYPE.blockEnd);
  return { type: "extends", template };
}

function parseBlockTagStatement(parser: ParserState, startToken: Token): BlockStatementNode {
  const name = expectToken(parser, TOKEN_TYPE.identifier).value;
  const scoped = matchKeyword(parser, "scoped");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, ENDBLOCK_STOP_TAGS);
  if (peekToken(parser).type !== TOKEN_TYPE.blockStart) {
    throw new SyntaxError(
      `Unclosed 'block' '${name}' starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  advanceToken(parser);
  expectToken(parser, TOKEN_TYPE.identifier, "endblock");
  if (peekToken(parser).type === TOKEN_TYPE.identifier) {
    const endName = advanceToken(parser).value;
    if (endName !== name) {
      throw new SyntaxError(
        `Mismatched endblock name '${endName}', expected '${name}' at line ${startToken.line}`,
      );
    }
  }
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return { type: "block", name, scoped, body };
}

function parseIncludeStatement(parser: ParserState): StatementNode {
  const template = parseExpression(parser);
  let ignoreMissing = false;
  let withContext = true;

  if (matchKeyword(parser, "ignore")) {
    expectToken(parser, TOKEN_TYPE.identifier, "missing");
    ignoreMissing = true;
  }
  if (matchKeyword(parser, "with")) {
    expectToken(parser, TOKEN_TYPE.identifier, "context");
    withContext = true;
  } else if (matchKeyword(parser, "without")) {
    expectToken(parser, TOKEN_TYPE.identifier, "context");
    withContext = false;
  }
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return { type: "include", template, ignoreMissing, withContext };
}

function parseDoStatement(parser: ParserState): StatementNode {
  const expression = parseExpression(parser);
  expectToken(parser, TOKEN_TYPE.blockEnd);
  return { type: "do", expression };
}

function parseAutoescapeStatement(parser: ParserState, startToken: Token): StatementNode {
  const enabled = parseExpression(parser);
  expectToken(parser, TOKEN_TYPE.blockEnd);

  const body = parseStatements(parser, ENDAUTOESCAPE_STOP_TAGS);
  if (peekToken(parser).type !== TOKEN_TYPE.blockStart) {
    throw new SyntaxError(
      `Unclosed 'autoescape' block starting at line ${startToken.line}, column ${startToken.column}`,
    );
  }
  advanceToken(parser);
  expectToken(parser, TOKEN_TYPE.identifier, "endautoescape");
  expectToken(parser, TOKEN_TYPE.blockEnd);

  return { type: "autoescape", enabled, body };
}

function parseExpression(parser: ParserState): ExpressionNode {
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

function parseExpressionNoConditional(parser: ParserState): ExpressionNode {
  return parseOrExpression(parser);
}

function parseOrExpression(parser: ParserState): ExpressionNode {
  let left = parseAndExpression(parser);
  while (matchKeyword(parser, "or")) {
    const right = parseAndExpression(parser);
    left = { type: "logical", operator: "or", left, right };
  }
  return left;
}

function parseAndExpression(parser: ParserState): ExpressionNode {
  let left = parseNotExpression(parser);
  while (matchKeyword(parser, "and")) {
    const right = parseNotExpression(parser);
    left = { type: "logical", operator: "and", left, right };
  }
  return left;
}

function parseNotExpression(parser: ParserState): ExpressionNode {
  if (matchKeyword(parser, "not")) {
    return { type: "unary", operator: "not", operand: parseNotExpression(parser) };
  }
  return parseCompareExpression(parser);
}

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

function parseTildeExpression(parser: ParserState): ExpressionNode {
  let left = parseAdditiveExpression(parser);
  while (matchOperator(parser, "~")) {
    const right = parseAdditiveExpression(parser);
    left = { type: "binary", operator: "~", left, right };
  }
  return left;
}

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

function parseFilterCall(parser: ParserState): FilterCallNode {
  const name = expectToken(parser, TOKEN_TYPE.identifier).value;
  let args: CallArgumentNode[] = [];
  if (peekToken(parser).type === TOKEN_TYPE.punctuation && peekToken(parser).value === "(") {
    args = parseCallArguments(parser);
  }
  return { name, arguments: args };
}

function parseUnaryExpression(parser: ParserState): ExpressionNode {
  if (matchOperator(parser, "-")) {
    return { type: "unary", operator: "-", operand: parseUnaryExpression(parser) };
  }
  if (matchOperator(parser, "+")) {
    return { type: "unary", operator: "+", operand: parseUnaryExpression(parser) };
  }
  return parsePowerExpression(parser);
}

function parsePowerExpression(parser: ParserState): ExpressionNode {
  const base = parsePostfixExpression(parser);
  if (matchOperator(parser, "**")) {
    const exponent = parseUnaryExpression(parser);
    return { type: "binary", operator: "**", left: base, right: exponent };
  }
  return base;
}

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
    return { type: "index", object, index: start as ExpressionNode };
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
