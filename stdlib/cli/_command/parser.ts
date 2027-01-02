/**
 * Subcommand resolution, argument tokenization, and option loader merging.
 *
 * @module ttunlov:cli/_command/parser
 * @internal
 */
import type {
  AnyCommand,
  ArgumentMap,
  CLIParseOptions,
  CLIParseOutcome,
  Command,
  InferArguments,
  InferOptions,
  OptionDescriptor,
  OptionMap,
  SubcommandMap,
} from "ttunlov:cli/_command/types";
import type { OptionLoaderContext } from "ttunlov:cli/types";
import { formatErrorOutput, formatHelp } from "ttunlov:cli/_command/help";
import { CLI_ERROR_KIND, CLIParseError } from "ttunlov:cli/_command/types";
import {
  parseStrictBoolean,
  resolveAndValidateOptions,
  resolveAndValidatePositionals,
  STRICT_NUMBER_PATTERN,
  validateParsedValue,
} from "ttunlov:cli/_command/validation";
import { createStyler } from "ttunlov:text/ansi";
import { toKebabCase } from "ttunlov:text/case";
import { findClosestMatch } from "ttunlov:text/similarity";

const USAGE_EXIT_CODE: number = 2;

function findSubcommand(command: AnyCommand, token: string): AnyCommand | undefined {
  for (const subcommand of Object.values(command.subcommands)) {
    if (subcommand.name === token || subcommand.aliases.includes(token)) {
      return subcommand;
    }
  }
  return undefined;
}

type OptionLookupEntry = {
  readonly descriptor: OptionDescriptor;
  readonly key: string;
};

function buildOptionLookup(options: OptionMap): {
  readonly allLongFlags: readonly string[];
  readonly byLongName: ReadonlyMap<string, OptionLookupEntry>;
} {
  const byLongName = new Map<string, OptionLookupEntry>();
  const allLongFlags: string[] = ["--help"];
  for (const [key, descriptor] of Object.entries(options)) {
    const longName = toKebabCase(key);
    byLongName.set(longName, { key, descriptor });
    if (!descriptor.isHidden) {
      allLongFlags.push(`--${longName}`);
      if (descriptor.isNegatable) {
        allLongFlags.push(`--no-${longName}`);
      }
    }
  }
  return { byLongName, allLongFlags };
}

function matchLongFlag(
  token: string,
  byLongName: Readonly<ReadonlyMap<string, OptionLookupEntry>>,
): {
  readonly inlineValue: string | undefined;
  readonly isNegated: boolean;
  readonly lookup: OptionLookupEntry | undefined;
  readonly rawFlagName: string;
} {
  const equalsIndex = token.indexOf("=");
  const rawFlagName = equalsIndex === -1 ? token.slice(2) : token.slice(2, equalsIndex);
  const inlineValue = equalsIndex === -1 ? undefined : token.slice(equalsIndex + 1);
  const directMatch = byLongName.get(rawFlagName);
  if (directMatch !== undefined) {
    return { inlineValue, isNegated: false, lookup: directMatch, rawFlagName };
  }
  if (rawFlagName.startsWith("no-")) {
    const positiveMatch = byLongName.get(rawFlagName.slice(3));
    if (positiveMatch !== undefined && positiveMatch.descriptor.isNegatable) {
      return { inlineValue, isNegated: true, lookup: positiveMatch, rawFlagName };
    }
  }
  return { inlineValue, isNegated: false, lookup: undefined, rawFlagName };
}

function isNegativeNumberLiteral(token: string): boolean {
  return token.length > 1 && token.startsWith("-") && STRICT_NUMBER_PATTERN.test(token);
}

function isShortFlagToken(token: string): boolean {
  return token.startsWith("-") && token.length > 1 && !isNegativeNumberLiteral(token);
}

function createUnknownCommandError(command: AnyCommand, unknownToken: string): CLIParseError {
  const candidates = Object.values(command.subcommands).map((subcommand) => subcommand.name);
  return new CLIParseError(
    CLI_ERROR_KIND.unknownCommand,
    `Unrecognized subcommand '${unknownToken}'`,
    findClosestMatch(unknownToken, candidates),
  );
}

