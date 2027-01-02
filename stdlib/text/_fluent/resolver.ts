/**
 * `ttunlov:text/_fluent/resolver`: Pattern and expression evaluator with cached
 * `Intl` formatters and built-in `NUMBER`/`DATETIME` functions. Not part of the
 * public API surface.
 *
 * @module
 * @internal
 */

import type {
  BundleState,
  CallArgumentNode,
  FluentArgs,
  FluentExpression,
  FluentFormatResult,
  FluentPattern,
  FluentVariable,
  FunctionReferenceNode,
  MessageReferenceNode,
  NumberLiteralNode,
  PatternElement,
  ResolutionScope,
  ResolvedCallArguments,
  ResolvedValue,
  SelectExpressionNode,
  StringLiteralNode,
  TermReferenceNode,
} from "ttunlov:text/_fluent/types";
import { coerceToString } from "ttunlov:shared/_values/guards";
import { defineOwnProperty } from "ttunlov:shared/values";
import { createNullRecord } from "ttunlov:text/_fluent/types";

// --- Constants & Option Whitelists ------------------------------------------

const FIRST_STRONG_ISOLATE = "\u2068";
const POP_DIRECTIONAL_ISOLATE = "\u2069";
const MAXIMUM_PLACEABLES = 100;

const NUMBER_ALLOWED_OPTIONS = new Set<string>([
  "currency",
  "currencyDisplay",
  "maximumFractionDigits",
  "maximumSignificantDigits",
  "minimumFractionDigits",
  "minimumIntegerDigits",
  "minimumSignificantDigits",
  "style",
  "type",
  "unit",
  "unitDisplay",
  "useGrouping",
]);

const PLURAL_ALLOWED_OPTIONS = new Set<string>([
  "maximumFractionDigits",
  "maximumSignificantDigits",
  "minimumFractionDigits",
  "minimumIntegerDigits",
  "minimumSignificantDigits",
  "type",
]);

const DATETIME_ALLOWED_OPTIONS = new Set<string>([
  "dateStyle",
  "day",
  "dayPeriod",
  "era",
  "fractionalSecondDigits",
  "hour",
  "hour12",
  "minute",
  "month",
  "second",
  "timeStyle",
  "timeZone",
  "timeZoneName",
  "weekday",
  "year",
]);

// --- Cached Intl Helpers ----------------------------------------------------

function buildOptionsCacheKey(options: Readonly<Record<string, unknown>> | undefined): string {
  if (options === undefined) {
    return "";
  }
  const keys = Object.keys(options);
  if (keys.length === 0) {
    return "";
  }
  keys.sort();
  let cacheKey = "";
  for (const key of keys) {
    const optionValue = options[key];
    if (optionValue !== undefined) {
      cacheKey += `${key}=${coerceToString(optionValue)}|`;
    }
  }
  return cacheKey;
}

function getCachedPluralRules(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- caches Intl.PluralRules in bundle state in place
  bundle: BundleState,
  numberOptions: Readonly<Intl.NumberFormatOptions> | undefined,
): Intl.PluralRules {
  let pluralOptions: Intl.PluralRulesOptions | undefined;
  let cacheKey = "";

  if (numberOptions !== undefined) {
    const filtered: Record<string, unknown> = {};
    let hasOption = false;
    for (const [key, optionValue] of Object.entries(numberOptions)) {
      if (PLURAL_ALLOWED_OPTIONS.has(key) && optionValue !== undefined) {
        defineOwnProperty(filtered, key, optionValue);
        hasOption = true;
      }
    }
    if (hasOption) {
      pluralOptions = filtered;
      cacheKey = buildOptionsCacheKey(filtered);
    }
  }

  let rules = bundle.pluralRulesCache.get(cacheKey);
  if (rules === undefined) {
    rules = new Intl.PluralRules(bundle.locales, pluralOptions);
    bundle.pluralRulesCache.set(cacheKey, rules);
  }
  return rules;
}

function getOrCreateCachedFormatter<OptionsType extends object, FormatterType>(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- caches Intl formatter instance in place
  cache: Map<string, FormatterType>,
  locales: readonly string[],
  options: Readonly<OptionsType> | undefined,
  createFormatter: (
    locales: readonly string[],
    options: Readonly<OptionsType> | undefined,
  ) => FormatterType,
): FormatterType {
  const cacheKey = buildOptionsCacheKey(options);
  let formatter = cache.get(cacheKey);
  if (formatter === undefined) {
    formatter = createFormatter(locales, options);
    cache.set(cacheKey, formatter);
  }
  return formatter;
}

