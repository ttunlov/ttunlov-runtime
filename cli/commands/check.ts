import { createCommand, variadic } from "ttunlov:cli/command";
import { join } from "ttunlov:platform/path";
import { exit } from "ttunlov:runtime/lifecycle";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { detectLanguageFromExtension } from "ttunlov:toolchain/languages";
import { createTypeChecker, isTypeCheckLanguage } from "ttunlov:toolchain/typechecking";

import { discoverTargetFiles } from "../shared/files.ts";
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
  async run({ arguments: parsedArguments, logger }) {
    const projectRoot = getWorkingDirectory();
    const files = await discoverTargetFiles(
      parsedArguments.paths,
      (filePath) => {
        const language = detectLanguageFromExtension(filePath);
        return language !== undefined && isTypeCheckLanguage(language);
      },
      projectRoot,
    );
    if (files.length === 0) {
      if (parsedArguments.paths.length > 0) {
        logger.warn("no matching TypeScript or Svelte files found");
        exit(1);
      }
      return;
    }

    const buildInfoPath = join(projectRoot, ".ttunlov", "cache", "tsbuildinfo.json");
    const checker = createTypeChecker({ projectRoot, buildInfoPath });
    const diagnostics = await checker.check(files);
    if (diagnostics.length === 0) {
      return;
    }

    reportTypeDiagnostics(diagnostics, logger);
  },
});
