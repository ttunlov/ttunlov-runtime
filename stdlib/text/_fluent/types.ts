/**
 * `ttunlov:text/_fluent/types`: Shared internal AST, parser, resolver, and
 * bundle state contracts for `stdlib/text/fluent.ts` and `stdlib/text/_fluent/*`.
 * Not part of the public API surface.
 *
 * @module
 * @internal
 */
import type { Disposable } from "ttunlov:shared/types";

/**
 * Primitive variable value accepted by Fluent message formatting and custom functions.
 *
 * @example
 * ```ts
 * import type { FluentVariable } from "ttunlov:text/fluent";
 *
 * const count: FluentVariable = 3;
 * const userName: FluentVariable = "Ada";
 * ```
 */
export type FluentVariable = string | number;

/**
 * Named variable map passed to `format()`, `formatWithErrors()`, and `formatAttributes()`.
 *
 * @example
 * ```ts
 * import type { FluentArgs } from "ttunlov:text/fluent";
 *
 * const variables: FluentArgs = { name: "Ada", unreadCount: 4 };
 * ```
 */
export type FluentArgs = Readonly<Record<string, FluentVariable>>;

/**
 * Custom TypeScript function callable from Fluent messages (for example `{ PLATFORM() }`).
 *
 * @param positional Positional arguments evaluated by Fluent.
 * @param named Named keyword arguments evaluated by Fluent.
 * @returns Formatted string or numeric value returned to the Fluent pattern.
 *
 * @example
 * ```ts
 * import type { FluentFunction } from "ttunlov:text/fluent";
 *
 * const shout: FluentFunction = (positional) => String(positional[0] ?? "").toUpperCase();
 * ```
 */
export type FluentFunction = (
  positional: readonly FluentVariable[],
  named: FluentArgs,
) => FluentVariable;

/**
 * Formatting output paired with any non-fatal Fluent resolution errors.
 *
 * @example
 * ```ts
 * import type { FluentFormatResult } from "ttunlov:text/fluent";
 * import { createBundle } from "ttunlov:text/fluent";
 *
 * using bundle = createBundle("en-US", { resources: ["hello = Hello!\n"] });
 * const formatted: FluentFormatResult = bundle.formatWithErrors("hello");
 * console.log(formatted.value, formatted.errors);
 * ```
 */
export interface FluentFormatResult {
  /** Non-fatal resolution errors reported while formatting. */
  readonly errors: readonly string[];
  /** Resolved message string. */
  readonly value: string;
}

/**
 * Options for `FluentBundle.addResource()`.
 *
 * @example
 * ```ts
 * import type { FluentAddResourceOptions } from "ttunlov:text/fluent";
 *
 * const options: FluentAddResourceOptions = { allowOverrides: true };
 * ```
 */
export interface FluentAddResourceOptions {
  /** Replace existing messages with matching identifiers instead of reporting duplicate errors. Defaults to `false`. */
  readonly allowOverrides?: boolean;
}

/**
 * Options for `createBundle()`.
 *
 * @example
 * ```ts
 * import type { FluentBundleOptions } from "ttunlov:text/fluent";
 *
 * const options: FluentBundleOptions = {
 *   useIsolating: false,
 *   resources: ["welcome = Welcome!\n"],
 * };
 * ```
 */
export interface FluentBundleOptions {
  /** Custom TypeScript functions registered on the bundle. */
  readonly functions?: Readonly<Record<string, FluentFunction>>;
  /** Initial FTL resource strings to parse and add to the bundle. */
  readonly resources?: readonly string[];
  /** Wrap interpolated placeables in Unicode bidi isolation marks (`FSI`/`PDI`). Defaults to `true`. */
  readonly useIsolating?: boolean;
}

/**
 * Shared localization query and formatting surface implemented by both
 * `FluentBundle` and `FluentBundleView`.
 *
 * @example
 * ```ts
 * import type { FluentFormatter } from "ttunlov:text/fluent";
 *
 * function greet(formatter: FluentFormatter, name: string): string {
 *   return formatter.format("greeting", { name });
 * }
 * ```
 */