// --- Built-in Fluent Functions ----------------------------------------------

function extractAllowedOptions(
  named: Readonly<Record<string, ResolvedValue>>,
  allowedKeys: Readonly<ReadonlySet<string>>,
): Record<string, unknown> {
  const extracted: Record<string, unknown> = {};
  for (const [key, resolved] of Object.entries(named)) {
    if (!allowedKeys.has(key)) {
      continue;
    }
    if (typeof resolved === "string") {
      if (key === "useGrouping" || key === "hour12") {
        if (resolved === "true") {
          defineOwnProperty(extracted, key, true);
        } else if (resolved === "false") {
          defineOwnProperty(extracted, key, false);
        } else {
          defineOwnProperty(extracted, key, resolved);
        }
      } else {
        defineOwnProperty(extracted, key, resolved);
      }
    } else if (resolved.type === "number") {
      defineOwnProperty(extracted, key, resolved.value);
    }
  }
  return extracted;
}

function evaluateNumericBuiltin(
  functionName: "NUMBER" | "DATETIME",
  targetType: "number" | "datetime",
  allowedOptions: Readonly<ReadonlySet<string>>,
  missingArgumentMessage: string,
  positional: readonly ResolvedValue[],
  named: Readonly<Record<string, ResolvedValue>>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends resolution errors to scope in place
  scope: ResolutionScope,
): ResolvedValue {
  const firstArgument = positional[0];
  if (firstArgument === undefined) {
    scope.errors.push(missingArgumentMessage);
    return { fallback: `${functionName}()`, type: "none" };
  }
  if (typeof firstArgument !== "string" && firstArgument.type === "none") {
    return { fallback: `${functionName}(${firstArgument.fallback})`, type: "none" };
  }

  const parsedOptions = extractAllowedOptions(named, allowedOptions);
  if (
    typeof firstArgument !== "string" &&
    (firstArgument.type === "number" || firstArgument.type === "datetime")
  ) {
    const mergedOptions =
      firstArgument.type === targetType
        ? { ...firstArgument.options, ...parsedOptions }
        : parsedOptions;
    if (targetType === "number") {
      return {
        options: mergedOptions,
        type: "number",
        value: firstArgument.value,
      };
    }
    return {
      options: mergedOptions,
      type: "datetime",
      value: firstArgument.value,
    };
  }

  scope.errors.push(`Invalid argument to ${functionName}()`);
  return { fallback: `${functionName}()`, type: "none" };
}

// --- Pattern & Expression Resolver ------------------------------------------

function resolvedValueToString(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope errors and formatter cache in place
  scope: ResolutionScope,
  value: ResolvedValue,
): string {
  if (typeof value === "string") {
    return value;
  }
  if (value.type === "none") {
    return `{${value.fallback}}`;
  }
  if (value.type === "number") {
    try {
      return getOrCreateCachedFormatter(
        scope.bundle.numberFormatCache,
        scope.bundle.locales,
        value.options,
        (locales, options) => new Intl.NumberFormat([...locales], options),
      ).format(value.value);
    } catch (error) {
      scope.errors.push(error instanceof Error ? error.message : String(error));
      return String(value.value);
    }
  }
  try {
    return getOrCreateCachedFormatter(
      scope.bundle.dateTimeFormatCache,
      scope.bundle.locales,
      value.options,
      (locales, options) => new Intl.DateTimeFormat([...locales], options),
    ).format(value.value);
  } catch (error) {
    scope.errors.push(error instanceof Error ? error.message : String(error));
    return new Date(value.value).toISOString();
  }
}

function resolvedValueToVariable(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope errors and formatter cache in place
  scope: ResolutionScope,
  value: ResolvedValue,
): FluentVariable {
  if (typeof value === "string") {
    return value;
  }
  if (value.type === "number" || value.type === "datetime") {
    return value.value;
  }
  return resolvedValueToString(scope, value);
}

function resolveCallArguments(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope state during argument evaluation
  scope: ResolutionScope,
  callArguments: readonly CallArgumentNode[],
): ResolvedCallArguments {
  const positional: ResolvedValue[] = [];
  const named = createNullRecord<ResolvedValue>();

  for (const argument of callArguments) {
    if (argument.type === "narg") {
      named[argument.name] = resolveExpression(scope, argument.value);
    } else {
      positional.push(resolveExpression(scope, argument));
    }
  }

  return { named, positional };
}

