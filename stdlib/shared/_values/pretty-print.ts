/**
 * Runtime value pretty-printing with optional indentation and ANSI colors.
 *
 * @module ttunlov:shared/_values/pretty-print
 * @internal
 */
import type { Styler } from "ttunlov:text/ansi";
import { createStyler } from "ttunlov:text/ansi";

/**
 * Options for `prettyPrint()`.
 *
 * @example
 * ```ts
 * import type { PrettyPrintOptions } from "ttunlov:shared/values";
 * import { prettyPrint } from "ttunlov:shared/values";
 *
 * const options: PrettyPrintOptions = { depth: 2, compact: true, useColor: false };
 * console.log(prettyPrint({ a: { b: { c: 1 } } }, options));
 * ```
 */
export interface PrettyPrintOptions {
  /**
   * Renders containers on a single line instead of multi-line indentation.
   *
   * @default `false`
   */
  readonly compact?: boolean;
  /**
   * Maximum container nesting depth before collapsing.
   *
   * @default `4`
   */
  readonly depth?: number;
  /**
   * Spaces per indentation level when `compact` is `false`.
   *
   * @default `2`
   */
  readonly indent?: number;
  /**
   * Emits ANSI escape sequences for syntax coloring when `true`.
   *
   * @default `false`
   */
  readonly useColor?: boolean;
}

interface FormatContext {
  readonly indentSize: number;
  readonly isCompact: boolean;
  readonly styler: Readonly<Styler>;
  hasVisited(target: object): boolean;
  markVisited(target: object): void;
  unmarkVisited(target: object): void;
}

const DEFAULT_PRETTY_PRINT_DEPTH = 4;
const DEFAULT_INDENT_SPACES = 2;
const IDENTIFIER_KEY_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

/**
 * Formats any JavaScript value into a readable string with optional indentation and ANSI colors.
 *
 * Handles primitives (including `-0`, `NaN`, `Infinity`, and `bigint`), `Date`, `RegExp`, `Error`,
 * functions, arrays, `Set`, `Map`, `ArrayBufferView` instances, plain objects, depth limits, and
 * circular references.
 *
 * @param target Any runtime value to format.
 * @param options Optional formatting configuration.
 * @returns Formatted string representation of `target`.
 *
 * @example
 * ```ts
 * import { prettyPrint } from "ttunlov:shared/values";
 *
 * console.log(prettyPrint({ name: "ttunlov", tags: ["cli", "runtime"] }));
 * console.log(prettyPrint({ count: 3, active: true }, { compact: true }));
 * ```
 */
export function prettyPrint(target: unknown, options?: PrettyPrintOptions): string {
  const maximumDepth = options?.depth ?? DEFAULT_PRETTY_PRINT_DEPTH;
  const indentSize = normalizeIndentSize(options?.indent);
  const visitedObjects = new Set<object>();
  const context: Readonly<FormatContext> = {
    styler: createStyler({ enabled: options?.useColor ?? false }),
    isCompact: options?.compact ?? false,
    indentSize,
    hasVisited(visitedTarget: object): boolean {
      return visitedObjects.has(visitedTarget);
    },
    markVisited(visitedTarget: object): void {
      visitedObjects.add(visitedTarget);
    },
    unmarkVisited(visitedTarget: object): void {
      visitedObjects.delete(visitedTarget);
    },
  };
  return formatRuntimeTarget(target, maximumDepth, 0, context);
}

function normalizeIndentSize(requestedIndent: number | undefined): number {
  if (requestedIndent === undefined || !Number.isFinite(requestedIndent)) {
    return DEFAULT_INDENT_SPACES;
  }
  return Math.max(0, Math.trunc(requestedIndent));
}

function formatRuntimeTarget(
  target: unknown,
  remainingDepth: number,
  nestingLevel: number,
  context: Readonly<FormatContext>,
): string {
  if (target === undefined) {
    return context.styler.dim("undefined");
  }
  if (target === null) {
    return context.styler.bold("null");
  }
  const runtimeType = typeof target;
  if (typeof target === "boolean") {
    return context.styler.yellow(String(target));
  }
  if (typeof target === "number") {
    const numberText = Object.is(target, -0) ? "-0" : String(target);
    return context.styler.yellow(numberText);
  }
  if (typeof target === "bigint") {
    return context.styler.yellow(`${String(target)}n`);
  }
  if (runtimeType === "string") {
    return context.styler.green(JSON.stringify(target));
  }
  if (typeof target === "symbol") {
    return context.styler.green(String(target));
  }
  if (runtimeType === "function") {
    const functionName = (target as { readonly name?: unknown }).name;
    const functionLabel =
      typeof functionName === "string" && functionName.length > 0
        ? `[Function: ${functionName}]`
        : "[Function (anonymous)]";
    return context.styler.cyan(functionLabel);
  }
  if (target instanceof Date) {
    const dateLabel = Number.isNaN(target.getTime()) ? "Invalid Date" : target.toISOString();
    return context.styler.magenta(dateLabel);
  }
  if (target instanceof RegExp) {
    return context.styler.red(target.toString());
  }
  if (target instanceof Error) {
    const errorName = target.name || "Error";
    const errorLabel = target.message ? `${errorName}: ${target.message}` : errorName;
    return context.styler.red(errorLabel);
  }

  const targetObject = target;
  if (context.hasVisited(targetObject)) {
    return context.styler.cyan("[Circular]");
  }
  if (remainingDepth <= 0) {
    return formatDepthPlaceholder(targetObject, context.styler);
  }

  context.markVisited(targetObject);
  const formattedOutput = formatContainerObject(
    targetObject,
    remainingDepth - 1,
    nestingLevel,
    context,
  );
  context.unmarkVisited(targetObject);
  return formattedOutput;
}