export interface FluentFormatter {
  /** Ordered locale identifiers covered by this formatter. */
  readonly locales: readonly string[];
  /**
   * Formats a message or `"id.attribute"` reference into a localized string.
   *
   * @param id Message identifier or `"id.attribute"` reference.
   * @param args Optional named Fluent variables.
   * @returns Formatted localized string.
   * @throws `RangeError` When `id` does not exist or has no primary value.
   */
  format(id: string, args?: FluentArgs): string;
  /**
   * Formats all attributes of message `id` into a plain record keyed by
   * attribute name.
   *
   * @param id Message identifier whose attributes should be formatted.
   * @param args Optional named Fluent variables.
   * @returns Record mapping attribute names to formatted strings.
   * @throws `RangeError` When `id` does not exist.
   */
  formatAttributes(id: string, args?: FluentArgs): Readonly<Record<string, string>>;
  /**
   * Formats a message or `"id.attribute"` reference and returns any non-fatal
   * resolution errors alongside the resolved string.
   *
   * @param id Message identifier or `"id.attribute"` reference.
   * @param args Optional named Fluent variables.
   * @returns Formatted string and non-fatal error list.
   * @throws `RangeError` When `id` does not exist or has no primary value.
   */
  formatWithErrors(id: string, args?: FluentArgs): FluentFormatResult;
  /**
   * Returns `true` if `id` (or `"id.attribute"`) exists.
   *
   * @param id Message identifier or `"id.attribute"` reference.
   * @returns `true` when the message or attribute exists.
   */
  hasMessage(id: string): boolean;
}

/**
 * Single-locale Fluent localization bundle with resource management and custom
 * TypeScript functions.
 *
 * @example
 * ```ts
 * import type { FluentBundle } from "ttunlov:text/fluent";
 * import { createBundle } from "ttunlov:text/fluent";
 *
 * using bundle: FluentBundle = createBundle("en-US");
 * bundle.addResource("greeting = Hello!\n");
 * console.log(bundle.format("greeting"));
 * ```
 */
export interface FluentBundle extends FluentFormatter, Disposable {
  /** Whether Unicode bidi isolation marks are inserted around placeables. */
  readonly useIsolating: boolean;
  /**
   * Parses an FTL resource string and adds its messages and terms to the bundle.
   *
   * @param source FTL document string.
   * @param options Optional override behavior.
   * @returns Syntax or duplicate-identifier error messages, or an empty array when clean.
   */
  addResource(source: string, options?: FluentAddResourceOptions): readonly string[];
  /**
   * Registers a custom TypeScript function callable from FTL patterns.
   *
   * @param name Function identifier (conventionally uppercase, such as `"PLATFORM"`).
   * @param fn Callback invoked when an FTL pattern calls `name(...)`.
   */
  setFunction(name: string, fn: FluentFunction): void;
}

/**
 * Multi-bundle Fluent localization view implementing `FluentFormatter` with
 * ordered fallback resolution across bundles.
 *
 * @example
 * ```ts
 * import type { FluentBundleView } from "ttunlov:text/fluent";
 * import { createBundle, createBundleView } from "ttunlov:text/fluent";
 *
 * using primary = createBundle("fr", { resources: ["hi = Salut!\n"] });
 * using fallback = createBundle("en-US", { resources: ["hi = Hello!\n"] });
 * const view: FluentBundleView = createBundleView([primary, fallback]);
 * console.log(view.format("hi"));
 * ```
 */
export interface FluentBundleView extends FluentFormatter {
  /** Ordered fallback list of underlying `FluentBundle` instances. */
  readonly bundles: readonly FluentBundle[];
}

/** Primitive variable value accepted internally by Fluent formatting and custom functions. */
export type InternalFluentVariable = string | number;

/** Named variable map passed internally to Fluent pattern formatting. */
export type InternalFluentArgs = Readonly<Record<string, InternalFluentVariable>>;

/** Custom callback invoked by Fluent patterns for registered function calls. */
export type InternalFluentFunction = (
  positional: readonly InternalFluentVariable[],
  named: InternalFluentArgs,
) => InternalFluentVariable;

/** Formatting output paired with any non-fatal Fluent resolution errors. */
export interface InternalFluentFormatResult {
  readonly errors: readonly string[];
  readonly value: string;
}

/** Parsed Fluent pattern represented either as a plain string or an element list. */
export type FluentPattern = string | readonly PatternElement[];

/** Single element inside a complex Fluent pattern. */
export type PatternElement = string | FluentExpression;

/** Parsed Fluent expression node. */
export type FluentExpression =
  | StringLiteralNode
  | NumberLiteralNode
  | VariableReferenceNode
  | MessageReferenceNode
  | TermReferenceNode
  | FunctionReferenceNode
  | SelectExpressionNode;

/** String literal AST node. */
export interface StringLiteralNode {
  readonly type: "str";
  readonly value: string;
}

/** Number literal AST node preserving fractional precision for default formatting. */
export interface NumberLiteralNode {
  readonly precision: number;
  readonly type: "num";
  readonly value: number;
}

