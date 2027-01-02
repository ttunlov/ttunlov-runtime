/**
 * Shared types, constants, and error classes for the CLI command framework.
 *
 * @module ttunlov:cli/_command/types
 * @internal
 */
import type { OptionLoader } from "ttunlov:cli/types";
import type { Logger } from "ttunlov:io/logger";

// ============================================================================
// Constants & Enums
// ============================================================================

/**
 * Supported shells for completion script generation via `generateCompletions()`.
 *
 * @example
 * ```ts
 * import { createCommand, generateCompletions, SHELL_COMPLETION_TYPE } from "ttunlov:cli/command";
 *
 * const app = createCommand({ name: "my-tool" });
 * console.log(generateCompletions(app, SHELL_COMPLETION_TYPE.bash));
 * ```
 */
export const SHELL_COMPLETION_TYPE: {
  readonly bash: "bash";
  readonly zsh: "zsh";
  readonly fish: "fish";
  readonly powershell: "powershell";
} = {
  bash: "bash",
  zsh: "zsh",
  fish: "fish",
  powershell: "powershell",
};

/**
 * Union of supported shell completion target identifiers.
 *
 * @example
 * ```ts
 * import type { ShellCompletionType } from "ttunlov:cli/command";
 * import { SHELL_COMPLETION_TYPE } from "ttunlov:cli/command";
 *
 * const targetShell: ShellCompletionType = SHELL_COMPLETION_TYPE.zsh;
 * ```
 */
export type ShellCompletionType =
  (typeof SHELL_COMPLETION_TYPE)[keyof typeof SHELL_COMPLETION_TYPE];

/**
 * Structured error categories emitted by `CLIParseError`.
 *
 * @example
 * ```ts
 * import { CLI_ERROR_KIND, createCommand, parseCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({ name: "my-tool" });
 * const outcome = await parseCommand(app, ["--unknown"]);
 * if (outcome.kind === "error" && outcome.error.kind === CLI_ERROR_KIND.unknownOption) {
 *   console.error(outcome.error.message);
 * }
 * ```
 */
export const CLI_ERROR_KIND: {
  readonly unknownOption: "unknown_option";
  readonly shortOptionUnsupported: "short_option_unsupported";
  readonly unknownCommand: "unknown_command";
  readonly missingRequiredOption: "missing_required_option";
  readonly missingRequiredArgument: "missing_required_argument";
  readonly missingOptionValue: "missing_option_value";
  readonly unexpectedArgument: "unexpected_argument";
  readonly invalidValue: "invalid_value";
  readonly conflict: "conflict";
  readonly missingRequirement: "missing_requirement";
  readonly subcommandRequired: "subcommand_required";
} = {
  unknownOption: "unknown_option",
  shortOptionUnsupported: "short_option_unsupported",
  unknownCommand: "unknown_command",
  missingRequiredOption: "missing_required_option",
  missingRequiredArgument: "missing_required_argument",
  missingOptionValue: "missing_option_value",
  unexpectedArgument: "unexpected_argument",
  invalidValue: "invalid_value",
  conflict: "conflict",
  missingRequirement: "missing_requirement",
  subcommandRequired: "subcommand_required",
};

/**
 * Union of structured `CLIParseError` diagnostic kinds.
 *
 * @example
 * ```ts
 * import type { CLIErrorKind } from "ttunlov:cli/command";
 * import { CLI_ERROR_KIND } from "ttunlov:cli/command";
 *
 * const kind: CLIErrorKind = CLI_ERROR_KIND.invalidValue;
 * ```
 */
export type CLIErrorKind = (typeof CLI_ERROR_KIND)[keyof typeof CLI_ERROR_KIND];

// ============================================================================
// Errors
// ============================================================================

/**
 * Thrown (or returned in `CLIParseOutcome`) when user CLI input fails syntax,
 * type, constraint, or custom validation.
 *
 * @example
 * ```ts
 * import { CLI_ERROR_KIND, CLIParseError } from "ttunlov:cli/command";
 *
 * const error = new CLIParseError(
 *   CLI_ERROR_KIND.unknownOption,
 *   "Unexpected argument '--prot' found",
 *   "--port",
 * );
 * console.error(error.kind, error.suggestion);
 * ```
 */
