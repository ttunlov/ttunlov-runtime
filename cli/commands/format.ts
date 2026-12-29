import { createCommand, flag, variadic } from "ttunlov:cli/command";
import { readText, writeText } from "ttunlov:io/filesystem";
import { exit } from "ttunlov:runtime/lifecycle";
import { createStyler } from "ttunlov:text/ansi";
import { check, format, isFormatLanguage } from "ttunlov:toolchain/formatting";

import { discoverFilesByLanguage } from "../shared/files.ts";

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
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const styler = createStyler();
    const files = await discoverFilesByLanguage(parsedArguments.paths, isFormatLanguage);
    let unformattedCount = 0;

    const outcomes = await Promise.all(
      files.map(async ({ filePath, language }) => {
        const source = await readText(filePath);
        if (options.write) {
          const formatted = await format(source, language);
          if (formatted !== source) {
            await writeText(filePath, formatted);
            return { filePath, status: "formatted" as const };
          }
          return { filePath, status: "unchanged" as const };
        }
        const isFormatted = await check(source, language);
        return {
          filePath,
          status: isFormatted ? ("unchanged" as const) : ("unformatted" as const),
        };
      }),
    );

    for (const outcome of outcomes) {
      if (outcome.status === "formatted") {
        logger.info(`${styler.green("✓")} ${styler.dim("formatted")} ${outcome.filePath}`);
      } else if (outcome.status === "unformatted") {
        logger.warn(`${styler.yellow("✗")} ${styler.yellow("unformatted:")} ${outcome.filePath}`);
        unformattedCount += 1;
      }
    }

    if (!options.write && unformattedCount > 0) {
      logger.error(`${styler.bold(String(unformattedCount))} file(s) need formatting`);
      exit(1);
    }
  },
});
