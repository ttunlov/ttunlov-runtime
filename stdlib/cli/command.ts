/**
 * `ttunlov:cli/command`: Strongly-typed, long-flag-only CLI framework with strict input
 * validation, formatted help and error output, and shell completion generation.
 *
 * @module
 */
export {
  choiceArgument,
  choiceOption,
  countOption,
  customArgument,
  customOption,
  flag,
  integerArgument,
  integerOption,
  numberArgument,
  numberOption,
  positional,
  stringOption,
  variadic,
} from "ttunlov:cli/_command/builders";
export { generateCompletions } from "ttunlov:cli/_command/completion";
export { formatHelp } from "ttunlov:cli/_command/help";
export { parseCommand } from "ttunlov:cli/_command/parser";
export { runCommand } from "ttunlov:cli/_command/runner";
export { createCommand } from "ttunlov:cli/_command/schema";
export type {
  AnyCommand,
  ArgumentDescriptor,
  ArgumentMap,
  BaseArgumentConfiguration,
  BaseOptionConfiguration,
  ChoiceArgumentConfiguration,
  ChoiceOptionConfiguration,
  CLIErrorKind,
  CLIParseOptions,
  CLIParseOutcome,
  Command,
  CommandContext,
  CommandDefinition,
  CommandExample,
  CountOptionConfiguration,
  CustomArgumentConfiguration,
  CustomOptionConfiguration,
  FlagOptionConfiguration,
  InferArguments,
  InferOptions,
  NumericArgumentConfiguration,
  NumericOptionConfiguration,
  OptionDescriptor,
  OptionDescriptorKind,
  OptionMap,
  RunCommandOptions,
  ShellCompletionType,
  StringArgumentConfiguration,
  StringOptionConfiguration,
  SubcommandMap,
  ValueValidator,
  VariadicArgumentConfiguration,
} from "ttunlov:cli/_command/types";
export { CLI_ERROR_KIND, CLIParseError, SHELL_COMPLETION_TYPE } from "ttunlov:cli/_command/types";
