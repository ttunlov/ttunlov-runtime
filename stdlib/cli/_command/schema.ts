/**
 * Command schema construction, global option propagation, and validation.
 *
 * @module ttunlov:cli/_command/schema
 * @internal
 */
import type {
  AnyCommand,
  ArgumentMap,
  Command,
  CommandDefinition,
  OptionDescriptor,
  OptionMap,
  SubcommandMap,
} from "ttunlov:cli/_command/types";
import { toKebabCase } from "ttunlov:text/case";

const KEBAB_NAME_PATTERN: RegExp = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;

function validateOptionReferences(
  command: AnyCommand,
  key: string,
  targets: readonly string[],
  relationLabel: "conflictsWith" | "requires",
): void {
  const verb = relationLabel === "conflictsWith" ? "conflict with" : "require";
  for (const targetKey of targets) {
    if (targetKey === key) {
      throw new TypeError(`Option '${key}' in command '${command.name}' cannot ${verb} itself`);
    }
    if (!Object.hasOwn(command.options, targetKey)) {
      throw new TypeError(
        `Option '${key}' in command '${command.name}' declares ${relationLabel} target '${targetKey}' which does not exist`,
      );
    }
  }
}

function validateCommandSchema(command: AnyCommand): void {
  if (!KEBAB_NAME_PATTERN.test(command.name)) {
    throw new TypeError(
      `Invalid command name '${command.name}': must be lowercase kebab-case (for example 'my-tool')`,
    );
  }

  for (const alias of command.aliases) {
    if (!KEBAB_NAME_PATTERN.test(alias) || alias.length < 2) {
      throw new TypeError(
        `Invalid command alias '${alias}': aliases must be at least 2 characters in kebab-case`,
      );
    }
  }

  const seenFlagNames = new Set<string>(
    command.version === undefined ? ["help"] : ["help", "version"],
  );
  const optionEntries = Object.entries(command.options);
  for (const [key] of optionEntries) {
    const longName = toKebabCase(key);
    if (!KEBAB_NAME_PATTERN.test(longName) || longName.length < 2) {
      throw new TypeError(
        `Invalid option name '${key}' (--${longName}): long options must be at least 2 characters in kebab-case`,
      );
    }
    if (seenFlagNames.has(longName)) {
      throw new TypeError(`Duplicate or reserved option name '--${longName}'`);
    }
    seenFlagNames.add(longName);
  }

  for (const [key, descriptor] of optionEntries) {
    validateOptionReferences(command, key, descriptor.conflictsWith, "conflictsWith");
    validateOptionReferences(command, key, descriptor.requires, "requires");
  }

  const argumentEntries = Object.entries(command.arguments);
  let sawOptional = false;
  for (let index = 0; index < argumentEntries.length; index += 1) {
    const entry = argumentEntries[index];
    if (entry === undefined) {
      continue;
    }
    const [argName, descriptor] = entry;
    if (descriptor.isVariadic && index !== argumentEntries.length - 1) {
      throw new TypeError(
        `Variadic argument '${argName}' must be the last entry in command '${command.name}'`,
      );
    }
    if (descriptor.isOptional) {
      sawOptional = true;
    } else if (sawOptional) {
      throw new TypeError(
        `Required positional argument '${argName}' cannot follow an optional positional argument in command '${command.name}'`,
      );
    }
  }

  const seenSubcommandNames = new Set<string>(["help"]);
  for (const subcommand of Object.values(command.subcommands)) {
    if (seenSubcommandNames.has(subcommand.name)) {
      throw new TypeError(
        `Duplicate or reserved subcommand name '${subcommand.name}' in command '${command.name}'`,
      );
    }
    seenSubcommandNames.add(subcommand.name);
    for (const alias of subcommand.aliases) {
      if (seenSubcommandNames.has(alias)) {
        throw new TypeError(
          `Duplicate or reserved subcommand alias '${alias}' in command '${command.name}'`,
        );
      }
      seenSubcommandNames.add(alias);
    }
  }
}

function propagateGlobalOptions(
  subcommands: SubcommandMap,
  parentOptions: OptionMap,
): SubcommandMap {
  const globalEntries = Object.entries(parentOptions).filter(
    ([, descriptor]) => descriptor.isGlobal,
  );
  if (globalEntries.length === 0 || Object.keys(subcommands).length === 0) {
    return subcommands;
  }

  const nextSubcommands: Record<string, AnyCommand> = {};
  for (const [key, subcommand] of Object.entries(subcommands)) {
    const mergedOptions: Record<string, OptionDescriptor> = { ...subcommand.options };
    for (const [optionKey, descriptor] of globalEntries) {
      if (!(optionKey in mergedOptions)) {
        mergedOptions[optionKey] = descriptor;
      }
    }
    const nestedSubcommands = propagateGlobalOptions(subcommand.subcommands, mergedOptions);
    nextSubcommands[key] = {
      ...subcommand,
      options: mergedOptions,
      subcommands: nestedSubcommands,
    };
  }
  return nextSubcommands;
}

/**
 * Creates an immutable, strongly-typed CLI command descriptor.
 *
 * @param definition Declarative command metadata, positional arguments, long options, subcommands, and handler.
 * @returns Immutable `Command` usable with `parseCommand()`, `runCommand()`, `formatHelp()`, and `generateCompletions()`.
 * @throws `TypeError` When the command schema contains invalid names, single-character options, duplicate names, or invalid argument ordering.
 *
 * @example
 * ```ts
 * import { createCommand, flag, integerOption, positional, runCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "serve-app",
 *   version: "1.0.0",
 *   description: "Start the local HTTP server",
 *   arguments: {
 *     directory: positional({ description: "Root directory to serve", default: "." }),
 *   },
 *   options: {
 *     port: integerOption({ default: 8080, minimum: 1, maximum: 65535, description: "Port to listen on" }),
 *     verbose: flag({ description: "Enable verbose request logging" }),
 *   },
 *   run({ arguments: parsedArguments, options }) {
 *     console.log(`Serving ${parsedArguments.directory} on :${options.port} (verbose=${options.verbose})`);
 *   },
 * });
 *
 * await runCommand(app);
 * ```
 */
export function createCommand<
  const TArguments extends ArgumentMap = Readonly<Record<string, never>>,
  const TOptions extends OptionMap = Readonly<Record<string, never>>,
  const TSubcommands extends SubcommandMap = Readonly<Record<string, never>>,
>(
  definition: CommandDefinition<TArguments, TOptions, TSubcommands>,
): Command<TArguments, TOptions, TSubcommands> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- empty record represents omitted optional TOptions default
  const options = (definition.options ?? {}) as TOptions;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- propagateGlobalOptions preserves the subcommand map keys and types
  const subcommands = propagateGlobalOptions(definition.subcommands ?? {}, options) as TSubcommands;

  const command: Command<TArguments, TOptions, TSubcommands> = {
    name: definition.name,
    version: definition.version,
    description: definition.description ?? "",
    longDescription: definition.longDescription,
    aliases: definition.aliases ? [...definition.aliases] : [],
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- empty record represents omitted optional TArguments default
    arguments: (definition.arguments ?? {}) as TArguments,
    beforeRun: definition.beforeRun,
    options,
    subcommands,
    examples: definition.examples ? [...definition.examples] : [],
    afterHelp: definition.afterHelp,
    allowPassthroughArguments: definition.allowPassthroughArguments === true,
    run: definition.run,
  };
  validateCommandSchema(command);
  return command;
}
