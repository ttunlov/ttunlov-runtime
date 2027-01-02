import { choiceOption, createCommand, stringOption, variadic } from "ttunlov:cli/command";
import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
import { dirname } from "ttunlov:platform/path";
import { exit } from "ttunlov:runtime/lifecycle";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { createStyler } from "ttunlov:text/ansi";
import { exportMPAWebApp } from "ttunlov:webapp/mpa";
import { exportSSGWebApp } from "ttunlov:webapp/ssg";

import { extractApiReferenceModules } from "../shared/api-reference/extraction.ts";
import {
  buildHTMLApiReferenceEntries,
  buildHTMLApiReferenceRoutes,
  buildMarkdownApiReferenceRoutes,
} from "../shared/api-reference/routes.ts";
import { runWithApiReferenceDataset } from "../shared/api-reference/rpc-target.ts";

export const apiReferenceCommand = createCommand({
  name: "api-reference",
  description: "Generate API reference documentation for TypeScript and Svelte 5 files",
  arguments: {
    paths: variadic({
      valueName: "PATHS",
      description: "Files, directories, or globs (default: current directory)",
    }),
  },
  options: {
    outputFormat: choiceOption(["html", "markdown", "json"] as const, {
      default: "html",
      description: "Output format (default: html)",
    }),
    outputDirectory: stringOption({
      valueName: "PATH",
      description: "Output directory for html or markdown (default: api-reference)",
      conflictsWith: ["outputFile"],
    }),
    outputFile: stringOption({
      valueName: "PATH",
      description: "Output file for json (default: api-reference.json)",
      conflictsWith: ["outputDirectory"],
    }),
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const styler = createStyler();
    const workingDirectory = getWorkingDirectory();
    const formatKind = options.outputFormat;
    if (formatKind === "json" && options.outputDirectory !== undefined) {
      logger.error("--output-directory cannot be used with --output-format json");
      exit(2);
    }
    if (formatKind !== "json" && options.outputFile !== undefined) {
      logger.error(`--output-file cannot be used with --output-format ${formatKind}`);
      exit(2);
    }

    const modules = await extractApiReferenceModules(parsedArguments.paths, workingDirectory);
    const totalSymbols = modules.reduce((sum, moduleDoc) => sum + moduleDoc.symbols.length, 0);
    const statsLabel = styler.dim(
      `(${String(modules.length)} module(s), ${String(totalSymbols)} symbol(s))`,
    );

    if (formatKind === "json") {
      const destination = options.outputFile ?? "api-reference.json";
      await LOGICAL_FILE_SYSTEM.ensureDirectory(dirname(destination));
      const payload = { schema_version: 1, generated_by: "ttunlov", modules };
      await LOGICAL_FILE_SYSTEM.writeText(destination, `${JSON.stringify(payload, null, 2)}\n`);
      logger.info(
        `${styler.bold(styler.green("✓"))} Wrote API reference ${statsLabel} to ${styler.cyan(destination)}`,
      );
      return;
    }

    const outputDirectory = options.outputDirectory ?? "api-reference";
    await LOGICAL_FILE_SYSTEM.ensureDirectory(outputDirectory);

    if (formatKind === "markdown") {
      await exportSSGWebApp({
        fileSystem: LOGICAL_FILE_SYSTEM,
        outputDirectory,
        prerenderAll: true,
        routes: buildMarkdownApiReferenceRoutes(modules),
      });
    } else {
      await runWithApiReferenceDataset(modules, () =>
        exportMPAWebApp({
          entries: buildHTMLApiReferenceEntries(modules),
          entry: new URL("../shared/api-reference/client.ts", import.meta.url),
          fileSystem: LOGICAL_FILE_SYSTEM,
          outputDirectory,
          publicPath: "./",
          routes: buildHTMLApiReferenceRoutes(),
        }),
      );
    }

    const formatLabel = formatKind === "markdown" ? "Markdown" : "HTML";
    logger.info(
      `${styler.bold(styler.green("✓"))} Wrote ${formatLabel} API reference ${statsLabel} to ${styler.cyan(outputDirectory)}`,
    );
  },
});
