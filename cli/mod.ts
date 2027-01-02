import { choiceOption, createCommand, runCommand } from "ttunlov:cli/command";
import { createConsoleSink, createLogger, LOG_FORMAT } from "ttunlov:io/logger";
import { IS_RELEASE, TARGET_TRIPLE, TTUNLOV_VERSION } from "ttunlov:platform/build";

import { apiReferenceCommand } from "./commands/api-reference.ts";
import { bundleCommand } from "./commands/bundle.ts";
import { checkCommand } from "./commands/check.ts";
import { compileCommand } from "./commands/compile.ts";
import { formatCommand } from "./commands/format.ts";
import { lintCommand } from "./commands/lint.ts";
import { pathCommand } from "./commands/path.ts";
import { runCommandDefinition } from "./commands/run.ts";
import { symbolicateCommand } from "./commands/symbolicate.ts";
import { templatesCommand } from "./commands/templates.ts";
import { testCommand } from "./commands/test.ts";
import { typecheckCommand } from "./commands/typecheck.ts";
import { createProjectTOMLOptionLoader } from "./shared/manifest.ts";

const ttunlovCLI = createCommand({
  name: "ttunlov",
  version: `${TTUNLOV_VERSION} ${TARGET_TRIPLE} ${IS_RELEASE ? "release" : "debug"}`,
  description: "Native TypeScript compiler and runtime",
  options: {
    logFormat: choiceOption([LOG_FORMAT.text, LOG_FORMAT.jsonl] as const, {
      default: LOG_FORMAT.text,
      description: "Output format for CLI log messages",
      isGlobal: true,
    }),
  },
  beforeRun({ logger, options }) {
    logger.setFormat(options.logFormat);
  },
  subcommands: {
    "api-reference": apiReferenceCommand,
    bundle: bundleCommand,
    check: checkCommand,
    compile: compileCommand,
    format: formatCommand,
    lint: lintCommand,
    path: pathCommand,
    run: runCommandDefinition,
    symbolicate: symbolicateCommand,
    templates: templatesCommand,
    test: testCommand,
    typecheck: typecheckCommand,
  },
});

await using logger = createLogger({
  sinks: [createConsoleSink({ timestamps: false })],
});

await runCommand(ttunlovCLI, {
  logger,
  optionLoaders: [createProjectTOMLOptionLoader()],
});
