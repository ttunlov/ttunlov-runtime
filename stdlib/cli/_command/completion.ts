/**
 * Shell completion script generators for bash, zsh, fish, and PowerShell.
 *
 * @module ttunlov:cli/_command/completion
 * @internal
 */
import type { AnyCommand, ShellCompletionType } from "ttunlov:cli/_command/types";
import { SHELL_COMPLETION_TYPE } from "ttunlov:cli/_command/types";
import { toKebabCase } from "ttunlov:text/case";

function collectLongFlagsForCompletion(command: AnyCommand): readonly {
  readonly choices: readonly string[] | undefined;
  readonly description: string;
  readonly flag: string;
  readonly takesValue: boolean;
}[] {
  const result: {
    readonly choices: readonly string[] | undefined;
    readonly description: string;
    readonly flag: string;
    readonly takesValue: boolean;
  }[] = [];
  for (const [key, descriptor] of Object.entries(command.options)) {
    if (descriptor.isHidden) {
      continue;
    }
    const longName = toKebabCase(key);
    result.push({
      flag: `--${longName}`,
      description: descriptor.description,
      choices: descriptor.choices,
      takesValue: descriptor.kind !== "flag" && descriptor.kind !== "count",
    });
    if (descriptor.isNegatable) {
      result.push({
        flag: `--no-${longName}`,
        description: `Disable --${longName}`,
        choices: undefined,
        takesValue: false,
      });
    }
  }
  result.push({
    flag: "--help",
    description: "Print help",
    choices: undefined,
    takesValue: false,
  });
  if (command.version !== undefined) {
    result.push({
      flag: "--version",
      description: "Print version",
      choices: undefined,
      takesValue: false,
    });
  }
  return result;
}

function escapeSingleQuotedShell(value: string): string {
  return value.replaceAll("'", "'\\''");
}

function escapeZshDescription(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "'\\''")
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]")
    .replaceAll(":", "\\:");
}

interface CompletionFlag {
  readonly choices: readonly string[] | undefined;
  readonly description: string;
  readonly flag: string;
  readonly takesValue: boolean;
}

interface CompletionChildTransition {
  readonly childAliasKeys: readonly string[];
  readonly childPath: string;
}

interface CompletionNode {
  readonly aliasKeys: readonly string[];
  readonly childTransitions: readonly CompletionChildTransition[];
  readonly command: AnyCommand;
  readonly flags: readonly CompletionFlag[];
  readonly parentNames: readonly string[];
  readonly pathKey: string;
  readonly subcommands: readonly AnyCommand[];
  readonly valueFlags: readonly string[];
}

function collectCompletionNodes(rootCommand: AnyCommand): readonly CompletionNode[] {
  const nodes: CompletionNode[] = [];

  const visit = (
    current: AnyCommand,
    pathKey: string,
    aliasKeys: readonly string[],
    parentNames: readonly string[],
  ): void => {
    const flags = collectLongFlagsForCompletion(current);
    const subcommands = Object.values(current.subcommands);
    const valueFlags = flags.filter((item) => item.takesValue).map((item) => item.flag);
    const childTransitions = subcommands.map((subcommand) => ({
      childPath: `${pathKey}:${subcommand.name}`,
      childAliasKeys: subcommand.aliases.map((alias) => `${pathKey}:${alias}`),
    }));

    nodes.push({
      command: current,
      pathKey,
      aliasKeys,
      parentNames,
      flags,
      subcommands,
      valueFlags,
      childTransitions,
    });

    for (let index = 0; index < subcommands.length; index += 1) {
      const subcommand = subcommands[index];
      const transition = childTransitions[index];
      if (subcommand === undefined || transition === undefined) {
        continue;
      }
      visit(subcommand, transition.childPath, transition.childAliasKeys, [
        ...parentNames,
        subcommand.name,
      ]);
    }
  };

  visit(rootCommand, rootCommand.name, [], []);
  return nodes;
}