export class CLIParseError extends Error {
  /** Machine-readable diagnostic category. */
  readonly kind: CLIErrorKind;
  /** Optional closest-match suggestion (for example `"--port"` or `"build"`). */
  readonly suggestion: string | undefined;

  constructor(kind: CLIErrorKind, message: string, suggestion?: string) {
    super(message);
    this.name = "CLIParseError";
    this.kind = kind;
    this.suggestion = suggestion;
  }
}

// ============================================================================
// Option & Argument Descriptors
// ============================================================================

/**
 * Validation callback returning an error message string on failure, or `void`/`undefined` on success.
 *
 * @example
 * ```ts
 * import type { ValueValidator } from "ttunlov:cli/command";
 *
 * const validateEven: ValueValidator<number> = (value) =>
 *   value % 2 === 0 ? undefined : "must be an even integer";
 * ```
 */
export type ValueValidator<ValueType> = (value: ValueType) => string | undefined | void;

/**
 * Shared metadata for all long-named CLI options (`--<name>`).
 *
 * @example
 * ```ts
 * import type { BaseOptionConfiguration } from "ttunlov:cli/command";
 *
 * const shared: BaseOptionConfiguration = {
 *   description: "Port number to bind",
 *   valueName: "PORT",
 * };
 * ```
 */
export interface BaseOptionConfiguration {
  /** Option keys that cannot be combined with this option. */
  readonly conflictsWith?: readonly string[];
  /** Human-readable description displayed in `--help`. */
  readonly description?: string;
  /** Propagate this option to all descendant subcommands (and accept it before subcommands). */
  readonly isGlobal?: boolean;
  /** Hide this option from `--help` output while still accepting it. */
  readonly isHidden?: boolean;
  /** Option keys that must also be provided whenever this option is set. */
  readonly requires?: readonly string[];
  /** Placeholder label shown in `--help` (for example `"PORT"` or `"PATH"`). */
  readonly valueName?: string;
}

/**
 * Configuration for `flag()`.
 *
 * @example
 * ```ts
 * import type { FlagOptionConfiguration } from "ttunlov:cli/command";
 *
 * const options: FlagOptionConfiguration = {
 *   description: "Enable colored output",
 *   default: true,
 *   isNegatable: true,
 * };
 * ```
 */
export interface FlagOptionConfiguration extends BaseOptionConfiguration {
  /**
   * Default boolean value.
   *
   * @default `false`
   */
  readonly default?: boolean;
  /** Allow `--no-<option>` negation to explicitly set `false`. */
  readonly isNegatable?: boolean;
}

/**
 * Configuration for `countOption()`.
 *
 * @example
 * ```ts
 * import type { CountOptionConfiguration } from "ttunlov:cli/command";
 *
 * const options: CountOptionConfiguration = {
 *   description: "Increase log verbosity",
 *   maximum: 3,
 * };
 * ```
 */
export interface CountOptionConfiguration extends BaseOptionConfiguration {
  /** Optional inclusive upper bound on repeat count. */
  readonly maximum?: number;
}

/**
 * Configuration for `stringOption()`.
 *
 * @example
 * ```ts
 * import type { StringOptionConfiguration } from "ttunlov:cli/command";
 *
 * const options: StringOptionConfiguration<true, false, false> = {
 *   description: "Host interface to bind",
 *   default: "127.0.0.1",
 * };
 * ```
 */
export interface StringOptionConfiguration<
  HasDefault extends boolean = boolean,
  IsRequired extends boolean = boolean,
  IsMultiple extends boolean = boolean,
> extends BaseOptionConfiguration {
  /** Reject empty strings (`""`) when `false`. */
  readonly allowEmpty?: boolean;
  readonly default?: HasDefault extends true ? string : never;
  readonly isMultiple?: IsMultiple;
  readonly isRequired?: IsRequired;
  readonly maximumItems?: number;
  readonly maximumLength?: number;
  readonly minimumItems?: number;
  readonly minimumLength?: number;
  readonly pattern?: RegExp;
  readonly validate?: ValueValidator<string>;
}

/**
 * Configuration for `numberOption()` and `integerOption()`.
 *
 * @example
 * ```ts
 * import type { NumericOptionConfiguration } from "ttunlov:cli/command";
 *
 * const options: NumericOptionConfiguration<true, false, false> = {
 *   description: "TCP port to listen on",
 *   default: 8080,
 *   minimum: 1,
 *   maximum: 65535,
 * };
 * ```
 */