function tryResolveMetaFlag(
  token: string,
  activeCommand: AnyCommand,
  commandPath: readonly string[],
  parseOptions: CLIParseOptions,
): CLIParseOutcome<never, never> | undefined {
  if (token === "--help") {
    return {
      kind: "help",
      text: formatHelp(activeCommand, { ...parseOptions, commandPath }),
      commandPath,
    };
  }
  if (token === "--version" && activeCommand.version !== undefined) {
    const styler = createStyler(
      parseOptions.useColor === undefined ? undefined : { enabled: parseOptions.useColor },
    );
    return {
      kind: "version",
      text: `${styler.bold(activeCommand.name)} ${styler.cyan(activeCommand.version)}`,
    };
  }
  return undefined;
}

type SubcommandResolution =
  | {
      readonly activeCommand: AnyCommand;
      readonly commandChain: readonly AnyCommand[];
      readonly commandPath: readonly string[];
      readonly kind: "resolved";
      readonly leadingGlobalTokens: readonly string[];
      readonly nextTokenIndex: number;
    }
  | { readonly kind: "outcome"; readonly outcome: CLIParseOutcome<never, never> };

function buildErrorOutcome(
  error: Readonly<CLIParseError>,
  command: AnyCommand,
  commandPath: readonly string[],
  useColor: boolean | undefined,
): Extract<CLIParseOutcome<never, never>, { readonly kind: "error" }> {
  return {
    commandPath,
    kind: "error",
    error,
    formatted: formatErrorOutput(error, command, commandPath, useColor),
    exitCode: USAGE_EXIT_CODE,
  };
}

function resolveSubcommandPath(
  rootCommand: AnyCommand,
  argv: readonly string[],
  parseOptions: CLIParseOptions,
): SubcommandResolution {
  let activeCommand = rootCommand;
  let cachedByLongName: ReadonlyMap<string, OptionLookupEntry> | undefined;
  const commandChain: AnyCommand[] = [activeCommand];
  const commandPath: string[] = [activeCommand.name];
  const leadingGlobalTokens: string[] = [];
  let tokenIndex = 0;

  while (tokenIndex < argv.length && Object.keys(activeCommand.subcommands).length > 0) {
    const token = argv[tokenIndex];
    if (token === undefined) {
      break;
    }
    const metaOutcome = tryResolveMetaFlag(token, activeCommand, commandPath, parseOptions);
    if (metaOutcome !== undefined) {
      return { kind: "outcome", outcome: metaOutcome };
    }
    if (token === "help") {
      let helpTarget = activeCommand;
      const helpPath = [...commandPath];
      for (const subToken of argv.slice(tokenIndex + 1)) {
        const nested = findSubcommand(helpTarget, subToken);
        if (nested === undefined) {
          const error = createUnknownCommandError(helpTarget, subToken);
          return {
            kind: "outcome",
            outcome: buildErrorOutcome(error, helpTarget, helpPath, parseOptions.useColor),
          };
        }
        helpTarget = nested;
        helpPath.push(nested.name);
      }
      return {
        kind: "outcome",
        outcome: {
          kind: "help",
          text: formatHelp(helpTarget, { ...parseOptions, commandPath: helpPath }),
          commandPath: helpPath,
        },
      };
    }
    if (token.startsWith("--") && token.length > 2) {
      cachedByLongName ??= buildOptionLookup(activeCommand.options).byLongName;
      const matchedFlag = matchLongFlag(token, cachedByLongName);
      if (matchedFlag.lookup !== undefined && matchedFlag.lookup.descriptor.isGlobal) {
        leadingGlobalTokens.push(token);
        tokenIndex += 1;
        const takesValue =
          matchedFlag.lookup.descriptor.kind !== "flag" &&
          matchedFlag.lookup.descriptor.kind !== "count";
        if (!takesValue || matchedFlag.inlineValue !== undefined || tokenIndex >= argv.length) {
          continue;
        }
        const nextValue = argv[tokenIndex];
        if (nextValue !== undefined) {
          leadingGlobalTokens.push(nextValue);
        }
        tokenIndex += 1;
        continue;
      }
    }
    if (token.startsWith("-")) {
      break;
    }
    const matchedSubcommand = findSubcommand(activeCommand, token);
    if (matchedSubcommand === undefined) {
      break;
    }
    activeCommand = matchedSubcommand;
    cachedByLongName = undefined;
    commandChain.push(matchedSubcommand);
    commandPath.push(matchedSubcommand.name);
    tokenIndex += 1;
  }

  return {
    kind: "resolved",
    activeCommand,
    commandChain,
    commandPath,
    leadingGlobalTokens,
    nextTokenIndex: tokenIndex,
  };
}

