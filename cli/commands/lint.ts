import { createCommand, variadic } from "ttunlov:cli/command";
import { readText } from "ttunlov:io/filesystem";
import { exit } from "ttunlov:runtime/lifecycle";
import { createStyler } from "ttunlov:text/ansi";
import { isLintLanguage, lint } from "ttunlov:toolchain/linting";

import { discoverFilesByLanguage } from "../shared/files.ts";

export const lintCommand = createCommand({
  name: "lint",
  description: "Lint TypeScript and Svelte 5 files",
  arguments: {
    paths: variadic({
      valueName: "PATHS",
      description: "Files, directories, or globs (default: current directory)",
    }),
  },
  async run({ arguments: parsedArguments, logger }) {
    const styler = createStyler();
    const files = await discoverFilesByLanguage(parsedArguments.paths, isLintLanguage);
    let diagnosticCount = 0;

    const fileResults = await Promise.all(
      files.map(async ({ filePath, language }) => {
        const source = await readText(filePath);
        const diagnostics = await lint(source, language, { filePath });
        return { filePath, diagnostics };
      }),
    );

    for (const { filePath, diagnostics } of fileResults) {
      for (const diagnostic of diagnostics) {
        diagnosticCount += 1;
        logger.error(
          `${styler.dim(`${filePath}:${String(diagnostic.line)}:${String(diagnostic.column)}`)} ${styler.yellow(`[${diagnostic.ruleCode}]`)} ${diagnostic.message}`,
        );
        if (diagnostic.help !== undefined) {
          logger.info(`  ${styler.cyan("help:")} ${styler.dim(diagnostic.help)}`);
        }
      }
    }

    if (diagnosticCount > 0) {
      logger.error(`found ${styler.bold(String(diagnosticCount))} diagnostic(s)`);
      exit(1);
    }
  },
});