export interface NumericOptionConfiguration<
  HasDefault extends boolean = boolean,
  IsRequired extends boolean = boolean,
  IsMultiple extends boolean = boolean,
> extends BaseOptionConfiguration {
  readonly default?: HasDefault extends true ? number : never;
  readonly isMultiple?: IsMultiple;
  readonly isRequired?: IsRequired;
  readonly maximum?: number;
  readonly maximumItems?: number;
  readonly minimum?: number;
  readonly minimumItems?: number;
  readonly validate?: ValueValidator<number>;
}

/**
 * Configuration for `choiceOption()`.
 *
 * @example
 * ```ts
 * import type { ChoiceOptionConfiguration } from "ttunlov:cli/command";
 *
 * const options: ChoiceOptionConfiguration<"json" | "text", true, false, false> = {
 *   description: "Output format",
 *   default: "text",
 * };
 * ```
 */
export interface ChoiceOptionConfiguration<
  ChoiceType extends string,
  HasDefault extends boolean = boolean,
  IsRequired extends boolean = boolean,
  IsMultiple extends boolean = boolean,
> extends BaseOptionConfiguration {
  readonly default?: HasDefault extends true ? ChoiceType : never;
  readonly isMultiple?: IsMultiple;
  readonly isRequired?: IsRequired;
  readonly maximumItems?: number;
  readonly minimumItems?: number;
  readonly validate?: ValueValidator<ChoiceType>;
}

/**
 * Configuration for `customOption()`.
 *
 * @example
 * ```ts
 * import type { CustomOptionConfiguration } from "ttunlov:cli/command";
 *
 * const options: CustomOptionConfiguration<URL, false, true, false> = {
 *   description: "Target endpoint URL",
 *   isRequired: true,
 *   parse(rawValue) {
 *     return new URL(rawValue);
 *   },
 * };
 * ```
 */
export interface CustomOptionConfiguration<
  ValueType,
  HasDefault extends boolean = boolean,
  IsRequired extends boolean = boolean,
  IsMultiple extends boolean = boolean,
> extends BaseOptionConfiguration {
  readonly default?: HasDefault extends true ? ValueType : never;
  readonly isMultiple?: IsMultiple;
  readonly isRequired?: IsRequired;
  readonly maximumItems?: number;
  readonly minimumItems?: number;
  /** Converts raw CLI/environment text into `ValueType`. Throw an `Error` on invalid input. */
  readonly parse: (rawValue: string) => ValueType;
  readonly validate?: ValueValidator<ValueType>;
}

/**
 * Internal kind tag for option descriptors.
 *
 * @example
 * ```ts
 * import type { OptionDescriptorKind } from "ttunlov:cli/command";
 *
 * const descriptorKind: OptionDescriptorKind = "integer";
 * ```
 */
export type OptionDescriptorKind =
  | "flag"
  | "count"
  | "string"
  | "number"
  | "integer"
  | "choice"
  | "custom";

/**
 * Strongly-typed option descriptor produced by option factory functions.
 *
 * @example
 * ```ts
 * import type { OptionDescriptor } from "ttunlov:cli/command";
 * import { flag } from "ttunlov:cli/command";
 *
 * const verbose: OptionDescriptor<boolean> = flag({ description: "Verbose output" });
 * ```
 */
export interface OptionDescriptor<ValueType = unknown> {
  /** Phantom type brand used strictly for compile-time inference. */
  readonly __inferredValue?: ValueType;
  readonly allowEmpty: boolean;
  readonly choices: readonly string[] | undefined;
  readonly conflictsWith: readonly string[];
  readonly defaultValue: unknown;
  readonly description: string;
  readonly hasDefault: boolean;
  readonly isGlobal: boolean;
  readonly isHidden: boolean;
  readonly isMultiple: boolean;
  readonly isNegatable: boolean;
  readonly isRequired: boolean;
  readonly kind: OptionDescriptorKind;
  readonly maximum: number | undefined;
  readonly maximumItems: number | undefined;
  readonly maximumLength: number | undefined;
  readonly minimum: number | undefined;
  readonly minimumItems: number | undefined;
  readonly minimumLength: number | undefined;
  readonly parseValue: (rawValue: string) => unknown;
  readonly pattern: RegExp | undefined;
  readonly requires: readonly string[];
  readonly validateValue: ((value: unknown) => string | undefined | void) | undefined;
  readonly valueName: string;
}

