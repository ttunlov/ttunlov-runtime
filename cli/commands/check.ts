import type { Logger } from "ttunlov:io/logger";
import type { Styler } from "ttunlov:text/ansi";
import { createCommand, variadic } from "ttunlov:cli/command";
import { exit } from "ttunlov:runtime/lifecycle";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { createStyler } from "ttunlov:text/ansi";
import { isLintLanguage, lintFiles } from "ttunlov:toolchain/linting";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { createTypeChecker, isTypeCheckLanguage } from "ttunlov:toolchain/typechecking";

import { discoverFilesByLanguage, EXCLUDE_OPTIONS } from "../shared/files.ts";
import { logTypeDiagnostics } from "../shared/native-build.ts";

interface FormattedLintDiagnostic {
  readonly column: number;
  readonly filePath: string;
  readonly help?: string;
  readonly line: number;
  readonly message: string;
  readonly ruleCode: string;
}

function logLintDiagnostic(
  diagnostic: FormattedLintDiagnostic,
  logger: Logger,
  styler: Styler,
): void {
  logger.error(
    `${styler.dim(`${diagnostic.filePath}:${String(diagnostic.line)}:${String(diagnostic.column)}`)} ${styler.yellow(`[${diagnostic.ruleCode}]`)} ${diagnostic.message}`,
  );
  if (diagnostic.help !== undefined) {
    logger.info(`  ${styler.cyan("help:")} ${styler.dim(diagnostic.help)}`);
  }
}

export const checkCommand = createCommand({
  name: "check",
  description: "Type-check and lint TypeScript and Svelte 5 files in a single semantic pass",
  arguments: {
    paths: variadic({
      valueName: "PATHS",
      description: "Files, directories, or globs (default: current directory)",
    }),
  },
  options: {
    ...EXCLUDE_OPTIONS,
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const styler = createStyler();
    const projectRoot = getWorkingDirectory();
    const discoveredFiles = await discoverFilesByLanguage(
      parsedArguments.paths,
      isLintLanguage,
      projectRoot,
      options.exclude,
    );
    if (discoveredFiles.length === 0) {
      if (parsedArguments.paths.length > 0) {
        logger.warn("no matching JavaScript, TypeScript, or Svelte files found");
        exit(1);
      }
      return;
    }

    const typeCheckPaths = discoveredFiles
      .filter((entry) => isTypeCheckLanguage(entry.language))
      .map((entry) => entry.filePath);

    const checker = createTypeChecker({ project: createProjectDirectories(projectRoot) });
    const [syntaxLintResults, typeAwareResult] = await Promise.all([
      lintFiles(discoveredFiles),
      checker.checkAndLint(typeCheckPaths),
    ]);

    let diagnosticCount = 0;

    for (const { filePath, diagnostics } of syntaxLintResults) {
      for (const diagnostic of diagnostics) {
        diagnosticCount += 1;
        logLintDiagnostic({ ...diagnostic, filePath }, logger, styler);
      }
    }

    for (const diagnostic of typeAwareResult.lintDiagnostics) {
      diagnosticCount += 1;
      logLintDiagnostic(diagnostic, logger, styler);
    }

    if (typeAwareResult.typeDiagnostics.length > 0) {
      diagnosticCount += typeAwareResult.typeDiagnostics.length;
      logTypeDiagnostics(typeAwareResult.typeDiagnostics, logger);
    }

    if (diagnosticCount > 0) {
      logger.error(`found ${styler.bold(String(diagnosticCount))} diagnostic(s)`);
      exit(1);
    }
  },
});
