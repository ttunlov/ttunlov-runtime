/**
 * `ttunlov:text/_jinja2/types`: Shared internal types, AST definitions,
 * constants, and value helpers for `stdlib/text/_jinja2/*`. Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */

import { defineOwnProperty } from "ttunlov:shared/values";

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
export const TOKEN_TYPE: {
  readonly text: "text";
  readonly varStart: "varStart";
  readonly varEnd: "varEnd";
  readonly blockStart: "blockStart";
  readonly blockEnd: "blockEnd";
  readonly identifier: "identifier";
  readonly number: "number";
  readonly string: "string";
  readonly operator: "operator";
  readonly punctuation: "punctuation";
  readonly eof: "eof";
} = {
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
  readonly blocks: ReadonlyMap<string, BlockStatementNode>;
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
  state: RenderState,
) => unknown;

/** Tagged object wrapper around an {@link InternalCallable}. */
export interface TaggedCallable {
  readonly [CALLABLE_TAG]: InternalCallable;
}

/** Lexical variable scope frame linked to its enclosing parent frame. */
export interface ScopeFrame {
  readonly parent: ScopeFrame | undefined;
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

/** Mutable environment state shared across renders of an environment. */
export interface EnvironmentState {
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
  readonly environment: EnvironmentState;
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
  state: RenderState,
) => unknown;

const CHAR_DOUBLE_QUOTE = 34;
const CHAR_AMP = 38;
const CHAR_SINGLE_QUOTE = 39;
const CHAR_SLASH = 47;
const CHAR_LT = 60;
const CHAR_GT = 62;

/** Wraps `text` as an HTML-safe string that bypasses auto-escaping. */
export function markSafe(text: string): SafeString {
  return { [SAFE_STRING_TAG]: true, value: text };
}

/** Returns `true` when `candidate` is a {@link SafeString} wrapper. */
export function isSafeString(candidate: unknown): candidate is SafeString {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    (candidate as Partial<SafeString>)[SAFE_STRING_TAG] === true
  );
}

/** Unwraps a {@link SafeString} to its underlying string, returning other values unchanged. */
export function unwrapSafe(candidate: unknown): unknown {
  return isSafeString(candidate) ? candidate.value : candidate;
}

/** Returns `true` when `candidate` is an internal {@link TaggedCallable}. */
export function isTaggedCallable(candidate: unknown): candidate is TaggedCallable {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof (candidate as Partial<TaggedCallable>)[CALLABLE_TAG] === "function"
  );
}

/** Wraps an {@link InternalCallable} in a tagged callable object. */
export function createTaggedCallable(handler: InternalCallable): TaggedCallable {
  return { [CALLABLE_TAG]: handler };
}

/** Returns `true` for plain objects (`Object.prototype` or `null` prototype). */
export function isPlainRecord(candidate: unknown): candidate is Record<string, unknown> {
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    Array.isArray(candidate) ||
    isSafeString(candidate) ||
    isTaggedCallable(candidate)
  ) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(candidate);
  return prototype === Object.prototype || prototype === null;
}

/** Escapes HTML-significant characters (`&`, `<`, `>`, `"`, `'`, `/`) using single-pass span slicing. */
export function escapeHTML(text: string): string {
  const length = text.length;
  let firstSpecialIndex = -1;
  for (let index = 0; index < length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const code = text.charCodeAt(index);
    if (
      code === CHAR_AMP ||
      code === CHAR_LT ||
      code === CHAR_GT ||
      code === CHAR_DOUBLE_QUOTE ||
      code === CHAR_SINGLE_QUOTE ||
      code === CHAR_SLASH
    ) {
      firstSpecialIndex = index;
      break;
    }
  }
  if (firstSpecialIndex === -1) {
    return text;
  }

  const parts: string[] = [];
  let sliceStart = 0;
  for (let index = firstSpecialIndex; index < length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const code = text.charCodeAt(index);
    let replacement: string | undefined;
    if (code === CHAR_AMP) {
      replacement = "&amp;";
    } else if (code === CHAR_LT) {
      replacement = "&lt;";
    } else if (code === CHAR_GT) {
      replacement = "&gt;";
    } else if (code === CHAR_DOUBLE_QUOTE) {
      replacement = "&quot;";
    } else if (code === CHAR_SINGLE_QUOTE) {
      replacement = "&#x27;";
    } else if (code === CHAR_SLASH) {
      replacement = "&#x2f;";
    }
    if (replacement !== undefined) {
      if (index > sliceStart) {
        parts.push(text.slice(sliceStart, index));
      }
      parts.push(replacement);
      sliceStart = index + 1;
    }
  }
  if (sliceStart < length) {
    parts.push(text.slice(sliceStart));
  }
  return parts.join("");
}

