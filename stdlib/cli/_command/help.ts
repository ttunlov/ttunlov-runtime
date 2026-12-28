/**
 * Clap-style help text and parse error output formatting helpers.
 *
 * @module
 * @internal
 */
import type {
  AnyCommand,
  ArgumentDescriptor,
  CLIErrorKind,
  CLIParseError,
  CLIParseOptions,
  OptionDescriptor,
} from "ttunlov:cli/_command/types";
import { CLI_ERROR_KIND } from "ttunlov:cli/_command/types";
import { createStyler } from "ttunlov:text/ansi";
import { toKebabCase } from "ttunlov:text/case";
import { formatAlignedRows } from "ttunlov:text/format";

export function formatArgumentPlaceholder(
  key: string,
  descriptor: ArgumentDescriptor<unknown>,
): string {
  const label = (descriptor.valueName ?? toKebabCase(key)).toUpperCase();
  const suffix = descriptor.isVariadic ? "..." : "";
  return descriptor.isOptional ? `[${label}${suffix}]` : `<${label}${suffix}>`;
}

function buildUsageLine(command: AnyCommand, commandPath: readonly string[]): string {
  const parts: string[] = [commandPath.join(" ")];
  parts.push("[OPTIONS]");
  for (const [key, descriptor] of Object.entries(command.arguments)) {
    parts.push(formatArgumentPlaceholder(key, descriptor));
  }
  if (Object.keys(command.subcommands).length > 0) {
    parts.push(command.run === undefined ? "<COMMAND>" : "[COMMAND]");
  }
  if (command.allowPassthroughArguments) {
    parts.push("[-- <ARGS>...]");
  }
  return parts.join(" ");
}

function appendCommonBadges(
  badges: string[],
  descriptor: {
    readonly choices: readonly string[] | undefined;
    readonly defaultValue: unknown;
    readonly hasDefault: boolean;
  },
  includeDefault = true,
): void {
  if (includeDefault && descriptor.hasDefault) {
    badges.push(`[default: ${String(descriptor.defaultValue)}]`);
  }
  if (descriptor.choices !== undefined) {
    badges.push(`[possible values: ${descriptor.choices.join(", ")}]`);
  }
}

function formatOptionBadges(descriptor: OptionDescriptor<unknown>): string {
  const badges: string[] = [];
  if (descriptor.isRequired && !descriptor.hasDefault) {
    badges.push("[required]");
  }
  if (descriptor.isMultiple && descriptor.kind !== "count") {
    badges.push("[repeatable]");
  }
  appendCommonBadges(badges, descriptor, descriptor.kind !== "flag" && descriptor.kind !== "count");
  return badges.join(" ");
}

/**
 * Renders Clap-style formatted help text for `command`.
 *
 * @param command Target command descriptor.
 * @param options Optional color override and command path prefix.
 *
 * @example
 * ```ts
 * import { createCommand, formatHelp } from "ttunlov:cli/command";
 *
 * const app = createCommand({ name: "my-tool", description: "Run tasks" });
 * console.log(formatHelp(app, { useColor: false }));
 * ```
 */
