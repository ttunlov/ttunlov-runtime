import type { SuiteDiagnostic } from "ttunlov:test/runner";
import type { TestFileResult } from "ttunlov:toolchain/testing";
import { createCommand, flag, integerOption, stringOption, variadic } from "ttunlov:cli/command";
import { realPath } from "ttunlov:io/filesystem";
import { exit } from "ttunlov:runtime/lifecycle";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { createStyler } from "ttunlov:text/ansi";
import { createProjectDirectories } from "ttunlov:toolchain/pathing";
import { createToolchain, resolveHostTarget } from "ttunlov:toolchain/targeting";
import { createTestRunner } from "ttunlov:toolchain/testing";

import { EXCLUDE_OPTIONS } from "../shared/files.ts";
import { resolveProjectManifest } from "../shared/manifest.ts";
import {
  CACHE_OPTIONS,
  pickToolchainOptions,
  reportMissingTemplateIfApplicable,
  resolveCacheMode,
  TOOLCHAIN_OPTIONS,
} from "../shared/native-build.ts";
import { printTestRunReport } from "../shared/test-reporter.ts";

export const testCommand = createCommand({
  name: "test",
  description: "Compile and run TypeScript tests",
  arguments: {
    paths: variadic({
      valueName: "PATHS",
      description: "Test files, directories, or globs (default: *.test.ts, *_test.ts)",
    }),
  },
  options: {
    concurrency: integerOption({
      minimum: 1,
      valueName: "COUNT",
      description: "Maximum number of top-level suites to run concurrently",
    }),
    filter: stringOption({
      valueName: "PATTERN",
      description: "Only run tests whose full name contains PATTERN",
    }),
    shards: integerOption({
      minimum: 1,
      valueName: "COUNT",
      description: "Number of parallel test-binary shards to compile and run concurrently",
    }),
    verbose: flag({
      description: "Expand individual tests underneath each suite summary line",
    }),
    ...EXCLUDE_OPTIONS,
    ...CACHE_OPTIONS,
    ...TOOLCHAIN_OPTIONS,
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const discoveryRunner = createTestRunner({
      project: createProjectDirectories(getWorkingDirectory()),
      projectID: "ttunlov.discovery",
      shouldUseCache: false,
    });
    const discoveredFiles = (
      await discoveryRunner.discover(parsedArguments.paths, { exclude: options.exclude })
    ).toSorted();
    const firstTestPath = discoveredFiles[0];
    if (firstTestPath === undefined) {
      const styler = createStyler();
      logger.info(`${styler.yellow("○")} ${styler.dim("no test files found")}`);
      return;
    }

    const manifest = await resolveProjectManifest(await realPath(firstTestPath));
    const cacheMode = resolveCacheMode(options);
    const hostTarget = resolveHostTarget();
    const toolchain = createToolchain({
      target: hostTarget,
      ...pickToolchainOptions(options),
    });
    const runner = createTestRunner({
      project: createProjectDirectories(manifest.projectRoot),
      projectID: manifest.projectID,
      toolchain,
      shouldUseCache: cacheMode !== "disabled",
    });

    const collectedSuites: SuiteDiagnostic[] = [];
    const collectedShards: TestFileResult[] = [];
    const suiteSubscription = runner.onSuite((event) => {
      collectedSuites.push(event.suite);
    });
    const shardSubscription = runner.onShard((result) => {
      collectedShards.push(result);
    });

    let summary: Awaited<ReturnType<typeof runner.run>>;
    try {
      summary = await runner.run(discoveredFiles, {
        ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
        ...(options.filter === undefined ? {} : { filter: options.filter }),
        ...(cacheMode === "rebuild" ? { rebuildCache: true } : {}),
        ...(options.shards === undefined ? {} : { shardCount: options.shards }),
      });
    } catch (error: unknown) {
      reportMissingTemplateIfApplicable(error, hostTarget, logger);
      throw error;
    } finally {
      shardSubscription[Symbol.dispose]();
      suiteSubscription[Symbol.dispose]();
    }

    printTestRunReport({
      durationMilliseconds: summary.durationMilliseconds,
      isVerbose: options.verbose,
      shardResults: collectedShards,
      styler: createStyler(),
      suites: collectedSuites,
    });
    if (!summary.success) {
      exit(1);
    }
  },
});
