/**
 * `ttunlov:text/_jinja2/parser`: Recursive-descent Jinja2 parser producing
 * single-pass compiled AST templates. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type {
  BlockStatementNode,
  CompiledTemplate,
  ExpressionNode,
  FilterCallNode,
  IfBranchNode,
  MacroParameterNode,
  ParserState,
  StatementNode,
  Token,
} from "ttunlov:text/_jinja2/types";
import { tokenizeTemplate } from "ttunlov:text/_jinja2/lexer";
import { TOKEN_TYPE } from "ttunlov:text/_jinja2/types";
import {
  advanceToken,
  expectToken,
  matchKeyword,
  matchOperator,
  matchPunctuation,
  parseExpression,
  parseExpressionNoConditional,
  parseFilterCall,
  peekToken,
} from "ttunlov:text/_jinja2/expression-parser";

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

  function collectMetadata(statements: readonly StatementNode[]): void {
    for (const statement of statements) {
      if (statement.type === "extends") {
        if (extendsExpression !== undefined) {
          throw new SyntaxError("Template cannot contain multiple 'extends' tags");
        }
        extendsExpression = statement.template;
      } else if (statement.type === "block") {
        blocks.set(statement.name, statement);
        collectMetadata(statement.body);
      } else if (statement.type === "if") {
        for (const branch of statement.branches) {
          collectMetadata(branch.body);
        }
        collectMetadata(statement.elseBody);
      } else if (statement.type === "for") {
        collectMetadata(statement.body);
        collectMetadata(statement.elseBody);
      } else if (
        statement.type === "with" ||
        statement.type === "filterBlock" ||
        statement.type === "autoescape"
      ) {
        collectMetadata(statement.body);
      }
    }
  }

  collectMetadata(body);

  return { blocks, body, extendsExpression };
}

function parseStatements(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
  parser: ParserState,
  stopKeywords: Readonly<ReadonlySet<string>> | undefined,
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseExtendsStatement(parser: ParserState): StatementNode {
  const template = parseExpression(parser);
  expectToken(parser, TOKEN_TYPE.blockEnd);
  return { type: "extends", template };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
function parseDoStatement(parser: ParserState): StatementNode {
  const expression = parseExpression(parser);
  expectToken(parser, TOKEN_TYPE.blockEnd);
  return { type: "do", expression };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances parser token cursor in place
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