/**
 * Shared metadata for positional arguments.
 *
 * @example
 * ```ts
 * import type { BaseArgumentConfiguration } from "ttunlov:cli/command";
 *
 * const shared: BaseArgumentConfiguration = {
 *   description: "Path to input file",
 *   valueName: "FILE",
 * };
 * ```
 */
export interface BaseArgumentConfiguration {
  readonly description?: string;
  readonly valueName?: string;
}

/**
 * Configuration for `positional()`.
 *
 * @example
 * ```ts
 * import type { StringArgumentConfiguration } from "ttunlov:cli/command";
 *
 * const options: StringArgumentConfiguration<true, false> = {
 *   description: "Root directory to serve",
 *   default: ".",
 * };
 * ```
 */
export interface StringArgumentConfiguration<
  HasDefault extends boolean = boolean,
  IsOptional extends boolean = boolean,
> extends BaseArgumentConfiguration {
  readonly allowEmpty?: boolean;
  readonly default?: HasDefault extends true ? string : never;
  readonly isOptional?: IsOptional;
  readonly maximumLength?: number;
  readonly minimumLength?: number;
  readonly pattern?: RegExp;
  readonly validate?: ValueValidator<string>;
}

/**
 * Configuration for `numberArgument()` and `integerArgument()`.
 *
 * @example
 * ```ts
 * import type { NumericArgumentConfiguration } from "ttunlov:cli/command";
 *
 * const options: NumericArgumentConfiguration<true, false> = {
 *   description: "Number of retry attempts",
 *   default: 3,
 *   minimum: 0,
 * };
 * ```
 */
export interface NumericArgumentConfiguration<
  HasDefault extends boolean = boolean,
  IsOptional extends boolean = boolean,
> extends BaseArgumentConfiguration {
  readonly default?: HasDefault extends true ? number : never;
  readonly isOptional?: IsOptional;
  readonly maximum?: number;
  readonly minimum?: number;
  readonly validate?: ValueValidator<number>;
}

/**
 * Configuration for `choiceArgument()`.
 *
 * @example
 * ```ts
 * import type { ChoiceArgumentConfiguration } from "ttunlov:cli/command";
 *
 * const options: ChoiceArgumentConfiguration<"dev" | "prod", true, false> = {
 *   description: "Build target mode",
 *   default: "dev",
 * };
 * ```
 */
export interface ChoiceArgumentConfiguration<
  ChoiceType extends string,
  HasDefault extends boolean = boolean,
  IsOptional extends boolean = boolean,
> extends BaseArgumentConfiguration {
  readonly default?: HasDefault extends true ? ChoiceType : never;
  readonly isOptional?: IsOptional;
  readonly validate?: ValueValidator<ChoiceType>;
}

/**
 * Configuration for `customArgument()`.
 *
 * @example
 * ```ts
 * import type { CustomArgumentConfiguration } from "ttunlov:cli/command";
 *
 * const options: CustomArgumentConfiguration<Date, false, false> = {
 *   description: "Start date",
 *   parse(rawValue) {
 *     return new Date(rawValue);
 *   },
 * };
 * ```
 */
export interface CustomArgumentConfiguration<
  ValueType,
  HasDefault extends boolean = boolean,
  IsOptional extends boolean = boolean,
> extends BaseArgumentConfiguration {
  readonly default?: HasDefault extends true ? ValueType : never;
  readonly isOptional?: IsOptional;
  readonly parse: (rawValue: string) => ValueType;
  readonly validate?: ValueValidator<ValueType>;
}

/**
 * Configuration for `variadic()` trailing positional arguments.
 *
 * @example
 * ```ts
 * import type { VariadicArgumentConfiguration } from "ttunlov:cli/command";
 *
 * const options: VariadicArgumentConfiguration = {
 *   description: "Input file paths",
 *   minimumItems: 1,
 * };
 * ```
 */
export interface VariadicArgumentConfiguration<
  ValueType = string,
> extends BaseArgumentConfiguration {
  readonly allowEmpty?: boolean;
  readonly maximumItems?: number;
  readonly minimumItems?: number;
  readonly parse?: (rawValue: string) => ValueType;
  readonly validate?: ValueValidator<ValueType>;
}