/** Converts a template runtime value to its display string representation. */
export function stringifyValue(value: unknown): string {
  if (value === undefined) {
    return "";
  }
  if (value === null) {
    return "none";
  }
  if (isSafeString(value)) {
    return value.value;
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => formatRepr(entry)).join(", ")}]`;
  }
  if (isPlainRecord(value)) {
    const entries = Object.keys(value).map(
      (key) => `${JSON.stringify(key)}: ${formatRepr(value[key])}`,
    );
    return `{${entries.join(", ")}}`;
  }
  return String(value);
}

/** Formats a nested value for list and dict string representations. */
export function formatRepr(value: unknown): string {
  const unwrapped = unwrapSafe(value);
  if (typeof unwrapped === "string") {
    return JSON.stringify(unwrapped);
  }
  return stringifyValue(unwrapped);
}

/** Evaluates Jinja2 truthiness for a runtime value. */
export function isTruthy(value: unknown): boolean {
  const unwrapped = unwrapSafe(value);
  if (unwrapped === undefined || unwrapped === null || unwrapped === false) {
    return false;
  }
  if (unwrapped === true) {
    return true;
  }
  if (typeof unwrapped === "number") {
    return unwrapped !== 0 && !Number.isNaN(unwrapped);
  }
  if (typeof unwrapped === "string") {
    return unwrapped.length > 0;
  }
  if (Array.isArray(unwrapped)) {
    return unwrapped.length > 0;
  }
  if (unwrapped instanceof Map || unwrapped instanceof Set) {
    return unwrapped.size > 0;
  }
  if (isPlainRecord(unwrapped)) {
    return Object.keys(unwrapped).length > 0;
  }
  return true;
}

/** Compares two runtime values for deep structural equality. */
export function valuesEqual(leftRaw: unknown, rightRaw: unknown): boolean {
  const left = unwrapSafe(leftRaw);
  const right = unwrapSafe(rightRaw);
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!valuesEqual(left[index], right[index])) {
        return false;
      }
    }
    return true;
  }
  if (isPlainRecord(left) && isPlainRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    for (const key of leftKeys) {
      if (!Object.hasOwn(right, key) || !valuesEqual(left[key], right[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/** Compares two runtime values and returns `-1`, `0`, or `1` ordering. */
export function compareValues(leftRaw: unknown, rightRaw: unknown): number {
  const left = unwrapSafe(leftRaw);
  const right = unwrapSafe(rightRaw);
  if (typeof left === "number" && typeof right === "number") {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (typeof left === "string" && typeof right === "string") {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    const limit = Math.min(left.length, right.length);
    for (let index = 0; index < limit; index += 1) {
      const diff = compareValues(left[index], right[index]);
      if (diff !== 0) {
        return diff;
      }
    }
    return left.length - right.length;
  }
  if (typeof left === "boolean" && typeof right === "boolean") {
    return Number(left) - Number(right);
  }
  const leftString = stringifyValue(left);
  const rightString = stringifyValue(right);
  return leftString < rightString ? -1 : leftString > rightString ? 1 : 0;
}

/** Returns `true` when `needleRaw` is contained inside `containerRaw`. */
export function isValueIn(needleRaw: unknown, containerRaw: unknown): boolean {
  const needle = unwrapSafe(needleRaw);
  const container = unwrapSafe(containerRaw);
  if (typeof container === "string") {
    return container.includes(String(needle));
  }
  if (Array.isArray(container)) {
    for (const element of container) {
      if (valuesEqual(needle, element)) {
        return true;
      }
    }
    return false;
  }
  if (container instanceof Set) {
    return container.has(needle);
  }
  if (container instanceof Map) {
    return container.has(needle);
  }
  if (isPlainRecord(container)) {
    const key = String(needle);
    return !BLOCKED_PROPERTY_NAMES.has(key) && Object.hasOwn(container, key);
  }
  return false;
}

/** Materializes a Jinja2 iterable value into a flat array. */
export function toIterableArray(valueRaw: unknown): unknown[] {
  const value = unwrapSafe(valueRaw);
  if (value === undefined || value === null) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    return Array.from(value);
  }
  if (value instanceof Set) {
    return Array.from(value);
  }
  if (value instanceof Map) {
    return Array.from(value.keys());
  }
  if (isPlainRecord(value)) {
    return Object.keys(value);
  }
  throw new Error(`Value of type '${typeof value}' is not iterable`);
}

/** Resolves a prototype-safe member access or built-in method on a runtime value. */
export function resolveMember(targetRaw: unknown, property: string): unknown {
  if (targetRaw === undefined || targetRaw === null) {
    return undefined;
  }
  if (BLOCKED_PROPERTY_NAMES.has(property)) {
    return undefined;
  }
  const target = unwrapSafe(targetRaw);

  if (Array.isArray(target)) {
    const numericIndex = Number(property);
    if (Number.isInteger(numericIndex)) {
      const normalized = numericIndex < 0 ? target.length + numericIndex : numericIndex;
      return normalized >= 0 && normalized < target.length ? target[normalized] : undefined;
    }
    return resolveArrayMethod(target, property);
  }

  if (typeof target === "string") {
    return resolveStringMethod(target, property);
  }

  if (typeof target === "object" && target !== null) {
    const record = target as Record<string, unknown>;
    if (Object.hasOwn(record, property)) {
      return record[property];
    }
    if (isPlainRecord(target)) {
      return resolveDictMethod(target, property);
    }
  }

  return undefined;
}

/** Resolves a prototype-safe bracket index lookup on a runtime value. */
export function resolveIndex(targetRaw: unknown, indexRaw: unknown): unknown {
  if (targetRaw === undefined || targetRaw === null) {
    return undefined;
  }
  const target = unwrapSafe(targetRaw);
  const index = unwrapSafe(indexRaw);

  if (Array.isArray(target)) {
    if (typeof index === "number" && Number.isInteger(index)) {
      const normalized = index < 0 ? target.length + index : index;
      return normalized >= 0 && normalized < target.length ? target[normalized] : undefined;
    }
    return undefined;
  }

  if (typeof target === "string") {
    if (typeof index === "number" && Number.isInteger(index)) {
      const normalized = index < 0 ? target.length + index : index;
      return normalized >= 0 && normalized < target.length ? target.charAt(normalized) : undefined;
    }
    return undefined;
  }

  if (target instanceof Map) {
    return target.get(index);
  }

  if (typeof target === "object" && target !== null) {
    const key = String(index);
    if (BLOCKED_PROPERTY_NAMES.has(key)) {
      return undefined;
    }
    const record = target as Record<string, unknown>;
    return Object.hasOwn(record, key) ? record[key] : undefined;
  }

  return undefined;
}

/** Resolves a dot-delimited attribute path against a runtime value. */
export function resolveAttributePath(item: unknown, attributePath: string): unknown {
  const parts = attributePath.split(".");
  let current = item;
  for (const part of parts) {
    current = resolveMember(current, part);
  }
  return current;
}

function resolveStringMethod(text: string, methodName: string): unknown {
  switch (methodName) {
    case "upper":
      return createTaggedCallable(() => text.toUpperCase());
    case "lower":
      return createTaggedCallable(() => text.toLowerCase());
    case "strip":
      return createTaggedCallable((args) => trimWithChars(text, args[0]));
    case "lstrip":
      return createTaggedCallable((args) => trimStartWithChars(text, args[0]));
    case "rstrip":
      return createTaggedCallable((args) => trimEndWithChars(text, args[0]));
    case "split":
      return createTaggedCallable((args) => {
        if (args[0] === undefined || args[0] === null) {
          const trimmed = text.trim();
          return trimmed.length === 0 ? [] : trimmed.split(/\s+/u);
        }
        return text.split(String(unwrapSafe(args[0])));
      });
    case "startswith":
      return createTaggedCallable((args) => text.startsWith(String(unwrapSafe(args[0] ?? ""))));
    case "endswith":
      return createTaggedCallable((args) => text.endsWith(String(unwrapSafe(args[0] ?? ""))));
    case "replace":
      return createTaggedCallable((args) =>
        replaceOccurrences(
          text,
          String(unwrapSafe(args[0] ?? "")),
          String(unwrapSafe(args[1] ?? "")),
          args[2],
        ),
      );
    case "join":
      return createTaggedCallable((args) =>
        toIterableArray(args[0])
          .map((item) => stringifyValue(item))
          .join(text),
      );
    case "title":
      return createTaggedCallable(() => toTitleCase(text));
    case "capitalize":
      return createTaggedCallable(() => toCapitalized(text));
    default:
      return undefined;
  }
}

function resolveDictMethod(record: Record<string, unknown>, methodName: string): unknown {
  switch (methodName) {
    case "keys":
      return createTaggedCallable(() => Object.keys(record));
    case "values":
      return createTaggedCallable(() => Object.values(record));
    case "items":
      return createTaggedCallable(() => Object.entries(record));
    case "get":
      return createTaggedCallable((args) => {
        const key = String(unwrapSafe(args[0] ?? ""));
        if (BLOCKED_PROPERTY_NAMES.has(key) || !Object.hasOwn(record, key)) {
          return args.length >= 2 ? args[1] : null;
        }
        return record[key];
      });
    default:
      return undefined;
  }
}

function resolveArrayMethod(items: unknown[], methodName: string): unknown {
  if (methodName === "append") {
    return createTaggedCallable((args) => {
      items.push(args[0]);
    });
  }
  return undefined;
}

/** Converts `text` to Unicode-aware title case. */
export function toTitleCase(text: string): string {
  return text.replaceAll(
    /(^|\s|[^\p{L}\p{N}])(\p{L})(\p{L}*)/gu,
    (_match, prefix: string, first: string, rest: string) => {
      return `${prefix}${first.toUpperCase()}${rest.toLowerCase()}`;
    },
  );
}

/** Uppercases the first character of `text` and lowercases the remainder. */
export function toCapitalized(text: string): string {
  if (text.length === 0) {
    return text;
  }
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

/** Trims leading and trailing characters matching `charsArg`, or whitespace when omitted. */
export function trimWithChars(text: string, charsArg: unknown): string {
  const chars = unwrapSafe(charsArg);
  if (chars === undefined || chars === null) {
    return text.trim();
  }
  const charSet = String(chars);
  let start = 0;
  let end = text.length;
  while (start < end && charSet.includes(text.charAt(start))) {
    start += 1;
  }
  while (end > start && charSet.includes(text.charAt(end - 1))) {
    end -= 1;
  }
  return text.slice(start, end);
}

/** Trims leading characters matching `charsArg`, or whitespace when omitted. */
export function trimStartWithChars(text: string, charsArg: unknown): string {
  const chars = unwrapSafe(charsArg);
  if (chars === undefined || chars === null) {
    return text.trimStart();
  }
  const charSet = String(chars);
  let start = 0;
  while (start < text.length && charSet.includes(text.charAt(start))) {
    start += 1;
  }
  return text.slice(start);
}

/** Trims trailing characters matching `charsArg`, or whitespace when omitted. */
export function trimEndWithChars(text: string, charsArg: unknown): string {
  const chars = unwrapSafe(charsArg);
  if (chars === undefined || chars === null) {
    return text.trimEnd();
  }
  const charSet = String(chars);
  let end = text.length;
  while (end > 0 && charSet.includes(text.charAt(end - 1))) {
    end -= 1;
  }
  return text.slice(0, end);
}

/** Replaces up to `countRaw` occurrences of `search` with `replacement` in `text`. */
export function replaceOccurrences(
  text: string,
  search: string,
  replacement: string,
  countRaw: unknown,
): string {
  if (countRaw === undefined || countRaw === null) {
    return text.replaceAll(search, replacement);
  }
  const count = Math.trunc(Number(unwrapSafe(countRaw)));
  if (count <= 0) {
    return text;
  }
  if (search.length === 0) {
    return text;
  }
  const parts: string[] = [];
  let cursor = 0;
  let replaced = 0;
  while (replaced < count) {
    const foundIndex = text.indexOf(search, cursor);
    if (foundIndex === -1) {
      break;
    }
    parts.push(text.slice(cursor, foundIndex), replacement);
    cursor = foundIndex + search.length;
    replaced += 1;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}

/** Resolves an option from keyword arguments first, falling back to positional index. */
export function getOption(
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
  index: number,
  name: string,
): unknown {
  if (keywords !== undefined && Object.hasOwn(keywords, name)) {
    return keywords[name];
  }
  return positional[index];
}

/** Helper to define an own property safely on a plain object (re-exported for convenience). */
export { defineOwnProperty };
