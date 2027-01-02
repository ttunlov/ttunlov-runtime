/**
 * Factory builders for CLI option and positional argument descriptors.
 *
 * @module ttunlov:cli/_command/builders
 * @internal
 */
import type {
  ArgumentDescriptor,
  BaseArgumentConfiguration,
  BaseOptionConfiguration,
  ChoiceArgumentConfiguration,
  ChoiceOptionConfiguration,
  CountOptionConfiguration,
  CustomArgumentConfiguration,
  CustomOptionConfiguration,
  FlagOptionConfiguration,
  NumericArgumentConfiguration,
  NumericOptionConfiguration,
  OptionDescriptor,
  OptionDescriptorKind,
  StringArgumentConfiguration,
  StringOptionConfiguration,
  ValueValidator,
  VariadicArgumentConfiguration,
} from "ttunlov:cli/_command/types";
import {
  parseStrictBoolean,
  parseStrictInteger,
  parseStrictNumber,
} from "ttunlov:cli/_command/validation";

// ============================================================================
// Internal Descriptor Builders
// ============================================================================

type OptionalFields<RecordType> = {
  readonly [Key in keyof RecordType]?: RecordType[Key] | undefined;
};

type OptionDescriptorOverrides<ValueType> = Pick<
  OptionDescriptor<ValueType>,
  "kind" | "valueName" | "parseValue"
> &
  OptionalFields<
    Omit<
      OptionDescriptor<ValueType>,
      "kind" | "valueName" | "parseValue" | "validateValue" | "__inferredValue"
    >
  > & {
    readonly validateValue?: ValueValidator<ValueType> | undefined;
  };

function widenValidator(
  validator: ValueValidator<never> | undefined,
): ((value: unknown) => string | undefined | void) | undefined {
  if (validator === undefined) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ValueValidator is stored contravariantly as ValueValidator<never> and invoked with the parsed value
  return validator as (value: unknown) => string | undefined | void;
}

function buildOptionDescriptor<ValueType>(
  overrides: OptionDescriptorOverrides<ValueType>,
): OptionDescriptor<ValueType> {
  return {
    kind: overrides.kind,
    description: overrides.description ?? "",
    valueName: overrides.valueName,
    isRequired: overrides.isRequired === true,
    isMultiple: overrides.isMultiple === true,
    isNegatable: overrides.isNegatable === true,
    isGlobal: overrides.isGlobal === true,
    isHidden: overrides.isHidden === true,
    hasDefault: overrides.hasDefault === true,
    defaultValue: overrides.defaultValue,
    choices: overrides.choices,
    allowEmpty: overrides.allowEmpty ?? true,
    minimum: overrides.minimum,
    maximum: overrides.maximum,
    minimumLength: overrides.minimumLength,
    maximumLength: overrides.maximumLength,
    pattern: overrides.pattern,
    minimumItems: overrides.minimumItems,
    maximumItems: overrides.maximumItems,
    conflictsWith: overrides.conflictsWith ?? [],
    requires: overrides.requires ?? [],
    parseValue: overrides.parseValue,
    validateValue: widenValidator(overrides.validateValue),
  };
}

interface CommonValueOptionConfiguration<ValueType> extends BaseOptionConfiguration {
  readonly default?: ValueType;
  readonly isMultiple?: boolean;
  readonly isRequired?: boolean;
  readonly maximumItems?: number;
  readonly minimumItems?: number;
  readonly validate?: ValueValidator<ValueType>;
}

