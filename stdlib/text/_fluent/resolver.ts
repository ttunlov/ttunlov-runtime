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
  FluentExpression,
  FluentPattern,
  FunctionReferenceNode,
  InternalFluentArgs,
  InternalFluentFormatResult,
  InternalFluentVariable,
  MessageReferenceNode,
  NumberLiteralNode,
  PatternElement,
  ResolutionScope,
  ResolvedCallArguments,
  ResolvedValue,
  SelectExpressionNode,
  SelectVariantNode,
  StringLiteralNode,
  TermReferenceNode,
} from "ttunlov:text/_fluent/types";
import { createNullRecord, defineOwnProperty } from "ttunlov:text/_fluent/types";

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
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index] as string;
    const optionValue = options[key];
    if (optionValue !== undefined) {
      cacheKey += `${key}=${String(optionValue)}|`;
    }
  }
  return cacheKey;
}

function getCachedPluralRules(
  bundle: BundleState,
  numberOptions: Intl.NumberFormatOptions | undefined,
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
      pluralOptions = filtered as Intl.PluralRulesOptions;
      cacheKey = buildOptionsCacheKey(filtered);
    }
  }

  let rules = bundle.pluralRulesCache.get(cacheKey);
  if (rules === undefined) {
    rules = new Intl.PluralRules(bundle.locales as string[], pluralOptions);
    bundle.pluralRulesCache.set(cacheKey, rules);
  }
  return rules;
}

function getCachedNumberFormat(
  bundle: BundleState,
  options: Intl.NumberFormatOptions | undefined,
): Intl.NumberFormat {
  const cacheKey = buildOptionsCacheKey(options as Readonly<Record<string, unknown>> | undefined);
  let formatter = bundle.numberFormatCache.get(cacheKey);
  if (formatter === undefined) {
    formatter = new Intl.NumberFormat(bundle.locales as string[], options);
    bundle.numberFormatCache.set(cacheKey, formatter);
  }
  return formatter;
}

function getCachedDateTimeFormat(
  bundle: BundleState,
  options: Intl.DateTimeFormatOptions | undefined,
): Intl.DateTimeFormat {
  const cacheKey = buildOptionsCacheKey(options as Readonly<Record<string, unknown>> | undefined);
  let formatter = bundle.dateTimeFormatCache.get(cacheKey);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat(bundle.locales as string[], options);
    bundle.dateTimeFormatCache.set(cacheKey, formatter);
  }
  return formatter;
}

// --- Built-in Fluent Functions ----------------------------------------------

