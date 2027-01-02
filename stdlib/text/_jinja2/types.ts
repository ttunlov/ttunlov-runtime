/**
 * `ttunlov:text/_jinja2/types`: Shared internal types, AST definitions,
 * constants, and value helper re-exports for `stdlib/text/_jinja2/*`. Not part
 * of the public API surface.
 *
 * @module
 * @internal
 */

/** Internal template name used by single-source compiled templates. */
export const SINGLE_TEMPLATE_NAME = "__template__";

/** Maximum allowed template include, extends, and macro recursion depth. */
export const MAXIMUM_RENDER_DEPTH = 64;

/** Maximum allowed length produced by the built-in `range()` function. */
export const MAXIMUM_RANGE_LENGTH = 1_000_000;

/** Maximum allowed length produced by string or array repetition (`*`). */
export const MAXIMUM_REPEAT_LENGTH = 1_000_000;

/** Internal symbol tag marking pre-escaped HTML-safe string values. */
export const SAFE_STRING_TAG: unique symbol = Symbol("Jinja2SafeString");

/** Internal symbol tag marking callable macros, methods, and built-ins. */
export const CALLABLE_TAG: unique symbol = Symbol("Jinja2Callable");

/** Prototype-related property names blocked from template lookup and assignment. */
export const BLOCKED_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

/** Token kind constants emitted by the Jinja2 lexer. */
export const TOKEN_TYPE = {
  text: "text",
  varStart: "varStart",
  varEnd: "varEnd",
  blockStart: "blockStart",
  blockEnd: "blockEnd",
  identifier: "identifier",
  number: "number",
  string: "string",
  operator: "operator",
  punctuation: "punctuation",
  eof: "eof",
} as const;

/** Union of all token kind literals. */
export type TokenType = (typeof TOKEN_TYPE)[keyof typeof TOKEN_TYPE];

/** Lexical token with 1-based source line and column positions. */
export interface Token {
  readonly column: number;
  readonly line: number;
  readonly type: TokenType;
  readonly value: string;
}

/** Positional or keyword argument node inside a call or filter expression. */
export interface CallArgumentNode {
  readonly name: string | undefined;
  readonly value: ExpressionNode;
}

/** Filter invocation node attached to `set` blocks and `filter` blocks. */
export interface FilterCallNode {
  readonly arguments: readonly CallArgumentNode[];
  readonly name: string;
}

/** Binary arithmetic and string concatenation operators. */
export type BinaryOperator = "+" | "-" | "*" | "/" | "//" | "%" | "**" | "~";

/** Comparison and membership operators. */
export type CompareOperator = "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "not in";

/** Single right-hand clause inside a chained comparison expression. */
export interface ComparisonPairNode {
  readonly operator: CompareOperator;
  readonly right: ExpressionNode;
}

/** AST node union for all Jinja2 expressions. */
export type ExpressionNode =
  | { readonly type: "literal"; readonly value: unknown }
  | { readonly name: string; readonly type: "identifier" }
  | { readonly elements: readonly ExpressionNode[]; readonly type: "list" }
  | {
      readonly entries: readonly { readonly key: ExpressionNode; readonly value: ExpressionNode }[];
      readonly type: "dict";
    }
  | { readonly object: ExpressionNode; readonly property: string; readonly type: "member" }
  | { readonly index: ExpressionNode; readonly object: ExpressionNode; readonly type: "index" }
  | {
      readonly object: ExpressionNode;
      readonly start: ExpressionNode | undefined;
      readonly step: ExpressionNode | undefined;
      readonly stop: ExpressionNode | undefined;
      readonly type: "slice";
    }
  | {
      readonly operand: ExpressionNode;
      readonly operator: "-" | "+" | "not";
      readonly type: "unary";
    }
  | {
      readonly left: ExpressionNode;
      readonly operator: BinaryOperator;
      readonly right: ExpressionNode;
      readonly type: "binary";
    }
  | {
      readonly left: ExpressionNode;
      readonly operator: "and" | "or";
      readonly right: ExpressionNode;
      readonly type: "logical";
    }
  | {
      readonly comparisons: readonly ComparisonPairNode[];
      readonly left: ExpressionNode;
      readonly type: "compare";
    }
  | {
      readonly arguments: readonly CallArgumentNode[];
      readonly negated: boolean;
      readonly testName: string;
      readonly type: "test";
      readonly value: ExpressionNode;
    }
  | {
      readonly alternate: ExpressionNode | undefined;
      readonly consequent: ExpressionNode;
      readonly test: ExpressionNode;
      readonly type: "conditional";
    }
  | {
      readonly arguments: readonly CallArgumentNode[];
      readonly callee: ExpressionNode;
      readonly type: "call";
    }
  | {
      readonly arguments: readonly CallArgumentNode[];
      readonly filterName: string;
      readonly target: ExpressionNode;
      readonly type: "filter";
    };