function createValueOption<ValueType>(
  kind: OptionDescriptorKind,
  defaultValueName: string,
  parseValue: (rawValue: string) => unknown,
  configuration: CommonValueOptionConfiguration<ValueType>,
  extra: OptionalFields<
    Omit<OptionDescriptorOverrides<ValueType>, "kind" | "valueName" | "parseValue">
  > = {},
): OptionDescriptor<ValueType | readonly ValueType[] | undefined> {
  return buildOptionDescriptor({
    kind,
    description: configuration.description,
    valueName: configuration.valueName ?? defaultValueName,
    isRequired: configuration.isRequired,
    isMultiple: configuration.isMultiple,
    isGlobal: configuration.isGlobal,
    isHidden: configuration.isHidden,
    hasDefault: configuration.default !== undefined,
    defaultValue: configuration.default,
    minimumItems: configuration.minimumItems,
    maximumItems: configuration.maximumItems,
    conflictsWith: configuration.conflictsWith,
    requires: configuration.requires,
    parseValue,
    validateValue: configuration.validate,
    ...extra,
  }) as OptionDescriptor<ValueType | readonly ValueType[] | undefined>;
}

type ArgumentDescriptorOverrides = Pick<ArgumentDescriptor, "kind" | "parseValue"> &
  OptionalFields<
    Omit<ArgumentDescriptor, "kind" | "parseValue" | "validateValue" | "__inferredValue">
  > & {
    readonly validateValue?: ValueValidator<never> | undefined;
  };

function buildArgumentDescriptor<ValueType>(
  overrides: ArgumentDescriptorOverrides,
): ArgumentDescriptor<ValueType> {
  return {
    kind: overrides.kind,
    description: overrides.description ?? "",
    valueName: overrides.valueName,
    isOptional: overrides.isOptional === true,
    isVariadic: overrides.isVariadic === true,
    hasDefault: overrides.hasDefault === true,
    defaultValue: overrides.defaultValue,
    choices: overrides.choices,
    allowEmpty: overrides.allowEmpty ?? true,
    minimum: overrides.minimum,
    maximum: overrides.maximum,
    minimumLength: overrides.minimumLength,
    maximumLength: overrides.maximumLength,
    pattern: overrides.pattern,
    minimumItems: overrides.minimumItems,
    maximumItems: overrides.maximumItems,
    parseValue: overrides.parseValue,
    validateValue: widenValidator(overrides.validateValue),
  };
}

interface CommonValueArgumentConfiguration<ValueType> extends BaseArgumentConfiguration {
  readonly default?: ValueType;
  readonly isOptional?: boolean;
  readonly validate?: ValueValidator<ValueType>;
}

function createValueArgument<ValueType>(
  kind: ArgumentDescriptor["kind"],
  parseValue: (rawValue: string) => unknown,
  configuration: CommonValueArgumentConfiguration<ValueType>,
  extra: OptionalFields<Omit<ArgumentDescriptorOverrides, "kind" | "parseValue">> = {},
): ArgumentDescriptor<ValueType | undefined> {
  const hasDefault = configuration.default !== undefined;
  return buildArgumentDescriptor<ValueType | undefined>({
    kind,
    description: configuration.description,
    valueName: configuration.valueName,
    isOptional: configuration.isOptional === true || hasDefault,
    hasDefault,
    defaultValue: configuration.default,
    parseValue,
    validateValue: configuration.validate,
    ...extra,
  });
}

// ============================================================================
// Option Factories (Long-Flag-Only)
// ============================================================================

/**
 * Defines a boolean long flag (`--<name>`). Supports optional `--no-<name>` negation.
 *
 * @param configuration Optional flag description, default, negation, and constraints.
 * @returns Option descriptor for a boolean flag.
 *
 * @example
 * ```ts
 * import { createCommand, flag } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "lint",
 *   options: {
 *     fix: flag({ description: "Apply automatic fixes", isNegatable: true }),
 *   },
 * });
 * ```
 */
export function flag(configuration: FlagOptionConfiguration = {}): OptionDescriptor<boolean> {
  return buildOptionDescriptor<boolean>({
    kind: "flag",
    description: configuration.description,
    valueName: "",
    isNegatable: configuration.isNegatable,
    isGlobal: configuration.isGlobal,
    isHidden: configuration.isHidden,
    hasDefault: true,
    defaultValue: configuration.default ?? false,
    conflictsWith: configuration.conflictsWith,
    requires: configuration.requires,
    parseValue: parseStrictBoolean,
  });
}