function resolveVariableReference(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends unknown-variable errors to scope in place
  scope: ResolutionScope,
  name: string,
): ResolvedValue {
  if (scope.params !== undefined) {
    const parameterValue = scope.params[name];
    if (Object.hasOwn(scope.params, name) && parameterValue !== undefined) {
      return parameterValue;
    }
    return { fallback: `$${name}`, type: "none" };
  }

  if (scope.args !== undefined && Object.hasOwn(scope.args, name)) {
    const rawValue = scope.args[name];
    if (typeof rawValue === "number") {
      return { options: undefined, type: "number", value: rawValue };
    }
    return String(rawValue);
  }

  scope.errors.push(`Unknown variable: $${name}`);
  return { fallback: `$${name}`, type: "none" };
}

function resolveMessageReference(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope errors and cycle state in place
  scope: ResolutionScope,
  node: MessageReferenceNode,
): ResolvedValue {
  const message = scope.bundle.messages.get(node.name);
  if (message === undefined) {
    scope.errors.push(`Unknown message: ${node.name}`);
    return { fallback: node.name, type: "none" };
  }

  if (node.attribute !== undefined) {
    const attributePattern = message.attributes.get(node.attribute);
    if (attributePattern !== undefined) {
      return resolvePattern(scope, attributePattern);
    }
    scope.errors.push(`Unknown attribute: ${node.attribute}`);
    return { fallback: `${node.name}.${node.attribute}`, type: "none" };
  }

  if (message.value !== undefined) {
    return resolvePattern(scope, message.value);
  }

  scope.errors.push(`No value: ${node.name}`);
  return { fallback: node.name, type: "none" };
}

function resolveTermReference(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope params, errors, and cycle state in place
  scope: ResolutionScope,
  node: TermReferenceNode,
): ResolvedValue {
  const term = scope.bundle.terms.get(node.name);
  if (term === undefined) {
    scope.errors.push(`Unknown term: -${node.name}`);
    return { fallback: `-${node.name}`, type: "none" };
  }

  let targetPattern: FluentPattern | undefined;
  if (node.attribute === undefined) {
    targetPattern = term.value;
    if (targetPattern === undefined) {
      scope.errors.push(`No value: -${node.name}`);
      return { fallback: `-${node.name}`, type: "none" };
    }
  } else {
    targetPattern = term.attributes.get(node.attribute);
    if (targetPattern === undefined) {
      scope.errors.push(`Unknown attribute: ${node.attribute}`);
      return { fallback: `-${node.name}.${node.attribute}`, type: "none" };
    }
  }

  const nextParams =
    node.arguments.length > 0
      ? resolveCallArguments(scope, node.arguments).named
      : createNullRecord<ResolvedValue>();
  const previousParams = scope.params;
  scope.params = nextParams;
  try {
    return resolvePattern(scope, targetPattern);
  } finally {
    scope.params = previousParams;
  }
}

function resolveFunctionReference(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope errors in place
  scope: ResolutionScope,
  node: FunctionReferenceNode,
): ResolvedValue {
  const customFunction = scope.bundle.functions.get(node.name);
  const resolvedArgs = resolveCallArguments(scope, node.arguments);

  if (customFunction !== undefined) {
    const positionalVariables: FluentVariable[] = [];
    for (const positionalValue of resolvedArgs.positional) {
      positionalVariables.push(resolvedValueToVariable(scope, positionalValue));
    }
    const namedVariables: Record<string, FluentVariable> = {};
    for (const [key, value] of Object.entries(resolvedArgs.named)) {
      defineOwnProperty(namedVariables, key, resolvedValueToVariable(scope, value));
    }
    try {
      const output = customFunction(positionalVariables, namedVariables);
      if (typeof output === "number") {
        return { options: undefined, type: "number", value: output };
      }
      return output;
    } catch (error) {
      scope.errors.push(error instanceof Error ? error.message : String(error));
      return { fallback: `${node.name}()`, type: "none" };
    }
  }

  if (node.name === "NUMBER") {
    return evaluateNumericBuiltin(
      "NUMBER",
      "number",
      NUMBER_ALLOWED_OPTIONS,
      "NUMBER() requires a numeric argument",
      resolvedArgs.positional,
      resolvedArgs.named,
      scope,
    );
  }
  if (node.name === "DATETIME") {
    return evaluateNumericBuiltin(
      "DATETIME",
      "datetime",
      DATETIME_ALLOWED_OPTIONS,
      "DATETIME() requires a numeric timestamp argument",
      resolvedArgs.positional,
      resolvedArgs.named,
      scope,
    );
  }

  scope.errors.push(`Unknown function: ${node.name}()`);
  return { fallback: `${node.name}()`, type: "none" };
}