/** Conditional branch node inside an `if` statement. */
export interface IfBranchNode {
  readonly body: readonly StatementNode[];
  readonly test: ExpressionNode;
}

/** Parameter declaration inside a `macro` or `call` block signature. */
export interface MacroParameterNode {
  readonly defaultValue: ExpressionNode | undefined;
  readonly name: string;
}

/** Named template inheritance block node. */
export interface BlockStatementNode {
  readonly body: readonly StatementNode[];
  readonly name: string;
  readonly scoped: boolean;
  readonly type: "block";
}

/** AST node union for all Jinja2 statements. */
export type StatementNode =
  | { readonly type: "text"; readonly value: string }
  | { readonly expression: ExpressionNode; readonly type: "output" }
  | {
      readonly branches: readonly IfBranchNode[];
      readonly elseBody: readonly StatementNode[];
      readonly type: "if";
    }
  | {
      readonly body: readonly StatementNode[];
      readonly elseBody: readonly StatementNode[];
      readonly filter: ExpressionNode | undefined;
      readonly iterable: ExpressionNode;
      readonly recursive: boolean;
      readonly targets: readonly string[];
      readonly type: "for";
    }
  | {
      readonly attribute: string | undefined;
      readonly targets: readonly string[];
      readonly type: "set";
      readonly value: ExpressionNode;
    }
  | {
      readonly body: readonly StatementNode[];
      readonly filters: readonly FilterCallNode[];
      readonly target: string;
      readonly type: "setBlock";
    }
  | {
      readonly assignments: readonly { readonly name: string; readonly value: ExpressionNode }[];
      readonly body: readonly StatementNode[];
      readonly type: "with";
    }
  | {
      readonly body: readonly StatementNode[];
      readonly filters: readonly FilterCallNode[];
      readonly type: "filterBlock";
    }
  | {
      readonly body: readonly StatementNode[];
      readonly name: string;
      readonly parameters: readonly MacroParameterNode[];
      readonly type: "macro";
    }
  | {
      readonly arguments: readonly CallArgumentNode[];
      readonly body: readonly StatementNode[];
      readonly callee: ExpressionNode;
      readonly callerParameters: readonly MacroParameterNode[];
      readonly type: "callBlock";
    }
  | { readonly template: ExpressionNode; readonly type: "extends" }
  | BlockStatementNode
  | {
      readonly ignoreMissing: boolean;
      readonly template: ExpressionNode;
      readonly type: "include";
      readonly withContext: boolean;
    }
  | { readonly expression: ExpressionNode; readonly type: "do" }
  | {
      readonly body: readonly StatementNode[];
      readonly enabled: ExpressionNode;
      readonly type: "autoescape";
    };

/** Compiled template AST with extracted block table and optional `extends` expression. */
export interface CompiledTemplate {
  readonly blocks: Readonly<ReadonlyMap<string, BlockStatementNode>>;
  readonly body: readonly StatementNode[];
  readonly extendsExpression: ExpressionNode | undefined;
}

/** Branded wrapper for strings that bypass HTML auto-escaping. */
export interface SafeString {
  readonly [SAFE_STRING_TAG]: true;
  readonly value: string;
}

/** Internal callable signature invoked by template expressions. */
export type InternalCallable = (
  positionalArguments: readonly unknown[],
  keywordArguments: Readonly<Record<string, unknown>> | undefined,
  caller: InternalCallable | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
) => unknown;

/** Tagged object wrapper around an {@link InternalCallable}. */
export interface TaggedCallable {
  readonly [CALLABLE_TAG]: InternalCallable;
}

/** Read-only view of a lexical variable scope frame. */
export interface ReadonlyScopeFrame {
  readonly parent: ReadonlyScopeFrame | undefined;
  readonly values: Readonly<ReadonlyMap<string, unknown>>;
}