/**
 * Defines a repeatable counting long flag (`--verbose --verbose` produces `2`).
 *
 * @param configuration Optional description, maximum count, and constraints.
 * @returns Option descriptor for a counting flag.
 *
 * @example
 * ```ts
 * import { countOption, createCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "sync",
 *   options: {
 *     verbose: countOption({ description: "Increase log verbosity", maximum: 3 }),
 *   },
 * });
 * ```
 */
export function countOption(
  configuration: CountOptionConfiguration = {},
): OptionDescriptor<number> {
  return buildOptionDescriptor<number>({
    kind: "count",
    description: configuration.description,
    valueName: "",
    isMultiple: true,
    isGlobal: configuration.isGlobal,
    isHidden: configuration.isHidden,
    hasDefault: true,
    defaultValue: 0,
    minimum: 0,
    maximum: configuration.maximum,
    conflictsWith: configuration.conflictsWith,
    requires: configuration.requires,
    parseValue: parseStrictInteger,
  });
}

/**
 * Defines a string-valued long option (`--<name> <VALUE>`).
 *
 * @param configuration Optional string option configuration and validation constraints.
 * @returns Option descriptor for a string option.
 *
 * @example
 * ```ts
 * import { createCommand, stringOption } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "serve",
 *   options: {
 *     host: stringOption({ default: "127.0.0.1", description: "Host interface to bind" }),
 *   },
 * });
 * ```
 */
export function stringOption(
  configuration: StringOptionConfiguration<false, false, true> & { readonly isMultiple: true },
): OptionDescriptor<readonly string[]>;
export function stringOption(
  configuration: StringOptionConfiguration<true, boolean, false> & { readonly default: string },
): OptionDescriptor<string>;
export function stringOption(
  configuration: StringOptionConfiguration<false, true, false> & { readonly isRequired: true },
): OptionDescriptor<string>;
export function stringOption(
  configuration?: StringOptionConfiguration<false, false, false>,
): OptionDescriptor<string | undefined>;
export function stringOption(
  configuration: StringOptionConfiguration = {},
): OptionDescriptor<string | readonly string[] | undefined> {
  return createValueOption(
    "string",
    "STRING",
    (rawValue: string): string => rawValue,
    configuration,
    {
      allowEmpty: configuration.allowEmpty,
      minimumLength: configuration.minimumLength,
      maximumLength: configuration.maximumLength,
      pattern: configuration.pattern,
    },
  );
}

/**
 * Defines a finite decimal number long option (`--<name> <NUMBER>`).
 *
 * @param configuration Optional numeric option configuration and bounds.
 * @returns Option descriptor for a numeric option.
 *
 * @example
 * ```ts
 * import { createCommand, numberOption } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "bench",
 *   options: {
 *     timeout: numberOption({ default: 2.5, minimum: 0.1, description: "Timeout in seconds" }),
 *   },
 * });
 * ```
 */
export function numberOption(
  configuration: NumericOptionConfiguration<false, false, true> & { readonly isMultiple: true },
): OptionDescriptor<readonly number[]>;
export function numberOption(
  configuration: NumericOptionConfiguration<true, boolean, false> & { readonly default: number },
): OptionDescriptor<number>;
export function numberOption(
  configuration: NumericOptionConfiguration<false, true, false> & { readonly isRequired: true },
): OptionDescriptor<number>;
export function numberOption(
  configuration?: NumericOptionConfiguration<false, false, false>,
): OptionDescriptor<number | undefined>;
export function numberOption(
  configuration: NumericOptionConfiguration = {},
): OptionDescriptor<number | readonly number[] | undefined> {
  return createValueOption("number", "NUMBER", parseStrictNumber, configuration, {
    allowEmpty: false,
    minimum: configuration.minimum,
    maximum: configuration.maximum,
  });
}

/**
 * Defines a strict safe-integer long option (`--<name> <INTEGER>`).
 *
 * @param configuration Optional integer option configuration and bounds.
 * @returns Option descriptor for an integer option.
 *
 * @example
 * ```ts
 * import { createCommand, integerOption } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "serve",
 *   options: {
 *     port: integerOption({ default: 8080, minimum: 1, maximum: 65535 }),
 *   },
 * });
 * ```
 */
