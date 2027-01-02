/**
 * Command execution, logger scoping, error formatting, and lifecycle hooks.
 *
 * @module ttunlov:cli/_command/runner
 * @internal
 */
import type {
  AnyCommand,
  ArgumentMap,
  Command,
  CommandContext,
  OptionMap,
  RunCommandOptions,
  SubcommandMap,
} from "ttunlov:cli/_command/types";
import type { Logger } from "ttunlov:io/logger";
import { parseCommandWithChain } from "ttunlov:cli/_command/parser";
import { createConsoleSink, createLogger } from "ttunlov:io/logger";
import { exit } from "ttunlov:runtime/lifecycle";
import { getArguments } from "ttunlov:runtime/process";

function scopeLoggerToPath(
  baseLogger: Readonly<Logger>,
  commandPath: readonly string[],
): Readonly<Logger> {
  let scoped = baseLogger;
  for (let index = 0; index < commandPath.length; index += 1) {
    const segment = commandPath[index];
    if (segment !== undefined) {
      scoped = scoped.scope(segment);
    }
  }
  return scoped;
}

// oxlint-disable-next-line no-control-regex -- strips ANSI SGR escape sequences after the error label
const LEADING_SGR_AND_SPACE_PATTERN = /^(?:\u001B\[[0-9;]*m)* ?/u;

function stripLeadingErrorPrefix(formatted: string): string {
  const errorIndex = formatted.indexOf("error:");
  if (errorIndex < 0) {
    return formatted;
  }
  return formatted.slice(errorIndex + "error:".length).replace(LEADING_SGR_AND_SPACE_PATTERN, "");
}

/**
 * Parses CLI arguments, prints `--help` / `--version` / formatted usage errors, invokes the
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
    const { commandChain, outcome } = await parseCommandWithChain(command, argv, options);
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
      await invokeCommandHandler(outcome.command.run, runContext);
      await logger.flush();
    }
  } finally {
    if (ownsLogger) {
      await logger[Symbol.asyncDispose]();
    }
  }
}

function invokeCommandHandler<TArguments extends ArgumentMap, TOptions extends OptionMap>(
  handler: NonNullable<AnyCommand["run"]>,
  runContext: CommandContext<TArguments, TOptions>,
): void | Promise<void> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- active command handler was selected from the matching command definition
  const typedHandler = handler as (
    context: CommandContext<TArguments, TOptions>,
  ) => void | Promise<void>;
  return typedHandler(runContext);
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
    await invokeCommandHandler(ancestor.beforeRun, runContext);
  }
  await runBeforeHandlersSequentially(commandChain, runContext, index + 1);
}