function generateBashCompletions(rootCommand: AnyCommand): string {
  const fnName = `_${rootCommand.name.replaceAll("-", "_")}_completions`;
  const nodes = collectCompletionNodes(rootCommand);
  const cases: string[] = [];
  const pathTransitions: string[] = [];

  for (const node of nodes) {
    const subNames = node.subcommands.flatMap((sub) => [sub.name, ...sub.aliases]);
    if (node.subcommands.length > 0) {
      subNames.push("help");
    }
    const allWords = [...node.flags.map((item) => item.flag), ...subNames].join(" ");
    const choiceBranches: string[] = [];
    for (const item of node.flags) {
      if (item.choices !== undefined) {
        choiceBranches.push(
          `        ${item.flag}) COMPREPLY=( $(compgen -W "${item.choices.join(" ")}" -- "$cur") ); return ;;`,
        );
      }
    }
    if (node.valueFlags.length > 0) {
      const valueFlagPatterns = node.valueFlags.map((flagName) => `"${node.pathKey}:${flagName}"`);
      pathTransitions.push(`      ${valueFlagPatterns.join("|")}) skip_next=1; continue ;;`);
    }
    const choiceBlock =
      choiceBranches.length > 0
        ? `      case "$prev" in\n${choiceBranches.join("\n")}\n      esac\n`
        : "";
    const casePattern = [node.pathKey, ...node.aliasKeys].map((key) => `"${key}"`).join("|");
    cases.push(
      `    ${casePattern})\n${choiceBlock}      COMPREPLY=( $(compgen -W "${allWords}" -- "$cur") )\n      return\n      ;;`,
    );
    for (const transition of node.childTransitions) {
      const transitionPattern = [transition.childPath, ...transition.childAliasKeys]
        .map((key) => `"${key}"`)
        .join("|");
      pathTransitions.push(
        `      ${transitionPattern}) cmd_path="${transition.childPath}"; continue ;;`,
      );
    }
  }

  const transitionBlock =
    pathTransitions.length > 0
      ? [`    case "$cmd_path:$word" in`, ...pathTransitions, `    esac`]
      : [];

  return [
    `${fnName}() {`,
    `  local cur prev cmd_path="${rootCommand.name}"`,
    `  cur="\${COMP_WORDS[COMP_CWORD]}"`,
    `  prev="\${COMP_WORDS[COMP_CWORD-1]}"`,
    `  local i skip_next=0`,
    `  for ((i=1; i<COMP_CWORD; i++)); do`,
    `    local word="\${COMP_WORDS[i]}"`,
    `    if ((skip_next)); then`,
    `      skip_next=0`,
    `      continue`,
    `    fi`,
    ...transitionBlock,
    `    [[ "$word" == -* ]] && continue`,
    `  done`,
    `  case "$cmd_path" in`,
    ...cases,
    `  esac`,
    `}`,
    `complete -F ${fnName} ${rootCommand.name}`,
  ].join("\n");
}

function generateZshCompletions(rootCommand: AnyCommand): string {
  const fnName = `_${rootCommand.name.replaceAll("-", "_")}`;
  const nodes = collectCompletionNodes(rootCommand);
  const functions: string[] = [];

  for (const node of nodes) {
    const funcId = `_${node.pathKey.replaceAll(/[:-]/gu, "_")}`;
    const argSpecs: string[] = [];
    for (const item of node.flags) {
      const desc = escapeZshDescription(item.description);
      if (item.choices !== undefined) {
        argSpecs.push(`    '${item.flag}[${desc}]:value:(${item.choices.join(" ")})'`);
      } else if (item.takesValue) {
        argSpecs.push(`    '${item.flag}[${desc}]:value:'`);
      } else {
        argSpecs.push(`    '${item.flag}[${desc}]'`);
      }
    }
    if (node.subcommands.length > 0) {
      const subDescriptions = node.subcommands
        .map((sub) => `'${sub.name}:${escapeZshDescription(sub.description)}'`)
        .join(" ");
      const helpSpec = "'help:Print help'";
      argSpecs.push(`    '1:command:(${subDescriptions} ${helpSpec})'`, `    '*::arg:->args'`);
    }

    const lines: string[] = [
      `${funcId}() {`,
      `  local state`,
      `  _arguments \\`,
      ...argSpecs.map((spec, idx) => (idx === argSpecs.length - 1 ? spec : `${spec} \\`)),
    ];
    if (node.subcommands.length > 0) {
      lines.push(`  case "$words[1]" in`);
      for (const subcommand of node.subcommands) {
        const childFunc = `${funcId}_${subcommand.name.replaceAll("-", "_")}`;
        const pattern = [subcommand.name, ...subcommand.aliases].join("|");
        lines.push(`    ${pattern}) ${childFunc} ;;`);
      }
      lines.push(`  esac`);
    }
    lines.push(`}`);
    functions.push(lines.join("\n"));
  }

  return [`#compdef ${rootCommand.name}`, "", ...functions, "", `${fnName} "$@"`].join("\n");
}

function generateFishCompletions(rootCommand: AnyCommand): string {
  const nodes = collectCompletionNodes(rootCommand);
  const lines: string[] = [];

  for (const node of nodes) {
    const condition =
      node.parentNames.length === 0
        ? "__fish_use_subcommand"
        : node.parentNames
            .map((parentName) => `__fish_seen_subcommand_from ${parentName}`)
            .join("; and ");

    for (const item of node.flags) {
      const longName = item.flag.slice(2);
      const desc = escapeSingleQuotedShell(item.description);
      const choiceArg =
        item.choices === undefined
          ? item.takesValue
            ? " -r"
            : ""
          : ` -r -a '${item.choices.join(" ")}'`;
      lines.push(
        `complete -c ${rootCommand.name} -n '${condition}' -l '${longName}'${choiceArg} -d '${desc}'`,
      );
    }

    for (const subcommand of node.subcommands) {
      const desc = escapeSingleQuotedShell(subcommand.description);
      lines.push(
        `complete -c ${rootCommand.name} -n '${condition}' -f -a '${subcommand.name}' -d '${desc}'`,
      );
      for (const alias of subcommand.aliases) {
        lines.push(
          `complete -c ${rootCommand.name} -n '${condition}' -f -a '${alias}' -d '${desc}'`,
        );
      }
    }

    if (node.subcommands.length > 0) {
      lines.push(`complete -c ${rootCommand.name} -n '${condition}' -f -a 'help' -d 'Print help'`);
    }
  }

  return lines.join("\n");
}