export function integerOption(
  configuration: NumericOptionConfiguration<false, false, true> & { readonly isMultiple: true },
): OptionDescriptor<readonly number[]>;
export function integerOption(
  configuration: NumericOptionConfiguration<true, boolean, false> & { readonly default: number },
): OptionDescriptor<number>;
export function integerOption(
  configuration: NumericOptionConfiguration<false, true, false> & { readonly isRequired: true },
): OptionDescriptor<number>;
export function integerOption(
  configuration?: NumericOptionConfiguration<false, false, false>,
): OptionDescriptor<number | undefined>;
export function integerOption(
  configuration: NumericOptionConfiguration = {},
): OptionDescriptor<number | readonly number[] | undefined> {
  return createValueOption("integer", "INTEGER", parseStrictInteger, configuration, {
    allowEmpty: false,
    minimum: configuration.minimum,
    maximum: configuration.maximum,
  });
}

/**
 * Defines an enumerated string-literal long option (`--<name> <CHOICE>`).
 *
 * @param choices Non-empty tuple of allowed string literal values.
 * @param configuration Optional choice option configuration and constraints.
 * @returns Option descriptor for an enumerated choice option.
 * @throws `TypeError` When `choices` is empty.
 *
 * @example
 * ```ts
 * import { choiceOption, createCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "report",
 *   options: {
 *     format: choiceOption(["text", "json"], { default: "text", description: "Output format" }),
 *   },
 * });
 * ```
 */
export function choiceOption<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration: ChoiceOptionConfiguration<Choices[number], false, false, true> & {
    readonly isMultiple: true;
  },
): OptionDescriptor<readonly Choices[number][]>;
export function choiceOption<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration: ChoiceOptionConfiguration<Choices[number], true, boolean, false> & {
    readonly default: Choices[number];
  },
): OptionDescriptor<Choices[number]>;
export function choiceOption<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration: ChoiceOptionConfiguration<Choices[number], false, true, false> & {
    readonly isRequired: true;
  },
): OptionDescriptor<Choices[number]>;
export function choiceOption<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration?: ChoiceOptionConfiguration<Choices[number], false, false, false>,
): OptionDescriptor<Choices[number] | undefined>;
export function choiceOption<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration: ChoiceOptionConfiguration<Choices[number]> = {},
): OptionDescriptor<Choices[number] | readonly Choices[number][] | undefined> {
  if (choices.length === 0) {
    throw new TypeError("choiceOption requires at least one allowed value");
  }
  return createValueOption(
    "choice",
    "VALUE",
    (rawValue: string): string => rawValue,
    configuration,
    {
      choices: [...choices],
      allowEmpty: false,
    },
  );
}

/**
 * Defines a custom-parsed long option (`--<name> <VALUE>`) inferring its return type from `parse`.
 *
 * @param configuration Custom option parser, default, and validation settings.
 * @returns Option descriptor for a custom-parsed option.
 *
 * @example
 * ```ts
 * import { createCommand, customOption } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "fetch",
 *   options: {
 *     endpoint: customOption({
 *       isRequired: true,
 *       parse(rawValue) {
 *         return new URL(rawValue);
 *       },
 *     }),
 *   },
 * });
 * ```
 */
export function customOption<ValueType>(
  configuration: CustomOptionConfiguration<ValueType, false, false, true> & {
    readonly isMultiple: true;
  },
): OptionDescriptor<readonly ValueType[]>;
export function customOption<ValueType>(
  configuration: CustomOptionConfiguration<ValueType, true, boolean, false> & {
    readonly default: ValueType;
  },
): OptionDescriptor<ValueType>;
export function customOption<ValueType>(
  configuration: CustomOptionConfiguration<ValueType, false, true, false> & {
    readonly isRequired: true;
  },
): OptionDescriptor<ValueType>;
export function customOption<ValueType>(
  configuration: CustomOptionConfiguration<ValueType, false, false, false>,
): OptionDescriptor<ValueType | undefined>;
export function customOption<ValueType>(
  configuration: CustomOptionConfiguration<ValueType>,
): OptionDescriptor<ValueType | readonly ValueType[] | undefined> {
  return createValueOption("custom", "VALUE", configuration.parse, configuration);
}