/** Variable reference AST node (for example `$name`). */
export interface VariableReferenceNode {
  readonly name: string;
  readonly type: "var";
}

/** Message or message-attribute reference AST node. */
export interface MessageReferenceNode {
  readonly attribute: string | undefined;
  readonly name: string;
  readonly type: "mesg";
}

/** Term or term-attribute reference AST node with optional keyword arguments. */
export interface TermReferenceNode {
  readonly arguments: readonly CallArgumentNode[];
  readonly attribute: string | undefined;
  readonly name: string;
  readonly type: "term";
}

/** Function call reference AST node. */
export interface FunctionReferenceNode {
  readonly arguments: readonly CallArgumentNode[];
  readonly name: string;
  readonly type: "func";
}

/** Named keyword argument AST node inside a call argument list. */
export interface NamedArgumentNode {
  readonly name: string;
  readonly type: "narg";
  readonly value: StringLiteralNode | NumberLiteralNode;
}

/** Positional or named argument node inside a function or term call. */
export type CallArgumentNode = FluentExpression | NamedArgumentNode;

/** Variant branch inside a select expression. */
export interface SelectVariantNode {
  readonly key: StringLiteralNode | NumberLiteralNode;
  readonly value: FluentPattern;
}

/** Select expression AST node with selector and default variant index. */
export interface SelectExpressionNode {
  readonly defaultIndex: number;
  readonly selector: FluentExpression;
  readonly type: "select";
  readonly variants: readonly SelectVariantNode[];
}

/** Parsed message or term entry stored inside a bundle. */
export interface ParsedMessage {
  readonly attributes: ReadonlyMap<string, FluentPattern>;
  readonly id: string;
  readonly isTerm: boolean;
  readonly value: FluentPattern | undefined;
}

/** Output of parsing a single FTL resource document. */
export interface ParsedResource {
  readonly entries: readonly ParsedMessage[];
  readonly errors: readonly string[];
}

/** Temporary continuation-indent marker consumed while baking multiline patterns. */
export interface IndentToken {
  readonly newlineCount: number;
  readonly spaces: number;
  readonly type: "indent";
}

/** Mutable cursor state tracked by the recursive-descent parser. */
export interface ParserState {
  readonly errors: string[];
  readonly length: number;
  position: number;
  readonly source: string;
}

/** Intermediate numeric value carrying optional `Intl.NumberFormat` options. */
export interface ResolvedNumber {
  readonly options: Intl.NumberFormatOptions | undefined;
  readonly type: "number";
  readonly value: number;
}

/** Intermediate timestamp value carrying optional `Intl.DateTimeFormat` options. */
export interface ResolvedDateTime {
  readonly options: Intl.DateTimeFormatOptions | undefined;
  readonly type: "datetime";
  readonly value: number;
}

/** Intermediate placeholder representing a missing or invalid expression. */
export interface ResolvedNone {
  readonly fallback: string;
  readonly type: "none";
}

/** Result of evaluating a Fluent expression or pattern. */
export type ResolvedValue = string | ResolvedNumber | ResolvedDateTime | ResolvedNone;

/** Evaluated positional and named arguments for a function or term call. */
export interface ResolvedCallArguments {
  readonly named: Record<string, ResolvedValue>;
  readonly positional: readonly ResolvedValue[];
}

/** Mutable internal state owned by a single `FluentBundle`. */
export interface BundleState {
  readonly dateTimeFormatCache: Map<string, Intl.DateTimeFormat>;
  disposed: boolean;
  readonly functions: Map<string, InternalFluentFunction>;
  readonly locales: readonly string[];
  readonly messages: Map<string, ParsedMessage>;
  readonly numberFormatCache: Map<string, Intl.NumberFormat>;
  readonly pluralRulesCache: Map<string, Intl.PluralRules>;
  readonly terms: Map<string, ParsedMessage>;
  readonly useIsolating: boolean;
}

/** Per-format traversal state enforcing cycle detection and placeable limits. */
export interface ResolutionScope {
  readonly args: InternalFluentArgs | undefined;
  readonly bundle: BundleState;
  readonly dirtyPatterns: Set<readonly PatternElement[]>;
  readonly errors: string[];
  params: Record<string, ResolvedValue> | undefined;
  placeableCount: number;
}

/** Validation pattern for uppercase Fluent function identifiers. */
export const FUNCTION_NAME_PATTERN: RegExp = /^[A-Z][A-Z0-9_-]*$/u;

/** Defines a configurable, enumerable, writable own property without prototype side effects. */
export function defineOwnProperty<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

/** Creates a null-prototype dictionary record for prototype-safe lookups. */
export function createNullRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}