/** Lexical variable scope frame linked to its enclosing parent frame. */
export interface ScopeFrame extends ReadonlyScopeFrame {
  readonly parent: ReadonlyScopeFrame | undefined;
  readonly values: Map<string, unknown>;
}

/** Internal signature matching custom template functions. */
export type TemplateFunctionHandler = (...args: readonly unknown[]) => unknown;

/** Internal signature matching custom template filters. */
export type TemplateFilterHandler = (value: unknown, ...args: readonly unknown[]) => unknown;

/** Options accepted when initializing an {@link EnvironmentState}. */
export interface EnvironmentInitOptions {
  readonly autoEscape?: boolean;
  readonly filters?: Readonly<Record<string, TemplateFilterHandler>>;
  readonly functions?: Readonly<Record<string, TemplateFunctionHandler>>;
  readonly templates?: Readonly<Record<string, string>>;
}

/** Read-only view of shared environment state used during template evaluation. */
export interface ReadonlyEnvironmentState {
  readonly autoEscape: boolean;
  readonly filters: Readonly<ReadonlyMap<string, TemplateFilterHandler>>;
  readonly functions: Readonly<ReadonlyMap<string, TemplateFunctionHandler>>;
  readonly templates: Readonly<ReadonlyMap<string, CompiledTemplate>>;
}

/** Mutable environment state shared across renders of an environment. */
export interface EnvironmentState extends ReadonlyEnvironmentState {
  readonly autoEscape: boolean;
  readonly filters: Map<string, TemplateFilterHandler>;
  readonly functions: Map<string, TemplateFunctionHandler>;
  readonly templates: Map<string, CompiledTemplate>;
}

/** Callback that dispatches a filter invocation during template evaluation. */
export type FilterInvoker = (
  filterName: string,
  target: unknown,
  positionalArguments: readonly unknown[],
  keywordArguments: Readonly<Record<string, unknown>> | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
) => unknown;

/** Callback that dispatches a built-in test predicate during template evaluation. */
export type TestInvoker = (
  testName: string,
  value: unknown,
  positionalArguments: readonly unknown[],
  keywordArguments: Readonly<Record<string, unknown>> | undefined,
) => boolean;

/** Per-render mutable execution state. */
export interface RenderState {
  readonly activeBlockDepths: Map<string, number>;
  autoEscape: boolean;
  readonly blockChains: Map<string, readonly BlockStatementNode[]>;
  readonly context: Readonly<Record<string, unknown>>;
  readonly environment: ReadonlyEnvironmentState;
  readonly invokeFilter: FilterInvoker;
  output: string[];
  renderDepth: number;
  readonly runTest: TestInvoker;
}

/** Mutable cursor state used while parsing a token stream. */
export interface ParserState {
  position: number;
  readonly tokens: readonly Token[];
}

/** Handler signature for built-in Jinja2 filters. */
export type BuiltinFilterHandler = (
  value: unknown,
  positionalArguments: readonly unknown[],
  keywordArguments: Readonly<Record<string, unknown>> | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
) => unknown;

/** Handler signature for built-in Jinja2 `is` tests. */
export type BuiltinTestHandler = (
  value: unknown,
  positionalArguments: readonly unknown[],
  keywordArguments: Readonly<Record<string, unknown>> | undefined,
) => boolean;

/** Handler signature for built-in Jinja2 global functions. */
export type BuiltinFunctionHandler = (
  positionalArguments: readonly unknown[],
  keywordArguments: Readonly<Record<string, unknown>> | undefined,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable per-render execution state
  state: RenderState,
) => unknown;

export { escapeHTML } from "ttunlov:richtext/html";
export { defineOwnProperty } from "ttunlov:shared/values";
export {
  compareValues,
  createTaggedCallable,
  formatRepr,
  getOption,
  isPlainRecord,
  isSafeString,
  isTaggedCallable,
  isTruthy,
  isValueIn,
  markSafe,
  replaceOccurrences,
  resolveAttributePath,
  resolveIndex,
  resolveMember,
  stringifyValue,
  toIterableArray,
  trimWithChars,
  unwrapSafe,
  valuesEqual,
} from "ttunlov:text/_jinja2/values";