// ============================================================================
// Positional Argument Factories
// ============================================================================

/**
 * Defines a string positional argument (required by default unless `isOptional: true` or `default` is set).
 *
 * @param configuration Optional string argument configuration and validation constraints.
 * @returns Argument descriptor for a string positional argument.
 *
 * @example
 * ```ts
 * import { createCommand, positional } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "open",
 *   arguments: {
 *     file: positional({ description: "Path to open" }),
 *   },
 * });
 * ```
 */
export function positional(
  configuration: StringArgumentConfiguration<true> & { readonly default: string },
): ArgumentDescriptor<string>;
export function positional(
  configuration: StringArgumentConfiguration<false, true> & { readonly isOptional: true },
): ArgumentDescriptor<string | undefined>;
export function positional(
  configuration?: StringArgumentConfiguration<false, false>,
): ArgumentDescriptor<string>;
export function positional(
  configuration: StringArgumentConfiguration = {},
): ArgumentDescriptor<string | undefined> {
  return createValueArgument("string", (rawValue: string): string => rawValue, configuration, {
    allowEmpty: configuration.allowEmpty,
    minimumLength: configuration.minimumLength,
    maximumLength: configuration.maximumLength,
    pattern: configuration.pattern,
  });
}

/**
 * Defines a finite decimal number positional argument.
 *
 * @param configuration Optional numeric argument configuration and bounds.
 * @returns Argument descriptor for a numeric positional argument.
 *
 * @example
 * ```ts
 * import { createCommand, numberArgument } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "scale",
 *   arguments: {
 *     factor: numberArgument({ default: 1.0, minimum: 0.1 }),
 *   },
 * });
 * ```
 */
export function numberArgument(
  configuration: NumericArgumentConfiguration<true> & { readonly default: number },
): ArgumentDescriptor<number>;
export function numberArgument(
  configuration: NumericArgumentConfiguration<false, true> & { readonly isOptional: true },
): ArgumentDescriptor<number | undefined>;
export function numberArgument(
  configuration?: NumericArgumentConfiguration<false, false>,
): ArgumentDescriptor<number>;
export function numberArgument(
  configuration: NumericArgumentConfiguration = {},
): ArgumentDescriptor<number | undefined> {
  return createValueArgument("number", parseStrictNumber, configuration, {
    allowEmpty: false,
    minimum: configuration.minimum,
    maximum: configuration.maximum,
  });
}

/**
 * Defines a strict safe-integer positional argument.
 *
 * @param configuration Optional integer argument configuration and bounds.
 * @returns Argument descriptor for an integer positional argument.
 *
 * @example
 * ```ts
 * import { createCommand, integerArgument } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "repeat",
 *   arguments: {
 *     count: integerArgument({ default: 1, minimum: 1 }),
 *   },
 * });
 * ```
 */
export function integerArgument(
  configuration: NumericArgumentConfiguration<true> & { readonly default: number },
): ArgumentDescriptor<number>;
export function integerArgument(
  configuration: NumericArgumentConfiguration<false, true> & { readonly isOptional: true },
): ArgumentDescriptor<number | undefined>;
export function integerArgument(
  configuration?: NumericArgumentConfiguration<false, false>,
): ArgumentDescriptor<number>;
export function integerArgument(
  configuration: NumericArgumentConfiguration = {},
): ArgumentDescriptor<number | undefined> {
  return createValueArgument("integer", parseStrictInteger, configuration, {
    allowEmpty: false,
    minimum: configuration.minimum,
    maximum: configuration.maximum,
  });
}