function generatePowerShellCompletions(rootCommand: AnyCommand): string {
  const nodes = collectCompletionNodes(rootCommand);
  const branches: string[] = [];
  const pathTransitions: string[] = [];

  for (const node of nodes) {
    const items: string[] = [];
    for (const item of node.flags) {
      const desc = item.description.replaceAll("'", "''");
      items.push(
        `        [System.Management.Automation.CompletionResult]::new('${item.flag}', '${item.flag}', 'ParameterName', '${desc}')`,
      );
    }
    if (node.valueFlags.length > 0) {
      const valueFlagPatterns = node.valueFlags.map((flagName) => `'${node.pathKey}:${flagName}'`);
      pathTransitions.push(
        `      { $_ -in @(${valueFlagPatterns.join(", ")}) } { $skipNext = $true }`,
      );
    }
    for (const subcommand of node.subcommands) {
      const desc = subcommand.description.replaceAll("'", "''");
      items.push(
        `        [System.Management.Automation.CompletionResult]::new('${subcommand.name}', '${subcommand.name}', 'ParameterValue', '${desc}')`,
      );
      for (const alias of subcommand.aliases) {
        items.push(
          `        [System.Management.Automation.CompletionResult]::new('${alias}', '${alias}', 'ParameterValue', '${desc}')`,
        );
      }
    }
    if (node.subcommands.length > 0) {
      items.push(
        `        [System.Management.Automation.CompletionResult]::new('help', 'help', 'ParameterValue', 'Print help')`,
      );
    }
    const branchPattern = [node.pathKey, ...node.aliasKeys].map((key) => `'${key}'`).join(", ");
    branches.push(`      { $_ -in @(${branchPattern}) } {\n${items.join("\n")}\n      }`);
    for (const transition of node.childTransitions) {
      const transitionPattern = [transition.childPath, ...transition.childAliasKeys]
        .map((key) => `'${key}'`)
        .join(", ");
      pathTransitions.push(
        `      { $_ -in @(${transitionPattern}) } { $path = '${transition.childPath}' }`,
      );
    }
  }

  const transitionBlock =
    pathTransitions.length > 0
      ? [`    switch ("$path:$($tokens[$i])") {`, ...pathTransitions, `    }`]
      : [];

  return [
    `Register-ArgumentCompleter -Native -CommandName '${rootCommand.name}' -ScriptBlock {`,
    `  param($wordToComplete, $commandAst, $cursorPosition)`,
    `  $tokens = $commandAst.CommandElements | ForEach-Object { $_.Extent.Text }`,
    `  $path = '${rootCommand.name}'`,
    `  $skipNext = $false`,
    `  for ($i = 1; $i -lt $tokens.Count; $i++) {`,
    `    if ($skipNext) { $skipNext = $false; continue }`,
    ...transitionBlock,
    `  }`,
    `  $candidates = switch ($path) {`,
    ...branches,
    `  }`,
    `  $candidates | Where-Object { $_.CompletionText -like "$wordToComplete*" }`,
    `}`,
  ].join("\n");
}

/**
 * Generates a self-contained shell completion script for `command` covering subcommands,
 * aliases, long options (`--<name>` and `--no-<flag>`), and choice values.
 *
 * @param command Root `Command` created via `createCommand()`.
 * @param shell Target shell (`SHELL_COMPLETION_TYPE.bash | zsh | fish | powershell`).
 * @returns Completion script text ready to print to `stdout`.
 *
 * @example
 * ```ts
 * import { createCommand, generateCompletions, SHELL_COMPLETION_TYPE } from "ttunlov:cli/command";
 *
 * const app = createCommand({ name: "my-tool" });
 * console.log(generateCompletions(app, SHELL_COMPLETION_TYPE.fish));
 * ```
 */
export function generateCompletions(command: AnyCommand, shell: ShellCompletionType): string {
  switch (shell) {
    case SHELL_COMPLETION_TYPE.bash:
      return generateBashCompletions(command);
    case SHELL_COMPLETION_TYPE.zsh:
      return generateZshCompletions(command);
    case SHELL_COMPLETION_TYPE.fish:
      return generateFishCompletions(command);
    case SHELL_COMPLETION_TYPE.powershell:
      return generatePowerShellCompletions(command);
    default: {
      const exhaustive: never = shell;
      throw new TypeError(`Unsupported shell completion type: ${String(exhaustive)}`);
    }
  }
}
