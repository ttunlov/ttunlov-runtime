/**
 * Argument tokenization, loader merging, option validation, and command execution.
 *
 * @module
 * @internal
 */
import type {
  AnyCommand,
  ArgumentMap,
  CLIParseOptions,
  CLIParseOutcome,
  Command,
  CommandContext,
  InferArguments,
  InferOptions,
  OptionDescriptor,
  OptionMap,
  RunCommandOptions,
  SubcommandMap,
} from "ttunlov:cli/_command/types";
import type { OptionLoaderContext } from "ttunlov:cli/types";
import type { Logger } from "ttunlov:io/logger";
import {
  formatArgumentPlaceholder,
  formatErrorOutput,
  formatHelp,
} from "ttunlov:cli/_command/help";
import { CLI_ERROR_KIND, CLIParseError } from "ttunlov:cli/_command/types";
import {
  parseStrictBoolean,
  STRICT_NUMBER_PATTERN,
  validateParsedValue,
} from "ttunlov:cli/_command/validation";
import { createConsoleSink, createLogger } from "ttunlov:io/logger";
import { exit } from "ttunlov:runtime/lifecycle";
import { getArguments } from "ttunlov:runtime/process";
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
  readonly descriptor: OptionDescriptor<unknown>;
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
  error: CLIParseError,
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
      const equalsIndex = token.indexOf("=");
      const rawFlagName = equalsIndex >= 0 ? token.slice(2, equalsIndex) : token.slice(2);
      const { byLongName } = buildOptionLookup(activeCommand.options);
      const directMatch = byLongName.get(rawFlagName);
      const negatedMatch =
        directMatch === undefined && rawFlagName.startsWith("no-")
          ? byLongName.get(rawFlagName.slice(3))
          : undefined;
      const globalMatch =
        directMatch === undefined
          ? negatedMatch !== undefined && negatedMatch.descriptor.isNegatable
            ? negatedMatch
            : undefined
          : directMatch;
      if (globalMatch !== undefined && globalMatch.descriptor.isGlobal) {
        leadingGlobalTokens.push(token);
        tokenIndex += 1;
        const takesValue =
          globalMatch.descriptor.kind !== "flag" && globalMatch.descriptor.kind !== "count";
        if (!takesValue || equalsIndex >= 0 || tokenIndex >= argv.length) {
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
  byLongName: ReadonlyMap<string, OptionLookupEntry>,
  candidateFlags: readonly string[],
  providedKeys: Set<string>,
  rawOptionValues: Map<string, unknown>,
): number {
  const equalsIndex = token.indexOf("=");
  const rawFlagName = equalsIndex === -1 ? token.slice(2) : token.slice(2, equalsIndex);
  const inlineValue = equalsIndex === -1 ? undefined : token.slice(equalsIndex + 1);

  let isNegated = false;
  let lookup = byLongName.get(rawFlagName);
  if (lookup === undefined && rawFlagName.startsWith("no-")) {
    const positiveLookup = byLongName.get(rawFlagName.slice(3));
    if (positiveLookup !== undefined && positiveLookup.descriptor.isNegatable) {
      lookup = positiveLookup;
      isNegated = true;
    }
  }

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
    const nextCount = ((rawOptionValues.get(key) as number | undefined) ?? 0) + 1;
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
    const existing = (rawOptionValues.get(key) as unknown[] | undefined) ?? [];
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
  byLongName: ReadonlyMap<string, OptionLookupEntry>,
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

function coerceLoadedSingleValue(
  rawValue: unknown,
  descriptor: OptionDescriptor<unknown>,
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
  descriptor: OptionDescriptor<unknown>,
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
  descriptor: OptionDescriptor<unknown>,
  flagDisplay: string,
): unknown {
  const label = `'${flagDisplay}'`;
  if (descriptor.isMultiple && descriptor.kind !== "count") {
    const items = Array.isArray(rawValue) ? rawValue : [rawValue];
    const validatedItems = items.map((item) => coerceLoadedSingleValue(item, descriptor, label));
    validateItemCount(validatedItems.length, descriptor, flagDisplay);
    return validatedItems;
  }
  return coerceLoadedSingleValue(rawValue, descriptor, label);
}

function resolveAndValidateOptions(
  activeCommand: AnyCommand,
  providedKeys: ReadonlySet<string>,
  rawOptionValues: ReadonlyMap<string, unknown>,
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
      if (descriptor.isMultiple && descriptor.kind !== "count" && Array.isArray(value)) {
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
    } else if (descriptor.isMultiple && descriptor.kind !== "count") {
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

function resolveAndValidatePositionals(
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
  const resolution = resolveSubcommandPath(command as unknown as AnyCommand, argv, parseOptions);
  if (resolution.kind === "outcome") {
    return resolution.outcome;
  }
  const { activeCommand, commandPath, leadingGlobalTokens, nextTokenIndex } = resolution;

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
      return tokenized.outcome;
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

    const mergedLoadedOptions: Record<string, unknown> = {};
    if (parseOptions.optionLoaders !== undefined && parseOptions.optionLoaders.length > 0) {
      const cliOptions: Record<string, unknown> = {};
      for (const key of tokenized.providedKeys) {
        cliOptions[key] = tokenized.rawOptionValues.get(key);
      }
      const loaderContext: OptionLoaderContext = {
        commandPath,
        arguments: resolvedArguments,
        cliOptions,
      };
      for (const loader of parseOptions.optionLoaders) {
        const partial = await loader(loaderContext);
        if (partial === undefined) {
          continue;
        }
        mergeLoadedOptions(mergedLoadedOptions, partial);
      }
    }

    const resolvedOptions = resolveAndValidateOptions(
      activeCommand,
      tokenized.providedKeys,
      tokenized.rawOptionValues,
      mergedLoadedOptions,
    );

    return {
      kind: "match",
      command: activeCommand,
      arguments: resolvedArguments as InferArguments<TArguments>,
      options: resolvedOptions as InferOptions<TOptions>,
      commandPath,
      rawArguments: tokenized.trailingRawArguments,
    };
  } catch (caughtError: unknown) {
    if (caughtError instanceof CLIParseError) {
      return buildErrorOutcome(caughtError, activeCommand, commandPath, parseOptions.useColor);
    }
    throw caughtError;
  }
}

function mergeLoadedOptions(
  target: Record<string, unknown>,
  partial: Record<string, unknown>,
): void {
  for (const [key, value] of Object.entries(partial)) {
    if (value !== undefined) {
      target[key] = value;
    }
  }
}

function scopeLoggerToPath(baseLogger: Logger, commandPath: readonly string[]): Logger {
  let scoped = baseLogger;
  for (let index = 0; index < commandPath.length; index += 1) {
    const segment = commandPath[index];
    if (segment !== undefined) {
      scoped = scoped.scope(segment);
    }
  }
  return scoped;
}

function stripLeadingErrorPrefix(formatted: string): string {
  const errorIndex = formatted.indexOf("error:");
  if (errorIndex < 0) {
    return formatted;
  }
  const afterLabel = formatted.slice(errorIndex + "error:".length);
  // Skip any trailing ANSI reset codes and the single separating space.
  let cursor = 0;
  // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
  while (cursor < afterLabel.length && afterLabel.charCodeAt(cursor) === 0x1b) {
    const endSequence = afterLabel.indexOf("m", cursor);
    if (endSequence < 0) {
      break;
    }
    cursor = endSequence + 1;
  }
  // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
  if (afterLabel.charCodeAt(cursor) === 0x20) {
    cursor += 1;
  }
  return afterLabel.slice(cursor);
}

/**
 * Parses CLI arguments, prints `--help` / `--version` / formatted Clap-style errors, invokes the
 * matched command's `run()` handler, and exits with code `2` on usage errors.
 *
 * @param command Root `Command` created via `createCommand()`.
 * @param options Optional overrides for `argv`, output writers, colors, environment, and exit handler.
 *
 * @example
 * ```ts
 * import { createCommand, runCommand } from "ttunlov:cli/command";
 *
 * const app = createCommand({
 *   name: "greet",
 *   run() {
 *     console.log("Hello!");
 *   },
 * });
 * await runCommand(app);
 * ```
 */
export async function runCommand<
  TArguments extends ArgumentMap,
  TOptions extends OptionMap,
  TSubcommands extends SubcommandMap,
>(
  command: Command<TArguments, TOptions, TSubcommands>,
  options: RunCommandOptions = {},
): Promise<void> {
  const argv = options.argv ?? getArguments();
  const writeOutput =
    options.writeOutput ??
    ((text: string): void => {
      console.log(text);
    });
  const onExit =
    options.onExit ??
    ((code: number): void => {
      exit(code);
    });
  const ownsLogger = options.logger === undefined;
  const logger =
    options.logger ??
    createLogger({
      sinks: [
        createConsoleSink({
          ...(options.useColor === undefined ? {} : { color: options.useColor }),
          timestamps: false,
        }),
      ],
    });

  try {
    const outcome = await parseCommand(command, argv, options);
    if (outcome.kind === "help" || outcome.kind === "version") {
      writeOutput(outcome.text);
      return;
    }
    if (outcome.kind === "error") {
      const errorLogger = scopeLoggerToPath(logger, outcome.commandPath);
      errorLogger.error(stripLeadingErrorPrefix(outcome.formatted));
      await errorLogger.flush();
      onExit(outcome.exitCode);
      return;
    }

    const commandChain: AnyCommand[] = [command as unknown as AnyCommand];
    let cursor = command as unknown as AnyCommand;
    for (let index = 1; index < outcome.commandPath.length; index += 1) {
      const segment = outcome.commandPath[index];
      if (segment === undefined) {
        break;
      }
      const nextCommand = findSubcommand(cursor, segment);
      if (nextCommand === undefined) {
        break;
      }
      commandChain.push(nextCommand);
      cursor = nextCommand;
    }

    const scopedLogger = scopeLoggerToPath(logger, outcome.commandPath);
    const runContext: CommandContext<TArguments, TOptions> = {
      arguments: outcome.arguments,
      commandPath: outcome.commandPath,
      logger: scopedLogger,
      options: outcome.options,
      rawArguments: outcome.rawArguments,
    };

    await runBeforeHandlersSequentially(commandChain, runContext, 0);

    if (outcome.command.run !== undefined) {
      const runHandler = outcome.command.run as (
        context: CommandContext<TArguments, TOptions>,
      ) => void | Promise<void>;
      await runHandler(runContext);
      await logger.flush();
    }
  } finally {
    if (ownsLogger) {
      await logger[Symbol.asyncDispose]();
    }
  }
}

async function runBeforeHandlersSequentially<
  TArguments extends ArgumentMap,
  TOptions extends OptionMap,
>(
  commandChain: readonly AnyCommand[],
  runContext: CommandContext<TArguments, TOptions>,
  index: number,
): Promise<void> {
  const ancestor = commandChain[index];
  if (ancestor === undefined) {
    return;
  }
  if (ancestor.beforeRun !== undefined) {
    const beforeHandler = ancestor.beforeRun as (
      context: CommandContext<TArguments, TOptions>,
    ) => void | Promise<void>;
    await beforeHandler(runContext);
  }
  await runBeforeHandlersSequentially(commandChain, runContext, index + 1);
}
