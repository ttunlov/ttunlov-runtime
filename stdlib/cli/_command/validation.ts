/**
 * Primitive parsing, descriptor constraint validation, and option/positional
 * resolution helpers for CLI values.
 *
 * @module ttunlov:cli/_command/validation
 * @internal
 */
import type { AnyCommand, OptionDescriptor } from "ttunlov:cli/_command/types";
import { formatArgumentPlaceholder } from "ttunlov:cli/_command/help";
import { CLI_ERROR_KIND, CLIParseError } from "ttunlov:cli/_command/types";
import { toKebabCase } from "ttunlov:text/case";
import { findClosestMatch } from "ttunlov:text/similarity";

export const STRICT_NUMBER_PATTERN: RegExp = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/u;
const STRICT_INTEGER_PATTERN: RegExp = /^[+-]?\d+$/u;

export function parseStrictBoolean(rawValue: string): boolean {
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") {
    return true;
  }
  if (normalized === "false" || normalized === "0" || normalized === "no") {
    return false;
  }
  throw new CLIParseError(
    CLI_ERROR_KIND.invalidValue,
    `Expected a boolean ('true' or 'false'), got '${rawValue}'`,
  );
}

export function parseStrictNumber(rawValue: string): number {
  const trimmed = rawValue.trim();
  if (!STRICT_NUMBER_PATTERN.test(trimmed)) {
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Expected a finite number, got '${rawValue}'`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Expected a finite number, got '${rawValue}'`,
    );
  }
  return parsed;
}

export function parseStrictInteger(rawValue: string): number {
  const trimmed = rawValue.trim();
  if (!STRICT_INTEGER_PATTERN.test(trimmed)) {
    throw new CLIParseError(CLI_ERROR_KIND.invalidValue, `Expected an integer, got '${rawValue}'`);
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Integer '${rawValue}' is outside the safe integer range`,
    );
  }
  return parsed;
}

function validateStringConstraints(
  value: string,
  allowEmpty: boolean,
  minimumLength: number | undefined,
  maximumLength: number | undefined,
  pattern: RegExp | undefined,
): string | undefined {
  if (!allowEmpty && value.length === 0) {
    return "value must not be empty";
  }
  if (minimumLength !== undefined && value.length < minimumLength) {
    return `value length (${value.length}) must be at least ${minimumLength}`;
  }
  if (maximumLength !== undefined && value.length > maximumLength) {
    return `value length (${value.length}) must be at most ${maximumLength}`;
  }
  if (pattern !== undefined && !pattern.test(value)) {
    return `value '${value}' does not match required pattern ${pattern.toString()}`;
  }
  return undefined;
}

function validateNumericConstraints(
  value: number,
  minimum: number | undefined,
  maximum: number | undefined,
): string | undefined {
  if (minimum !== undefined && value < minimum) {
    return `value ${value} must be at least ${minimum}`;
  }
  if (maximum !== undefined && value > maximum) {
    return `value ${value} must be at most ${maximum}`;
  }
  return undefined;
}

export type ValidatableValueDescriptor = Pick<
  OptionDescriptor,
  | "allowEmpty"
  | "choices"
  | "maximum"
  | "maximumLength"
  | "minimum"
  | "minimumLength"
  | "parseValue"
  | "pattern"
  | "validateValue"
> & { readonly kind: string };

function isRepeatableValueOption(descriptor: OptionDescriptor): boolean {
  return descriptor.isMultiple && descriptor.kind !== "count";
}

export function validateParsedValue(
  rawValue: string,
  descriptor: ValidatableValueDescriptor,
  label: string,
): unknown {
  let parsed: unknown;
  try {
    parsed = descriptor.parseValue(rawValue);
  } catch (caughtError: unknown) {
    if (caughtError instanceof CLIParseError) {
      throw new CLIParseError(
        caughtError.kind,
        `Invalid value for ${label}: ${caughtError.message}`,
        caughtError.suggestion,
      );
    }
    const reason = caughtError instanceof Error ? caughtError.message : String(caughtError);
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Invalid value '${rawValue}' for ${label}: ${reason}`,
    );
  }

  let constraintFailure: string | undefined;
  if (descriptor.kind === "string" && typeof parsed === "string") {
    constraintFailure = validateStringConstraints(
      parsed,
      descriptor.allowEmpty,
      descriptor.minimumLength,
      descriptor.maximumLength,
      descriptor.pattern,
    );
  } else if (
    (descriptor.kind === "number" ||
      descriptor.kind === "integer" ||
      descriptor.kind === "count") &&
    typeof parsed === "number"
  ) {
    constraintFailure = validateNumericConstraints(parsed, descriptor.minimum, descriptor.maximum);
  } else if (
    descriptor.kind === "choice" &&
    descriptor.choices !== undefined &&
    (typeof parsed !== "string" || !descriptor.choices.includes(parsed))
  ) {
    const suggestion = findClosestMatch(rawValue, descriptor.choices);
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Invalid value '${rawValue}' for ${label} [possible values: ${descriptor.choices.join(", ")}]`,
      suggestion,
    );
  }

  if (constraintFailure !== undefined) {
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Invalid value for ${label}: ${constraintFailure}`,
    );
  }

  if (descriptor.validateValue !== undefined) {
    const customFailure = descriptor.validateValue(parsed);
    if (typeof customFailure === "string" && customFailure.length > 0) {
      throw new CLIParseError(
        CLI_ERROR_KIND.invalidValue,
        `Invalid value for ${label}: ${customFailure}`,
      );
    }
  }

  return parsed;
}