function extractAllowedOptions(
  named: Record<string, ResolvedValue>,
  allowedKeys: ReadonlySet<string>,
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

function builtinNumberFunction(
  positional: readonly ResolvedValue[],
  named: Record<string, ResolvedValue>,
  scope: ResolutionScope,
): ResolvedValue {
  const firstArgument = positional[0];
  if (firstArgument === undefined) {
    scope.errors.push("NUMBER() requires a numeric argument");
    return { fallback: "NUMBER()", type: "none" };
  }
  if (typeof firstArgument !== "string" && firstArgument.type === "none") {
    return { fallback: `NUMBER(${firstArgument.fallback})`, type: "none" };
  }

  const parsedOptions = extractAllowedOptions(named, NUMBER_ALLOWED_OPTIONS);
  if (typeof firstArgument !== "string" && firstArgument.type === "number") {
    const mergedOptions: Intl.NumberFormatOptions = {
      ...firstArgument.options,
      ...(parsedOptions as Intl.NumberFormatOptions),
    };
    return {
      options: mergedOptions,
      type: "number",
      value: firstArgument.value,
    };
  }
  if (typeof firstArgument !== "string" && firstArgument.type === "datetime") {
    return {
      options: parsedOptions as Intl.NumberFormatOptions,
      type: "number",
      value: firstArgument.value,
    };
  }

  scope.errors.push("Invalid argument to NUMBER()");
  return { fallback: "NUMBER()", type: "none" };
}

function builtinDateTimeFunction(
  positional: readonly ResolvedValue[],
  named: Record<string, ResolvedValue>,
  scope: ResolutionScope,
): ResolvedValue {
  const firstArgument = positional[0];
  if (firstArgument === undefined) {
    scope.errors.push("DATETIME() requires a numeric timestamp argument");
    return { fallback: "DATETIME()", type: "none" };
  }
  if (typeof firstArgument !== "string" && firstArgument.type === "none") {
    return { fallback: `DATETIME(${firstArgument.fallback})`, type: "none" };
  }

  const parsedOptions = extractAllowedOptions(named, DATETIME_ALLOWED_OPTIONS);
  if (typeof firstArgument !== "string" && firstArgument.type === "datetime") {
    const mergedOptions: Intl.DateTimeFormatOptions = {
      ...firstArgument.options,
      ...(parsedOptions as Intl.DateTimeFormatOptions),
    };
    return {
      options: mergedOptions,
      type: "datetime",
      value: firstArgument.value,
    };
  }
  if (typeof firstArgument !== "string" && firstArgument.type === "number") {
    return {
      options: parsedOptions as Intl.DateTimeFormatOptions,
      type: "datetime",
      value: firstArgument.value,
    };
  }

  scope.errors.push("Invalid argument to DATETIME()");
  return { fallback: "DATETIME()", type: "none" };
}

// --- Pattern & Expression Resolver ------------------------------------------

function resolvedValueToString(scope: ResolutionScope, value: ResolvedValue): string {
  if (typeof value === "string") {
    return value;
  }
  if (value.type === "none") {
    return `{${value.fallback}}`;
  }
  if (value.type === "number") {
    try {
      return getCachedNumberFormat(scope.bundle, value.options).format(value.value);
    } catch (error) {
      scope.errors.push(error instanceof Error ? error.message : String(error));
      return String(value.value);
    }
  }
  try {
    return getCachedDateTimeFormat(scope.bundle, value.options).format(value.value);
  } catch (error) {
    scope.errors.push(error instanceof Error ? error.message : String(error));
    return new Date(value.value).toISOString();
  }
}

function resolvedValueToVariable(
  scope: ResolutionScope,
  value: ResolvedValue,
): InternalFluentVariable {
  if (typeof value === "string") {
    return value;
  }
  if (value.type === "number" || value.type === "datetime") {
    return value.value;
  }
  return resolvedValueToString(scope, value);
}

function resolveCallArguments(
  scope: ResolutionScope,
  callArguments: readonly CallArgumentNode[],
): ResolvedCallArguments {
  const positional: ResolvedValue[] = [];
  const named = createNullRecord<ResolvedValue>();

  for (let index = 0; index < callArguments.length; index += 1) {
    const argument = callArguments[index] as CallArgumentNode;
    if (argument.type === "narg") {
      named[argument.name] = resolveExpression(scope, argument.value);
    } else {
      positional.push(resolveExpression(scope, argument));
    }
  }

  return { named, positional };
}

function resolveVariableReference(scope: ResolutionScope, name: string): ResolvedValue {
  if (scope.params !== undefined) {
    if (Object.hasOwn(scope.params, name)) {
      return scope.params[name] as ResolvedValue;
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

function resolveTermReference(scope: ResolutionScope, node: TermReferenceNode): ResolvedValue {
  const term = scope.bundle.terms.get(node.name);
  if (term === undefined) {
    scope.errors.push(`Unknown term: -${node.name}`);
    return { fallback: `-${node.name}`, type: "none" };
  }

  let targetPattern: FluentPattern | undefined;
  if (node.attribute !== undefined) {
    targetPattern = term.attributes.get(node.attribute);
    if (targetPattern === undefined) {
      scope.errors.push(`Unknown attribute: ${node.attribute}`);
      return { fallback: `-${node.name}.${node.attribute}`, type: "none" };
    }
  } else {
    targetPattern = term.value;
    if (targetPattern === undefined) {
      scope.errors.push(`No value: -${node.name}`);
      return { fallback: `-${node.name}`, type: "none" };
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
  scope: ResolutionScope,
  node: FunctionReferenceNode,
): ResolvedValue {
  const customFunction = scope.bundle.functions.get(node.name);
  const resolvedArgs = resolveCallArguments(scope, node.arguments);

  if (customFunction !== undefined) {
    const positionalVariables: InternalFluentVariable[] = [];
    for (let index = 0; index < resolvedArgs.positional.length; index += 1) {
      positionalVariables.push(
        resolvedValueToVariable(scope, resolvedArgs.positional[index] as ResolvedValue),
      );
    }
    const namedVariables: Record<string, InternalFluentVariable> = {};
    for (const [key, value] of Object.entries(resolvedArgs.named)) {
      defineOwnProperty(namedVariables, key, resolvedValueToVariable(scope, value));
    }
    try {
      const output = customFunction(positionalVariables, namedVariables);
      if (typeof output === "number") {
        return { options: undefined, type: "number", value: output };
      }
      return String(output);
    } catch (error) {
      scope.errors.push(error instanceof Error ? error.message : String(error));
      return { fallback: `${node.name}()`, type: "none" };
    }
  }

  if (node.name === "NUMBER") {
    return builtinNumberFunction(resolvedArgs.positional, resolvedArgs.named, scope);
  }
  if (node.name === "DATETIME") {
    return builtinDateTimeFunction(resolvedArgs.positional, resolvedArgs.named, scope);
  }

  scope.errors.push(`Unknown function: ${node.name}()`);
  return { fallback: `${node.name}()`, type: "none" };
}

function matchVariantKey(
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
  scope: ResolutionScope,
  node: SelectExpressionNode,
): ResolvedValue {
  const selector = resolveExpression(scope, node.selector);
  if (typeof selector === "string" || selector.type !== "none") {
    for (let index = 0; index < node.variants.length; index += 1) {
      const variant = node.variants[index] as SelectVariantNode;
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

function resolveExpression(scope: ResolutionScope, expression: FluentExpression): ResolvedValue {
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
  }
}

function resolveComplexPattern(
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
    for (let index = 0; index < pattern.length; index += 1) {
      const element = pattern[index] as PatternElement;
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
export function resolvePattern(scope: ResolutionScope, pattern: FluentPattern): ResolvedValue {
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
  bundle: BundleState,
  pattern: FluentPattern,
  args: InternalFluentArgs | undefined,
): InternalFluentFormatResult {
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