/**
 * Strongly-typed positional argument descriptor.
 *
 * @example
 * ```ts
 * import type { ArgumentDescriptor } from "ttunlov:cli/command";
 * import { positional } from "ttunlov:cli/command";
 *
 * const target: ArgumentDescriptor<string> = positional({ description: "Input file" });
 * ```
 */
export interface ArgumentDescriptor<ValueType = unknown> {
  /** Phantom type brand used strictly for compile-time inference. */
  readonly __inferredValue?: ValueType;
  readonly allowEmpty: boolean;
  readonly choices: readonly string[] | undefined;
  readonly defaultValue: unknown;
  readonly description: string;
  readonly hasDefault: boolean;
  readonly isOptional: boolean;
  readonly isVariadic: boolean;
  readonly kind: "string" | "number" | "integer" | "choice" | "custom";
  readonly maximum: number | undefined;
  readonly maximumItems: number | undefined;
  readonly maximumLength: number | undefined;
  readonly minimum: number | undefined;
  readonly minimumItems: number | undefined;
  readonly minimumLength: number | undefined;
  readonly parseValue: (rawValue: string) => unknown;
  readonly pattern: RegExp | undefined;
  readonly validateValue: ((value: unknown) => string | undefined | void) | undefined;
  readonly valueName: string | undefined;
}

// ============================================================================
// Type Inference Utilities
// ============================================================================

/**
 * Record of named CLI options.
 *
 * @example
 * ```ts
 * import type { OptionMap } from "ttunlov:cli/command";
 * import { flag } from "ttunlov:cli/command";
 *
 * const options: OptionMap = { verbose: flag({ description: "Verbose output" }) };
 * ```
 */
export type OptionMap = Readonly<Record<string, OptionDescriptor>>;

/**
 * Record of ordered positional CLI arguments.
 *
 * @example
 * ```ts
 * import type { ArgumentMap } from "ttunlov:cli/command";
 * import { positional } from "ttunlov:cli/command";
 *
 * const args: ArgumentMap = { file: positional({ description: "Source file" }) };
 * ```
 */
export type ArgumentMap = Readonly<Record<string, ArgumentDescriptor>>;

/**
 * Record of named subcommands.
 *
 * @example
 * ```ts
 * import type { SubcommandMap } from "ttunlov:cli/command";
 * import { createCommand } from "ttunlov:cli/command";
 *
 * const subcommands: SubcommandMap = { build: createCommand({ name: "build" }) };
 * ```
 */
export type SubcommandMap = Readonly<Record<string, AnyCommand>>;

/**
 * Covariant erased command interface accepted by `subcommands`, `formatHelp()`, and `generateCompletions()`.
 *
 * @example
 * ```ts
 * import type { AnyCommand } from "ttunlov:cli/command";
 * import { formatHelp } from "ttunlov:cli/command";
 *
 * function printHelp(command: AnyCommand): void {
 *   console.log(formatHelp(command));
 * }
 * ```
 */
export interface AnyCommand {
  readonly afterHelp: string | undefined;
  readonly aliases: readonly string[];
  readonly allowPassthroughArguments: boolean;
  readonly arguments: ArgumentMap;
  readonly beforeRun: ((context: CommandContext<never, never>) => void | Promise<void>) | undefined;
  readonly description: string;
  readonly examples: readonly CommandExample[];
  readonly longDescription: string | undefined;
  readonly name: string;
  readonly options: OptionMap;
  readonly run: ((context: CommandContext<never, never>) => void | Promise<void>) | undefined;
  readonly subcommands: SubcommandMap;
  readonly version: string | undefined;
}

/**
 * Infers the strongly-typed parsed options object from an `OptionMap`.
 *
 * @example
 * ```ts
 * import type { InferOptions } from "ttunlov:cli/command";
 * import { flag, integerOption } from "ttunlov:cli/command";
 *
 * const schema = { port: integerOption({ default: 8080 }), verbose: flag() };
 * type ParsedOptions = InferOptions<typeof schema>;
 * ```
 */
export type InferOptions<TOptions extends OptionMap> = {
  readonly [Key in keyof TOptions]: TOptions[Key] extends OptionDescriptor<infer ValueType>
    ? ValueType
    : never;
};