function coerceLoadedSingleValue(
  rawValue: unknown,
  descriptor: OptionDescriptor,
  label: string,
): unknown {
  if (descriptor.kind === "flag") {
    if (typeof rawValue === "boolean") {
      return rawValue;
    }
    if (typeof rawValue === "string") {
      return validateParsedValue(rawValue, descriptor, label);
    }
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Invalid value for ${label}: expected boolean`,
    );
  }
  if (descriptor.kind === "count") {
    if (typeof rawValue === "number") {
      if (!Number.isInteger(rawValue) || rawValue < 0) {
        throw new CLIParseError(
          CLI_ERROR_KIND.invalidValue,
          `Invalid value for ${label}: expected non-negative integer`,
        );
      }
      if (descriptor.maximum !== undefined && rawValue > descriptor.maximum) {
        throw new CLIParseError(
          CLI_ERROR_KIND.invalidValue,
          `Option ${label} cannot be specified more than ${descriptor.maximum} time(s)`,
        );
      }
      return rawValue;
    }
    if (typeof rawValue === "string") {
      return validateParsedValue(rawValue, descriptor, label);
    }
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Invalid value for ${label}: expected non-negative integer`,
    );
  }
  if (typeof rawValue === "string") {
    return validateParsedValue(rawValue, descriptor, label);
  }
  if (
    typeof rawValue === "number" &&
    (descriptor.kind === "number" || descriptor.kind === "integer")
  ) {
    return validateParsedValue(String(rawValue), descriptor, label);
  }
  throw new CLIParseError(
    CLI_ERROR_KIND.invalidValue,
    `Invalid value for ${label}: unexpected ${typeof rawValue} from option loader`,
  );
}