function formatDepthPlaceholder(target: object, styler: Readonly<Styler>): string {
  if (Array.isArray(target)) {
    return styler.cyan("[Array]");
  }
  if (target instanceof Map) {
    return styler.cyan("[Map]");
  }
  if (target instanceof Set) {
    return styler.cyan("[Set]");
  }
  if (ArrayBuffer.isView(target)) {
    const viewName = target.constructor?.name || "ArrayBufferView";
    return styler.cyan(`[${viewName}]`);
  }
  return styler.cyan("[Object]");
}

function formatContainerObject(
  target: object,
  nextDepth: number,
  nestingLevel: number,
  context: Readonly<FormatContext>,
): string {
  if (Array.isArray(target)) {
    const formattedElements = target.map((element: unknown): string =>
      formatRuntimeTarget(element, nextDepth, nestingLevel + 1, context),
    );
    return formatSequenceBlock("[", "]", formattedElements, nestingLevel, context);
  }
  if (target instanceof Set) {
    const formattedMembers: string[] = [];
    for (const member of target.values()) {
      formattedMembers.push(formatRuntimeTarget(member, nextDepth, nestingLevel + 1, context));
    }
    const prefix = `Set(${String(target.size)}) `;
    return prefix + formatSequenceBlock("{", "}", formattedMembers, nestingLevel, context);
  }
  if (target instanceof Map) {
    const formattedEntries: string[] = [];
    for (const [entryKey, entryTarget] of target.entries()) {
      const formattedKey = formatRuntimeTarget(entryKey, nextDepth, nestingLevel + 1, context);
      const formattedEntryTarget = formatRuntimeTarget(
        entryTarget,
        nextDepth,
        nestingLevel + 1,
        context,
      );
      formattedEntries.push(`${formattedKey} => ${formattedEntryTarget}`);
    }
    const prefix = `Map(${String(target.size)}) `;
    return prefix + formatSequenceBlock("{", "}", formattedEntries, nestingLevel, context);
  }
  if (ArrayBuffer.isView(target)) {
    return formatArrayBufferView(target, nestingLevel, context);
  }

  const propertyKeys = Object.keys(target);
  const formattedProperties = propertyKeys.map((propertyKey: string): string => {
    const displayKey = IDENTIFIER_KEY_PATTERN.test(propertyKey)
      ? propertyKey
      : JSON.stringify(propertyKey);
    const formattedProperty = formatRuntimeTarget(
      Reflect.get(target, propertyKey),
      nextDepth,
      nestingLevel + 1,
      context,
    );
    return `${displayKey}: ${formattedProperty}`;
  });
  return formatSequenceBlock("{", "}", formattedProperties, nestingLevel, context);
}

function formatArrayBufferView(
  view: ArrayBufferView,
  nestingLevel: number,
  context: Readonly<FormatContext>,
): string {
  const viewName = view.constructor?.name || "ArrayBufferView";
  if (view instanceof DataView) {
    const formattedLength = context.styler.yellow(String(view.byteLength));
    return `${viewName} { byteLength: ${formattedLength} }`;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Non-DataView ArrayBufferView instances are indexable TypedArrays
  const indexedView = view as unknown as ArrayLike<number | bigint>;
  const formattedElements: string[] = [];
  for (let elementIndex = 0; elementIndex < indexedView.length; elementIndex += 1) {
    const element = indexedView[elementIndex];
    const elementText = typeof element === "bigint" ? `${String(element)}n` : String(element);
    formattedElements.push(context.styler.yellow(elementText));
  }
  const prefix = `${viewName}(${String(indexedView.length)}) `;
  return prefix + formatSequenceBlock("[", "]", formattedElements, nestingLevel, context);
}

function formatSequenceBlock(
  openToken: string,
  closeToken: string,
  entries: readonly string[],
  nestingLevel: number,
  context: Readonly<FormatContext>,
): string {
  if (entries.length === 0) {
    return `${openToken}${closeToken}`;
  }
  if (context.isCompact) {
    return `${openToken} ${entries.join(", ")} ${closeToken}`;
  }
  const outerIndentation = " ".repeat(context.indentSize * nestingLevel);
  const innerIndentation = " ".repeat(context.indentSize * (nestingLevel + 1));
  const indentedEntries = entries.map((entry: string): string => `${innerIndentation}${entry}`);
  return `${openToken}\n${indentedEntries.join(",\n")}\n${outerIndentation}${closeToken}`;
}