export function formatHelp(
  command: AnyCommand,
  options: CLIParseOptions & { readonly commandPath?: readonly string[] } = {},
): string {
  const styler = createStyler(
    options.useColor === undefined ? undefined : { enabled: options.useColor },
  );
  const heading = (title: string): string => styler.bold(styler.underline(title));
  const commandPath = options.commandPath ?? [command.name];
  const lines: string[] = [];

  if (command.description.length > 0) {
    lines.push(command.description);
    lines.push("");
  }
  if (command.longDescription !== undefined && command.longDescription.length > 0) {
    lines.push(command.longDescription);
    lines.push("");
  }

  lines.push(`${heading("Usage:")} ${styler.bold(buildUsageLine(command, commandPath))}`);

  const argumentEntries = Object.entries(command.arguments);
  if (argumentEntries.length > 0) {
    lines.push("");
    lines.push(heading("Arguments:"));
    const rows = argumentEntries.map(([key, descriptor]): readonly [string, string] => {
      const placeholder = formatArgumentPlaceholder(key, descriptor);
      const badges: string[] = [];
      appendCommonBadges(badges, descriptor);
      const badgeText = badges.length > 0 ? ` ${styler.dim(badges.join(" "))}` : "";
      return [styler.cyan(placeholder), `${descriptor.description}${badgeText}`.trim()];
    });
    lines.push(formatAlignedRows(rows, { indent: 2, gap: 2 }));
  }

  const subcommandValues = Object.values(command.subcommands);
  if (subcommandValues.length > 0) {
    lines.push("");
    lines.push(heading("Commands:"));
    const rows: (readonly [string, string])[] = subcommandValues.map((subcommand) => {
      const aliasText =
        subcommand.aliases.length > 0
          ? ` ${styler.dim(`[aliases: ${subcommand.aliases.join(", ")}]`)}`
          : "";
      return [
        styler.bold(styler.cyan(subcommand.name)),
        `${subcommand.description}${aliasText}`.trim(),
      ];
    });
    rows.push([
      styler.bold(styler.cyan("help")),
      "Print this message or the help of the given subcommand(s)",
    ]);
    lines.push(formatAlignedRows(rows, { indent: 2, gap: 2 }));
  }

  lines.push("");
  lines.push(heading("Options:"));
  const optionRows: (readonly [string, string])[] = [];
  for (const [key, descriptor] of Object.entries(command.options)) {
    if (descriptor.isHidden) {
      continue;
    }
    const longName = toKebabCase(key);
    const baseFlag = descriptor.isNegatable ? `--[no-]${longName}` : `--${longName}`;
    const valueSuffix =
      descriptor.kind === "flag" || descriptor.kind === "count" ? "" : ` <${descriptor.valueName}>`;
    const styledLabel =
      valueSuffix.length > 0
        ? `${styler.bold(styler.cyan(baseFlag))}${styler.cyan(valueSuffix)}`
        : styler.bold(styler.cyan(baseFlag));
    const badgeString = formatOptionBadges(descriptor);
    const badgeText = badgeString.length > 0 ? ` ${styler.dim(badgeString)}` : "";
    optionRows.push([styledLabel, `${descriptor.description}${badgeText}`.trim()]);
  }
  optionRows.push([styler.bold(styler.cyan("--help")), "Print help"]);
  if (command.version !== undefined) {
    optionRows.push([styler.bold(styler.cyan("--version")), "Print version"]);
  }
  lines.push(formatAlignedRows(optionRows, { indent: 2, gap: 2 }));

  if (command.examples.length > 0) {
    lines.push("");
    lines.push(heading("Examples:"));
    for (const example of command.examples) {
      if (example.description !== undefined && example.description.length > 0) {
        lines.push(`  ${styler.dim(`# ${example.description}`)}`);
      }
      lines.push(`  ${example.command}`);
    }
  }

  if (command.afterHelp !== undefined && command.afterHelp.length > 0) {
    lines.push("");
    lines.push(command.afterHelp);
  }

  return lines.join("\n");
}

function getSuggestionNoun(kind: CLIErrorKind): string {
  switch (kind) {
    case CLI_ERROR_KIND.unknownOption:
    case CLI_ERROR_KIND.shortOptionUnsupported:
      return "argument";
    case CLI_ERROR_KIND.unknownCommand:
      return "subcommand";
    default:
      return "value";
  }
}

export function formatErrorOutput(
  error: CLIParseError,
  command: AnyCommand,
  commandPath: readonly string[],
  useColor: boolean | undefined,
): string {
  const styler = createStyler(useColor === undefined ? undefined : { enabled: useColor });
  const lines: string[] = [`${styler.bold(styler.red("error:"))} ${error.message}`];
  if (error.suggestion !== undefined) {
    const noun = getSuggestionNoun(error.kind);
    lines.push("");
    lines.push(
      `  ${styler.bold(styler.green("tip:"))} a similar ${noun} exists: '${styler.green(error.suggestion)}'`,
    );
  }
  lines.push("");
  lines.push(
    `${styler.bold(styler.underline("Usage:"))} ${styler.bold(buildUsageLine(command, commandPath))}`,
  );
  lines.push("");
  lines.push(
    `${styler.dim("For more information, try")} '${styler.bold(styler.cyan("--help"))}'${styler.dim(".")}`,
  );
  return lines.join("\n");
}