/**
 * Infers the strongly-typed parsed positional arguments object from an `ArgumentMap`.
 *
 * @example
 * ```ts
 * import type { InferArguments } from "ttunlov:cli/command";
 * import { positional } from "ttunlov:cli/command";
 *
 * const schema = { entry: positional({ default: "mod.ts" }) };
 * type ParsedArguments = InferArguments<typeof schema>;
 * ```
 */
export type InferArguments<TArguments extends ArgumentMap> = {
  readonly [Key in keyof TArguments]: TArguments[Key] extends ArgumentDescriptor<infer ValueType>
    ? ValueType
    : never;
};

/**
 * Context passed to a command's `run()` handler.
 *
 * @example
 * ```ts
 * import type { CommandContext } from "ttunlov:cli/command";
 *
 * function handleRun(context: CommandContext): void {
 *   console.log(context.commandPath.join(" "), context.rawArguments);
 * }
 * ```
 */
export interface CommandContext<
  TArguments extends ArgumentMap = ArgumentMap,
  TOptions extends OptionMap = OptionMap,
> {
  /** Strongly-typed validated positional arguments. */
  readonly arguments: InferArguments<TArguments>;
  /** Resolved command path (for example `["mytool", "remote", "add"]`). */
  readonly commandPath: readonly string[];
  /** Active CLI logger (either the default console logger or caller-supplied `options.logger`). */
  readonly logger: Readonly<Logger>;
  /** Strongly-typed validated options. */
  readonly options: InferOptions<TOptions>;
  /** Raw arguments after `--` (if any) or unparsed trailing tokens. */
  readonly rawArguments: readonly string[];
}

/**
 * Usage example displayed in `--help`.
 *
 * @example
 * ```ts
 * import type { CommandExample } from "ttunlov:cli/command";
 *
 * const example: CommandExample = {
 *   command: "serve-app ./public --port 3000",
 *   description: "Serve static files on port 3000",
 * };
 * ```
 */
export interface CommandExample {
  /** Example invocation line. */
  readonly command: string;
  /** Short explanation of what the example demonstrates. */
  readonly description?: string;
}

/**
 * Declarative definition passed to `createCommand()`.
 *
 * @example
 * ```ts
 * import type { CommandDefinition } from "ttunlov:cli/command";
 *
 * const definition: CommandDefinition = {
 *   name: "hello",
 *   description: "Print a greeting",
 *   run() {
 *     console.log("Hello!");
 *   },
 * };
 * ```
 */
export interface CommandDefinition<
  TArguments extends ArgumentMap = Readonly<Record<string, never>>,
  TOptions extends OptionMap = Readonly<Record<string, never>>,
  TSubcommands extends SubcommandMap = Readonly<Record<string, never>>,
> {
  /** Optional epilogue rendered at the end of `--help`. */
  readonly afterHelp?: string;
  /** Alternate long names for subcommand invocation (must be kebab-case, never single-letter). */
  readonly aliases?: readonly string[];
  /**
   * When `true`, tokens after `--` are collected exclusively in `context.rawArguments`
   * instead of being validated against declared positional arguments.
   *
   * @default `false`
   */
  readonly allowPassthroughArguments?: boolean;
  /** Ordered positional argument descriptors. */
  readonly arguments?: TArguments;
  /** Optional hook invoked before this command (or any descendant subcommand) runs. */
  readonly beforeRun?: (context: CommandContext<TArguments, TOptions>) => void | Promise<void>;
  /** Short summary shown in parent command lists and the `--help` header. */
  readonly description?: string;
  /** Usage examples rendered in `--help`. */
  readonly examples?: readonly CommandExample[];
  /** Extended help text printed below the summary in `--help`. */
  readonly longDescription?: string;
  /** Command name (kebab-case, for example `"build"` or `"my-tool"`). */
  readonly name: string;
  /** Long-named option descriptors (`--<kebab-name>`). */
  readonly options?: TOptions;
  /** Handler invoked by `runCommand()` when this command is matched. */
  readonly run?: (context: CommandContext<TArguments, TOptions>) => void | Promise<void>;
  /** Nested subcommands. */
  readonly subcommands?: TSubcommands;
  /** Optional semantic version string (enables `--version`). */
  readonly version?: string;
}