function matchVariantKey(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- caches Intl.PluralRules in scope bundle state in place
  scope: ResolutionScope,
  selector: ResolvedValue,
  variantKey: StringLiteralNode | NumberLiteralNode,
): boolean {
  if (variantKey.type === "str") {
    if (typeof selector === "string") {
      return selector === variantKey.value;
    }
    if (selector.type === "number") {
      const pluralCategory = getCachedPluralRules(scope.bundle, selector.options).select(
        selector.value,
      );
      return pluralCategory === variantKey.value;
    }
    return false;
  }

  return (
    typeof selector !== "string" &&
    selector.type === "number" &&
    selector.value === variantKey.value
  );
}

function resolveSelectExpression(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope errors and caches in place
  scope: ResolutionScope,
  node: SelectExpressionNode,
): ResolvedValue {
  const selector = resolveExpression(scope, node.selector);
  if (typeof selector === "string" || selector.type !== "none") {
    for (const variant of node.variants) {
      if (matchVariantKey(scope, selector, variant.key)) {
        return resolvePattern(scope, variant.value);
      }
    }
  }

  const defaultVariant = node.variants[node.defaultIndex];
  if (defaultVariant !== undefined) {
    return resolvePattern(scope, defaultVariant.value);
  }

  scope.errors.push("No default variant");
  return { fallback: "???", type: "none" };
}

function resolveExpression(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope state during evaluation
  scope: ResolutionScope,
  expression: FluentExpression,
): ResolvedValue {
  switch (expression.type) {
    case "str":
      return expression.value;
    case "num":
      return {
        options:
          expression.precision > 0 ? { minimumFractionDigits: expression.precision } : undefined,
        type: "number",
        value: expression.value,
      };
    case "var":
      return resolveVariableReference(scope, expression.name);
    case "mesg":
      return resolveMessageReference(scope, expression);
    case "term":
      return resolveTermReference(scope, expression);
    case "func":
      return resolveFunctionReference(scope, expression);
    case "select":
      return resolveSelectExpression(scope, expression);
    default:
      throw new RangeError("Unsupported Fluent expression");
  }
}

function resolveComplexPattern(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- tracks dirty patterns, placeable count, and errors in scope in place
  scope: ResolutionScope,
  pattern: readonly PatternElement[],
): ResolvedValue {
  if (scope.dirtyPatterns.has(pattern)) {
    scope.errors.push("Cyclic reference");
    return { fallback: "???", type: "none" };
  }

  scope.dirtyPatterns.add(pattern);
  const useIsolating = scope.bundle.useIsolating && pattern.length > 1;
  let output = "";

  try {
    for (const element of pattern) {
      if (typeof element === "string") {
        output += element;
        continue;
      }

      scope.placeableCount += 1;
      if (scope.placeableCount > MAXIMUM_PLACEABLES) {
        scope.errors.push(
          `Too many placeables expanded: ${scope.placeableCount}, maximum allowed is ${MAXIMUM_PLACEABLES}`,
        );
        return { fallback: "???", type: "none" };
      }

      const formatted = resolvedValueToString(scope, resolveExpression(scope, element));
      if (useIsolating) {
        output += FIRST_STRONG_ISOLATE + formatted + POP_DIRECTIONAL_ISOLATE;
      } else {
        output += formatted;
      }
    }
    return output;
  } finally {
    scope.dirtyPatterns.delete(pattern);
  }
}

/**
 * Evaluates a parsed Fluent pattern within an active resolution scope.
 */
export function resolvePattern(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates resolution scope state during pattern evaluation
  scope: ResolutionScope,
  pattern: FluentPattern,
): ResolvedValue {
  if (typeof pattern === "string") {
    return pattern;
  }
  return resolveComplexPattern(scope, pattern);
}

/**
 * Formats a parsed Fluent pattern against bundle state and optional variables,
 * returning the resolved string alongside any non-fatal resolution errors.
 */
export function formatPatternInBundle(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- caches Intl formatters in bundle state in place
  bundle: BundleState,
  pattern: FluentPattern,
  args: FluentArgs | undefined,
): FluentFormatResult {
  if (typeof pattern === "string") {
    return { errors: [], value: pattern };
  }

  const scope: ResolutionScope = {
    args,
    bundle,
    dirtyPatterns: new Set(),
    errors: [],
    params: undefined,
    placeableCount: 0,
  };
  const resolved = resolveComplexPattern(scope, pattern);
  const value = resolvedValueToString(scope, resolved);
  return { errors: scope.errors, value };
}