/**
 * Defines an enumerated string-literal positional argument.
 *
 * @param choices Non-empty tuple of allowed string literal values.
 * @param configuration Optional choice argument configuration and constraints.
 * @returns Argument descriptor for an enumerated choice positional argument.
 * @throws `TypeError` When `choices` is empty.
 *
 * @example
 * ```ts
 * import { choiceArgument, createCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "build",
 *   arguments: {
 *     mode: choiceArgument(["debug", "release"], { default: "debug" }),
 *   },
 * });
 * ```
 */
export function choiceArgument<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration: ChoiceArgumentConfiguration<Choices[number], true> & {
    readonly default: Choices[number];
  },
): ArgumentDescriptor<Choices[number]>;
export function choiceArgument<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration: ChoiceArgumentConfiguration<Choices[number], false, true> & {
    readonly isOptional: true;
  },
): ArgumentDescriptor<Choices[number] | undefined>;
export function choiceArgument<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration?: ChoiceArgumentConfiguration<Choices[number], false, false>,
): ArgumentDescriptor<Choices[number]>;
export function choiceArgument<const Choices extends readonly [string, ...string[]]>(
  choices: Choices,
  configuration: ChoiceArgumentConfiguration<Choices[number]> = {},
): ArgumentDescriptor<Choices[number] | undefined> {
  if (choices.length === 0) {
    throw new TypeError("choiceArgument requires at least one allowed value");
  }
  return createValueArgument("choice", (rawValue: string): string => rawValue, configuration, {
    choices: [...choices],
    allowEmpty: false,
  });
}

/**
 * Defines a custom-parsed positional argument.
 *
 * @param configuration Custom argument parser, default, and validation settings.
 * @returns Argument descriptor for a custom-parsed positional argument.
 *
 * @example
 * ```ts
 * import { createCommand, customArgument } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "schedule",
 *   arguments: {
 *     when: customArgument({
 *       parse(rawValue) {
 *         return new Date(rawValue);
 *       },
 *     }),
 *   },
 * });
 * ```
 */
export function customArgument<ValueType>(
  configuration: CustomArgumentConfiguration<ValueType, true> & {
    readonly default: ValueType;
  },
): ArgumentDescriptor<ValueType>;
export function customArgument<ValueType>(
  configuration: CustomArgumentConfiguration<ValueType, false, true> & {
    readonly isOptional: true;
  },
): ArgumentDescriptor<ValueType | undefined>;
export function customArgument<ValueType>(
  configuration: CustomArgumentConfiguration<ValueType, false, false>,
): ArgumentDescriptor<ValueType>;
export function customArgument<ValueType>(
  configuration: CustomArgumentConfiguration<ValueType>,
): ArgumentDescriptor<ValueType | undefined> {
  return createValueArgument("custom", configuration.parse, configuration);
}

/**
 * Defines a trailing variadic positional argument collecting zero or more values (`readonly T[]`).
 * Must appear as the final entry in `command.arguments`.
 *
 * @param configuration Optional variadic argument parser and item-count constraints.
 * @returns Argument descriptor for a variadic positional argument.
 *
 * @example
 * ```ts
 * import { createCommand, variadic } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "format",
 *   arguments: {
 *     files: variadic({ description: "Files to format", minimumItems: 1 }),
 *   },
 * });
 * ```
 */
export function variadic<ValueType = string>(
  configuration: VariadicArgumentConfiguration<ValueType> = {},
): ArgumentDescriptor<readonly ValueType[]> {
  return buildArgumentDescriptor<readonly ValueType[]>({
    kind: configuration.parse === undefined ? "string" : "custom",
    description: configuration.description,
    valueName: configuration.valueName,
    isOptional: (configuration.minimumItems ?? 0) === 0,
    isVariadic: true,
    allowEmpty: configuration.allowEmpty,
    minimumItems: configuration.minimumItems,
    maximumItems: configuration.maximumItems,
    parseValue: configuration.parse ?? ((rawValue: string): unknown => rawValue),
    validateValue: configuration.validate,
  });
}
