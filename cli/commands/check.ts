import { createCommand, variadic } from "ttunlov:cli/command";
import { join } from "ttunlov:platform/path";
import { exit } from "ttunlov:runtime/lifecycle";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { createTypeChecker, isTypeCheckLanguage } from "ttunlov:toolchain/typechecking";

import { discoverFilesByLanguage, EXCLUDE_OPTIONS } from "../shared/files.ts";
import { reportTypeDiagnostics } from "../shared/native-build.ts";

export const checkCommand = createCommand({
  name: "check",
  description: "Type-check TypeScript and Svelte 5 files",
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
    const projectRoot = getWorkingDirectory();
    const discoveredFiles = await discoverFilesByLanguage(
      parsedArguments.paths,
      isTypeCheckLanguage,
      projectRoot,
      options.exclude,
    );
    if (discoveredFiles.length === 0) {
      if (parsedArguments.paths.length > 0) {
        logger.warn("no matching TypeScript or Svelte files found");
        exit(1);
      }
      return;
    }

    const buildInfoPath = join(projectRoot, ".ttunlov", "cache", "tsbuildinfo.json");
    const checker = createTypeChecker({ projectRoot, buildInfoPath });
    const diagnostics = await checker.check(discoveredFiles.map((entry) => entry.filePath));
    if (diagnostics.length === 0) {
      return;
    }

    reportTypeDiagnostics(diagnostics, logger);
  },
});
