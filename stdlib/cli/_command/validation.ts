/**
 * Primitive parsing and descriptor constraint validation helpers for CLI values.
 *
 * @module
 * @internal
 */
import { CLI_ERROR_KIND, CLIParseError } from "ttunlov:cli/_command/types";
import { findClosestMatch } from "ttunlov:text/similarity";

export const STRICT_NUMBER_PATTERN: RegExp = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const STRICT_INTEGER_PATTERN: RegExp = /^[+-]?\d+$/;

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

export interface ValidatableValueDescriptor {
  readonly allowEmpty: boolean;
  readonly choices: readonly string[] | undefined;
  readonly kind: string;
  readonly maximum: number | undefined;
  readonly maximumLength: number | undefined;
  readonly minimum: number | undefined;
  readonly minimumLength: number | undefined;
  readonly parseValue: (raw: string) => unknown;
  readonly pattern: RegExp | undefined;
  readonly validateValue: ((value: unknown) => string | undefined | void) | undefined;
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
  } else if (descriptor.kind === "choice" && descriptor.choices !== undefined) {
    if (typeof parsed !== "string" || !descriptor.choices.includes(parsed)) {
      const suggestion = findClosestMatch(rawValue, descriptor.choices);
      throw new CLIParseError(
        CLI_ERROR_KIND.invalidValue,
        `Invalid value '${rawValue}' for ${label} [possible values: ${descriptor.choices.join(", ")}]`,
        suggestion,
      );
    }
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
