import { writeStreamText } from "ttunlov:bytes/buffer";
import { createCommand, flag, positional } from "ttunlov:cli/command";
import { stdout } from "ttunlov:io/shell";
import { exit } from "ttunlov:runtime/lifecycle";
import {
  CLI_DIRECTORIES,
  TEMPLATE_DIRECTORIES,
  TOOLCHAIN_DIRECTORIES,
} from "ttunlov:toolchain/pathing";

const PATH_CONCEPT_ORDER = [
  "cache",
  "config",
  "data",
  "executable",
  "state",
  "templates",
  "toolchain",
] as const;

type PathConcept = (typeof PATH_CONCEPT_ORDER)[number];

function resolveAllCLIPaths(): Readonly<Record<PathConcept, string>> {
  return {
    cache: CLI_DIRECTORIES.cache,
    config: CLI_DIRECTORIES.config,
    data: CLI_DIRECTORIES.data,
    executable: TOOLCHAIN_DIRECTORIES.executable,
    state: CLI_DIRECTORIES.state,
    templates: TEMPLATE_DIRECTORIES.current,
    toolchain: TOOLCHAIN_DIRECTORIES.root,
  };
}

function isPathConcept(value: string): value is PathConcept {
  return (PATH_CONCEPT_ORDER as readonly string[]).includes(value);
}

function formatPathTable(paths: Readonly<Record<PathConcept, string>>): string {
  const keyWidth = Math.max(...PATH_CONCEPT_ORDER.map((concept) => concept.length));
  return `${PATH_CONCEPT_ORDER.map(
    (concept) => `${concept.padEnd(keyWidth)}  ${paths[concept]}`,
  ).join("\n")}\n`;
}

export const pathCommand = createCommand({
  name: "path",
  description: "Print CLI, cache, template, and toolchain directory paths",
  arguments: {
    concept: positional({
      valueName: "CONCEPT",
      description: `Path concept to print (${PATH_CONCEPT_ORDER.join(", ")})`,
      isOptional: true,
    }),
  },
  options: {
    json: flag({
      description: "Print all paths as JSON when no concept is specified",
    }),
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const paths = resolveAllCLIPaths();
    const concept = parsedArguments.concept;

    if (concept !== undefined) {
      if (!isPathConcept(concept)) {
        logger.error(
          `Unknown path concept '${concept}' (expected one of: ${PATH_CONCEPT_ORDER.join(", ")})`,
        );
        exit(1);
      }
      await writeStreamText(stdout, `${paths[concept]}\n`);
      return;
    }

    if (options.json) {
      await writeStreamText(stdout, `${JSON.stringify(paths, null, 2)}\n`);
      return;
    }

    await writeStreamText(stdout, formatPathTable(paths));
  },
});