/**
 * Immutable compiled CLI command descriptor returned by `createCommand()`.
 *
 * @example
 * ```ts
 * import type { Command } from "ttunlov:cli/command";
 * import { createCommand } from "ttunlov:cli/command";
 *
 * const app: Command = createCommand({ name: "my-tool", description: "Example CLI" });
 * ```
 */
export interface Command<
  TArguments extends ArgumentMap = ArgumentMap,
  TOptions extends OptionMap = OptionMap,
  TSubcommands extends SubcommandMap = SubcommandMap,
> {
  readonly afterHelp: string | undefined;
  readonly aliases: readonly string[];
  readonly allowPassthroughArguments: boolean;
  readonly arguments: TArguments;
  readonly beforeRun:
    | ((context: CommandContext<TArguments, TOptions>) => void | Promise<void>)
    | undefined;
  readonly description: string;
  readonly examples: readonly CommandExample[];
  readonly longDescription: string | undefined;
  readonly name: string;
  readonly options: TOptions;
  readonly run:
    | ((context: CommandContext<TArguments, TOptions>) => void | Promise<void>)
    | undefined;
  readonly subcommands: TSubcommands;
  readonly version: string | undefined;
}

/**
 * Formatting and runtime options for `parseCommand()`, `formatHelp()`, and `runCommand()`.
 *
 * @example
 * ```ts
 * import type { CLIParseOptions } from "ttunlov:cli/command";
 *
 * const options: CLIParseOptions = {
 *   useColor: false,
 *   optionLoaders: [() => ({ port: 3000 })],
 * };
 * ```
 */
export interface CLIParseOptions {
  /**
   * Ordered sync or async option loaders merged in array order (last wins,
   * and explicit CLI flags always take highest precedence).
   */
  readonly optionLoaders?: readonly OptionLoader[];
  /**
   * Override ANSI color rendering. When omitted, detects TTY and `NO_COLOR`.
   *
   * @default `undefined`
   */
  readonly useColor?: boolean;
}

/**
 * Options for `runCommand()`.
 *
 * @example
 * ```ts
 * import type { RunCommandOptions } from "ttunlov:cli/command";
 *
 * const options: RunCommandOptions = {
 *   argv: ["--help"],
 *   useColor: false,
 *   writeOutput(text) {
 *     console.log(text);
 *   },
 * };
 * ```
 */
export interface RunCommandOptions extends CLIParseOptions {
  /**
   * Override raw CLI arguments.
   *
   * @default `getArguments()`
   */
  readonly argv?: readonly string[];
  /**
   * Logger used for CLI feedback messages (validation errors, unknown flags,
   * suggestions) and forwarded to `context.logger`.
   *
   * @default console-only logger with timestamps disabled
   */
  readonly logger?: Readonly<Logger>;
  /**
   * Custom exit handler.
   *
   * @default `exit(code)` from `ttunlov:runtime/lifecycle`
   */
  readonly onExit?: (code: number) => void;
  /**
   * Custom stdout writer for `--help` and `--version` output.
   *
   * @default `console.log`
   */
  readonly writeOutput?: (text: string) => void;
}

/**
 * Discriminated union returned by pure `parseCommand()`.
 *
 * @example
 * ```ts
 * import type { CLIParseOutcome } from "ttunlov:cli/command";
 * import { createCommand, parseCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({ name: "my-tool" });
 * const outcome: CLIParseOutcome = await parseCommand(app, ["--help"]);
 * if (outcome.kind === "help") {
 *   console.log(outcome.text);
 * }
 * ```
 */
export type CLIParseOutcome<
  TArguments extends ArgumentMap = ArgumentMap,
  TOptions extends OptionMap = OptionMap,
> =
  | {
      readonly arguments: InferArguments<TArguments>;
      readonly command: AnyCommand;
      readonly commandPath: readonly string[];
      readonly kind: "match";
      readonly options: InferOptions<TOptions>;
      readonly rawArguments: readonly string[];
    }
  | {
      readonly commandPath: readonly string[];
      readonly kind: "help";
      readonly text: string;
    }
  | {
      readonly kind: "version";
      readonly text: string;
    }
  | {
      readonly commandPath: readonly string[];
      readonly error: Readonly<CLIParseError>;
      readonly exitCode: number;
      readonly formatted: string;
      readonly kind: "error";
    };
