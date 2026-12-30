import { createCommand, flag, variadic } from "ttunlov:cli/command";
import { exit } from "ttunlov:runtime/lifecycle";
import { createStyler } from "ttunlov:text/ansi";
import { checkFiles, formatFiles, isFormatLanguage } from "ttunlov:toolchain/formatting";

import { discoverFilesByLanguage, EXCLUDE_OPTIONS } from "../shared/files.ts";

export const formatCommand = createCommand({
  name: "format",
  description: "Check or format project files",
  arguments: {
    paths: variadic({
      valueName: "PATHS",
      description: "Files, directories, or globs (default: current directory)",
    }),
  },
  options: {
    write: flag({
      description: "Write formatted files in place",
    }),
    ...EXCLUDE_OPTIONS,
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const styler = createStyler();
    const files = await discoverFilesByLanguage(
      parsedArguments.paths,
      isFormatLanguage,
      ".",
      options.exclude,
    );
    let unformattedCount = 0;

    const results = options.write ? await formatFiles(files) : await checkFiles(files);

    for (const { changed, filePath } of results) {
      if (!changed) {
        continue;
      }
      if (options.write) {
        logger.info(`${styler.green("✓")} ${styler.dim("formatted")} ${filePath}`);
      } else {
        logger.warn(`${styler.yellow("✗")} ${styler.yellow("unformatted:")} ${filePath}`);
        unformattedCount += 1;
      }
    }

    if (!options.write && unformattedCount > 0) {
      logger.error(`${styler.bold(String(unformattedCount))} file(s) need formatting`);
      exit(1);
    }
  },
});