type TokenizeResult =
  | {
      readonly collectedPositionals: readonly string[];
      readonly kind: "ok";
      readonly providedKeys: ReadonlySet<string>;
      readonly rawOptionValues: ReadonlyMap<string, unknown>;
      readonly trailingRawArguments: readonly string[];
    }
  | { readonly kind: "outcome"; readonly outcome: CLIParseOutcome<never, never> };

function consumeLongFlagToken(
  token: string,
  argv: readonly string[],
  nextTokenIndex: number,
  byLongName: Readonly<ReadonlyMap<string, OptionLookupEntry>>,
  candidateFlags: readonly string[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- records matched flag key in place during tokenization
  providedKeys: Set<string>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- stores parsed flag value in place during tokenization
  rawOptionValues: Map<string, unknown>,
): number {
  const { inlineValue, isNegated, lookup, rawFlagName } = matchLongFlag(token, byLongName);

  if (lookup === undefined) {
    const suggestion = findClosestMatch(`--${rawFlagName}`, candidateFlags);
    throw new CLIParseError(
      CLI_ERROR_KIND.unknownOption,
      `Unexpected argument '--${rawFlagName}' found`,
      suggestion,
    );
  }

  const { key, descriptor } = lookup;
  const flagDisplay = `--${rawFlagName}`;
  providedKeys.add(key);

  if (descriptor.kind === "flag") {
    if (inlineValue === undefined) {
      rawOptionValues.set(key, !isNegated);
    } else {
      const parsedBool = parseStrictBoolean(inlineValue);
      rawOptionValues.set(key, isNegated ? !parsedBool : parsedBool);
    }
    return nextTokenIndex;
  }

  if (descriptor.kind === "count") {
    if (inlineValue !== undefined) {
      throw new CLIParseError(
        CLI_ERROR_KIND.invalidValue,
        `Counting flag '${flagDisplay}' does not accept an inline value`,
      );
    }
    const previousCount = rawOptionValues.get(key);
    const nextCount = (typeof previousCount === "number" ? previousCount : 0) + 1;
    if (descriptor.maximum !== undefined && nextCount > descriptor.maximum) {
      throw new CLIParseError(
        CLI_ERROR_KIND.invalidValue,
        `Option '${flagDisplay}' may be specified at most ${descriptor.maximum} time(s)`,
      );
    }
    rawOptionValues.set(key, nextCount);
    return nextTokenIndex;
  }

  let updatedTokenIndex = nextTokenIndex;
  let rawValue = inlineValue;
  if (rawValue === undefined) {
    const nextToken = argv[updatedTokenIndex];
    if (
      nextToken === undefined ||
      (nextToken.startsWith("--") && nextToken !== "--") ||
      isShortFlagToken(nextToken)
    ) {
      throw new CLIParseError(
        CLI_ERROR_KIND.missingOptionValue,
        `A value is required for '${flagDisplay} <${descriptor.valueName}>' but none was supplied`,
      );
    }
    rawValue = nextToken;
    updatedTokenIndex += 1;
  }

  const validated = validateParsedValue(rawValue, descriptor, `'${flagDisplay}'`);
  if (descriptor.isMultiple) {
    const previousValues = rawOptionValues.get(key);
    const existing: unknown[] = Array.isArray(previousValues) ? previousValues : [];
    existing.push(validated);
    rawOptionValues.set(key, existing);
  } else {
    rawOptionValues.set(key, validated);
  }
  return updatedTokenIndex;
}

function tokenizeArguments(
  activeCommand: AnyCommand,
  argv: readonly string[],
  startIndex: number,
  commandPath: readonly string[],
  parseOptions: CLIParseOptions,
  byLongName: Readonly<ReadonlyMap<string, OptionLookupEntry>>,
  candidateFlags: readonly string[],
): TokenizeResult {
  const providedKeys = new Set<string>();
  const rawOptionValues = new Map<string, unknown>();
  const collectedPositionals: string[] = [];
  const trailingRawArguments: string[] = [];
  let isAfterDoubleDash = false;
  let tokenIndex = startIndex;

  while (tokenIndex < argv.length) {
    const token = argv[tokenIndex];
    tokenIndex += 1;
    if (token === undefined) {
      continue;
    }

    if (isAfterDoubleDash) {
      if (!activeCommand.allowPassthroughArguments) {
        collectedPositionals.push(token);
      }
      trailingRawArguments.push(token);
      continue;
    }

    if (token === "--") {
      isAfterDoubleDash = true;
      continue;
    }

    const metaOutcome = tryResolveMetaFlag(token, activeCommand, commandPath, parseOptions);
    if (metaOutcome !== undefined) {
      return { kind: "outcome", outcome: metaOutcome };
    }

    if (token.startsWith("--")) {
      tokenIndex = consumeLongFlagToken(
        token,
        argv,
        tokenIndex,
        byLongName,
        candidateFlags,
        providedKeys,
        rawOptionValues,
      );
      continue;
    }

    if (isShortFlagToken(token)) {
      const shortHint =
        token === "-h"
          ? "--help"
          : token === "-V" && activeCommand.version !== undefined
            ? "--version"
            : findClosestMatch(`--${token.slice(1)}`, candidateFlags);
      throw new CLIParseError(
        CLI_ERROR_KIND.shortOptionUnsupported,
        `Short flag '${token}' is not supported; use full '--<option>' names`,
        shortHint,
      );
    }

    collectedPositionals.push(token);
  }

  return {
    kind: "ok",
    providedKeys,
    rawOptionValues,
    collectedPositionals,
    trailingRawArguments,
  };
}

/** Parses and validates `argv` against `command`, returning both the matched command chain and parse outcome. */
export async function parseCommandWithChain<
  TArguments extends ArgumentMap,
  TOptions extends OptionMap,
  TSubcommands extends SubcommandMap,
>(
  command: Command<TArguments, TOptions, TSubcommands>,
  argv: readonly string[],
  parseOptions: CLIParseOptions = {},
): Promise<{
  readonly commandChain: readonly AnyCommand[];
  readonly outcome: CLIParseOutcome<TArguments, TOptions>;
}> {
  const resolution = resolveSubcommandPath(command, argv, parseOptions);
  if (resolution.kind === "outcome") {
    return { commandChain: [], outcome: resolution.outcome };
  }
  const { activeCommand, commandChain, commandPath, leadingGlobalTokens, nextTokenIndex } =
    resolution;

  const { byLongName, allLongFlags } = buildOptionLookup(activeCommand.options);
  const candidateFlags =
    activeCommand.version === undefined ? allLongFlags : [...allLongFlags, "--version"];
  const effectiveArgv =
    leadingGlobalTokens.length > 0 ? [...leadingGlobalTokens, ...argv.slice(nextTokenIndex)] : argv;
  const effectiveStartIndex = leadingGlobalTokens.length > 0 ? 0 : nextTokenIndex;

  try {
    const tokenized = tokenizeArguments(
      activeCommand,
      effectiveArgv,
      effectiveStartIndex,
      commandPath,
      parseOptions,
      byLongName,
      candidateFlags,
    );
    if (tokenized.kind === "outcome") {
      return { commandChain, outcome: tokenized.outcome };
    }

    if (
      Object.keys(activeCommand.subcommands).length > 0 &&
      activeCommand.run === undefined &&
      Object.keys(activeCommand.arguments).length === 0
    ) {
      const unexpected = tokenized.collectedPositionals[0];
      if (unexpected !== undefined) {
        throw createUnknownCommandError(activeCommand, unexpected);
      }
      throw new CLIParseError(
        CLI_ERROR_KIND.subcommandRequired,
        `Command '${commandPath.join(" ")}' requires a subcommand but one was not provided`,
      );
    }

    const resolvedArguments = resolveAndValidatePositionals(
      activeCommand,
      tokenized.collectedPositionals,
    );

    const mergedLoadedOptions = await loadMergedOptions(
      parseOptions.optionLoaders,
      commandPath,
      resolvedArguments,
      tokenized.providedKeys,
      tokenized.rawOptionValues,
    );

    const resolvedOptions = resolveAndValidateOptions(
      activeCommand,
      tokenized.providedKeys,
      tokenized.rawOptionValues,
      mergedLoadedOptions,
    );

    return {
      commandChain,
      outcome: {
        kind: "match",
        command: activeCommand,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- resolvedArguments was validated against TArguments descriptors
        arguments: resolvedArguments as InferArguments<TArguments>,
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- resolvedOptions was validated against TOptions descriptors
        options: resolvedOptions as InferOptions<TOptions>,
        commandPath,
        rawArguments: tokenized.trailingRawArguments,
      },
    };
  } catch (caughtError: unknown) {
    if (caughtError instanceof CLIParseError) {
      return {
        commandChain,
        outcome: buildErrorOutcome(caughtError, activeCommand, commandPath, parseOptions.useColor),
      };
    }
    throw caughtError;
  }
}

/**
 * Parses and validates `argv` against `command` (awaiting any configured
 * `optionLoaders`) without calling `exit()`.
 *
 * @param command Root `Command` created via `createCommand()`.
 * @param argv Raw argument list (without the executable name).
 * @param parseOptions Optional color and `optionLoaders` configuration.
 * @returns Promise resolving to a strongly-typed `CLIParseOutcome` discriminated union (`"match" | "help" | "version" | "error"`).
 *
 * @example
 * ```ts
 * import { createCommand, integerOption, parseCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "serve",
 *   options: { port: integerOption({ default: 8080 }) },
 * });
 * const outcome = await parseCommand(app, ["--port", "3000"]);
 * if (outcome.kind === "match") {
 *   console.log(outcome.options.port);
 * }
 * ```
 */
export async function parseCommand<
  TArguments extends ArgumentMap,
  TOptions extends OptionMap,
  TSubcommands extends SubcommandMap,
>(
  command: Command<TArguments, TOptions, TSubcommands>,
  argv: readonly string[],
  parseOptions: CLIParseOptions = {},
): Promise<CLIParseOutcome<TArguments, TOptions>> {
  const { outcome } = await parseCommandWithChain(command, argv, parseOptions);
  return outcome;
}

async function loadMergedOptions(
  optionLoaders: CLIParseOptions["optionLoaders"],
  commandPath: readonly string[],
  resolvedArguments: Readonly<Record<string, unknown>>,
  providedKeys: Readonly<ReadonlySet<string>>,
  rawOptionValues: Readonly<ReadonlyMap<string, unknown>>,
): Promise<Readonly<Record<string, unknown>>> {
  const mergedLoadedOptions: Record<string, unknown> = {};
  if (optionLoaders === undefined || optionLoaders.length === 0) {
    return mergedLoadedOptions;
  }
  const cliOptions: Record<string, unknown> = {};
  for (const key of providedKeys) {
    cliOptions[key] = rawOptionValues.get(key);
  }
  const loaderContext: OptionLoaderContext = {
    commandPath,
    arguments: resolvedArguments,
    cliOptions,
  };
  const partials = await Promise.all(
    optionLoaders.map((loader) => Promise.resolve(loader(loaderContext))),
  );
  for (const partial of partials) {
    if (partial === undefined) {
      continue;
    }
    for (const [key, value] of Object.entries(partial)) {
      if (value !== undefined) {
        mergedLoadedOptions[key] = value;
      }
    }
  }
  return mergedLoadedOptions;
}