function validateItemCount(
  itemCount: number,
  descriptor: OptionDescriptor,
  flagDisplay: string,
): void {
  if (descriptor.minimumItems !== undefined && itemCount < descriptor.minimumItems) {
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Option '${flagDisplay}' requires at least ${descriptor.minimumItems} value(s)`,
    );
  }
  if (descriptor.maximumItems !== undefined && itemCount > descriptor.maximumItems) {
    throw new CLIParseError(
      CLI_ERROR_KIND.invalidValue,
      `Option '${flagDisplay}' accepts at most ${descriptor.maximumItems} value(s)`,
    );
  }
}

function validateLoadedOptionValue(
  rawValue: unknown,
  descriptor: OptionDescriptor,
  flagDisplay: string,
): unknown {
  const label = `'${flagDisplay}'`;
  if (isRepeatableValueOption(descriptor)) {
    const items = Array.isArray(rawValue) ? rawValue : [rawValue];
    const validatedItems = items.map((item) => coerceLoadedSingleValue(item, descriptor, label));
    validateItemCount(validatedItems.length, descriptor, flagDisplay);
    return validatedItems;
  }
  return coerceLoadedSingleValue(rawValue, descriptor, label);
}

export function resolveAndValidateOptions(
  activeCommand: AnyCommand,
  providedKeys: Readonly<ReadonlySet<string>>,
  rawOptionValues: Readonly<ReadonlyMap<string, unknown>>,
  loadedOptions: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const resolvedOptions: Record<string, unknown> = {};
  const optionEntries = Object.entries(activeCommand.options);
  const cliProvidedKeys = new Set(providedKeys);
  const effectiveProvidedKeys = new Set(providedKeys);

  for (const [key, descriptor] of optionEntries) {
    const flagDisplay = `--${toKebabCase(key)}`;

    if (cliProvidedKeys.has(key)) {
      const value = rawOptionValues.get(key);
      if (isRepeatableValueOption(descriptor) && Array.isArray(value)) {
        validateItemCount(value.length, descriptor, flagDisplay);
      }
      resolvedOptions[key] = value;
      continue;
    }

    const isSupersededByCLIConflict = descriptor.conflictsWith.some((conflictKey) =>
      cliProvidedKeys.has(conflictKey),
    );
    if (!isSupersededByCLIConflict && Object.hasOwn(loadedOptions, key)) {
      const rawLoaded = loadedOptions[key];
      if (rawLoaded !== undefined) {
        const validated = validateLoadedOptionValue(rawLoaded, descriptor, flagDisplay);
        resolvedOptions[key] = validated;
        if (descriptor.kind !== "flag" || validated === true) {
          effectiveProvidedKeys.add(key);
        }
        continue;
      }
    }

    if (descriptor.hasDefault) {
      resolvedOptions[key] = descriptor.defaultValue;
    } else if (isRepeatableValueOption(descriptor)) {
      if (descriptor.minimumItems !== undefined && descriptor.minimumItems > 0) {
        throw new CLIParseError(
          CLI_ERROR_KIND.missingRequiredOption,
          `Option '${flagDisplay}' requires at least ${descriptor.minimumItems} value(s)`,
        );
      }
      resolvedOptions[key] = [];
    } else if (descriptor.isRequired) {
      throw new CLIParseError(
        CLI_ERROR_KIND.missingRequiredOption,
        `The following required argument was not provided: '${flagDisplay} <${descriptor.valueName}>'`,
      );
    } else {
      resolvedOptions[key] = undefined;
    }
  }

  for (const [key, descriptor] of optionEntries) {
    if (!effectiveProvidedKeys.has(key)) {
      continue;
    }
    for (const conflictKey of descriptor.conflictsWith) {
      if (effectiveProvidedKeys.has(conflictKey)) {
        throw new CLIParseError(
          CLI_ERROR_KIND.conflict,
          `The argument '--${toKebabCase(key)}' cannot be used with '--${toKebabCase(conflictKey)}'`,
        );
      }
    }
    for (const requiredKey of descriptor.requires) {
      if (!effectiveProvidedKeys.has(requiredKey)) {
        throw new CLIParseError(
          CLI_ERROR_KIND.missingRequirement,
          `The argument '--${toKebabCase(key)}' requires '--${toKebabCase(requiredKey)}' to also be provided`,
        );
      }
    }
  }

  return resolvedOptions;
}

export function resolveAndValidatePositionals(
  activeCommand: AnyCommand,
  collectedPositionals: readonly string[],
): Readonly<Record<string, unknown>> {
  const resolvedArguments: Record<string, unknown> = {};
  let positionalCursor = 0;

  for (const [argKey, descriptor] of Object.entries(activeCommand.arguments)) {
    const placeholder = formatArgumentPlaceholder(argKey, descriptor);

    if (descriptor.isVariadic) {
      const remaining = collectedPositionals.slice(positionalCursor);
      positionalCursor = collectedPositionals.length;
      if (descriptor.minimumItems !== undefined && remaining.length < descriptor.minimumItems) {
        throw new CLIParseError(
          CLI_ERROR_KIND.missingRequiredArgument,
          `Argument '${placeholder}' requires at least ${descriptor.minimumItems} value(s)`,
        );
      }
      if (descriptor.maximumItems !== undefined && remaining.length > descriptor.maximumItems) {
        throw new CLIParseError(
          CLI_ERROR_KIND.unexpectedArgument,
          `Argument '${placeholder}' accepts at most ${descriptor.maximumItems} value(s)`,
        );
      }
      resolvedArguments[argKey] = remaining.map((rawItem) =>
        validateParsedValue(rawItem, descriptor, `'${placeholder}'`),
      );
      continue;
    }

    const rawPositional = collectedPositionals[positionalCursor];
    if (rawPositional !== undefined) {
      positionalCursor += 1;
      resolvedArguments[argKey] = validateParsedValue(
        rawPositional,
        descriptor,
        `'${placeholder}'`,
      );
    } else if (descriptor.hasDefault) {
      resolvedArguments[argKey] = descriptor.defaultValue;
    } else if (descriptor.isOptional) {
      resolvedArguments[argKey] = undefined;
    } else {
      throw new CLIParseError(
        CLI_ERROR_KIND.missingRequiredArgument,
        `The following required argument was not provided: '${placeholder}'`,
      );
    }
  }

  if (positionalCursor < collectedPositionals.length) {
    const extra = collectedPositionals[positionalCursor] ?? "";
    throw new CLIParseError(
      CLI_ERROR_KIND.unexpectedArgument,
      `Unexpected argument '${extra}' found`,
    );
  }

  return resolvedArguments;
}
