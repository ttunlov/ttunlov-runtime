import { createCommand, flag, integerOption, stringOption, variadic } from "ttunlov:cli/command";
import { createTemporaryDirectory, realPath, stat, writeText } from "ttunlov:io/filesystem";
import { basename, dirname, isSubPath, join, relative } from "ttunlov:platform/path";
import { createStyler } from "ttunlov:text/ansi";
import { hasGlobSyntax } from "ttunlov:text/glob";

import { discoverTargetFiles } from "../shared/files.ts";
import { resolveProjectManifest } from "../shared/manifest.ts";
import {
  buildNativeBinary,
  CACHE_OPTIONS,
  resolveCacheMode,
  spawnAndExitOnFailure,
  TOOLCHAIN_OPTIONS,
} from "../shared/native-build.ts";
import { resolveHostTarget } from "../shared/targets.ts";

function isDefaultTestFile(filePath: string): boolean {
  const fileName = basename(filePath);
  return fileName.endsWith(".test.ts") || fileName.endsWith("_test.ts");
}

function isTypeScriptFile(filePath: string): boolean {
  return /\.[cm]?tsx?$/u.test(filePath);
}

function findCommonAncestorDirectory(filePaths: readonly string[]): string {
  const firstPath = filePaths[0];
  if (firstPath === undefined) {
    return ".";
  }
  let ancestor = dirname(firstPath);
  for (let index = 1; index < filePaths.length; index += 1) {
    const candidate = filePaths[index];
    if (candidate === undefined) {
      continue;
    }
    while (!isSubPath(ancestor, candidate)) {
      const parent = dirname(ancestor);
      if (parent === ancestor) {
        return ancestor;
      }
      ancestor = parent;
    }
  }
  return ancestor;
}

function generateTestHarnessSource(
  projectRoot: string,
  canonicalTestPaths: readonly string[],
  filterPattern: string | undefined,
  isVerbose: boolean,
  concurrency: number | undefined,
): string {
  const importLines = canonicalTestPaths.map((testPath) => {
    const specifier = `/${relative(projectRoot, testPath).replaceAll("\\", "/")}`;
    return `import ${JSON.stringify(specifier)};`;
  });
  const optionEntries: string[] = [];
  if (concurrency !== undefined) {
    optionEntries.push(`concurrency: ${String(concurrency)}`);
  }
  if (filterPattern !== undefined) {
    optionEntries.push(`filter: ${JSON.stringify(filterPattern)}`);
  }
  if (isVerbose) {
    optionEntries.push("isVerbose: true");
  }
  const runTestsArgument = optionEntries.length > 0 ? `{ ${optionEntries.join(", ")} }` : "";
  return [
    'import { exit } from "ttunlov:runtime/lifecycle";',
    'import { runTests } from "ttunlov:test/runner";',
    ...importLines,
    "",
    `const summary = await runTests(${runTestsArgument});`,
    "if (summary.failed > 0) {",
    "  exit(1);",
    "}",
    "",
  ].join("\n");
}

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
    verbose: flag({
      description: "Expand individual tests underneath each suite summary line",
    }),
    ...CACHE_OPTIONS,
    ...TOOLCHAIN_OPTIONS,
  },
  async run({ arguments: parsedArguments, logger, options }) {
    const discoveredFileSet = new Set<string>();
    if (parsedArguments.paths.length === 0) {
      for (const filePath of await discoverTargetFiles([], isDefaultTestFile)) {
        discoveredFileSet.add(filePath);
      }
    } else {
      const matchedBatches = await Promise.all(
        parsedArguments.paths.map(async (input) => {
          const isDirectory = !hasGlobSyntax(input) && (await stat(input)).kind === "directory";
          const filter = isDirectory ? isDefaultTestFile : isTypeScriptFile;
          return discoverTargetFiles([input], filter);
        }),
      );
      for (const batch of matchedBatches) {
        for (const filePath of batch) {
          discoveredFileSet.add(filePath);
        }
      }
    }
    const discoveredFiles = [...discoveredFileSet].toSorted();

    if (discoveredFiles.length === 0) {
      const styler = createStyler();
      logger.info(`${styler.yellow("○")} ${styler.dim("no test files found")}`);
      return;
    }

    const canonicalTestPaths = await Promise.all(
      discoveredFiles.map((filePath) => realPath(filePath)),
    );
    const firstTestPath = canonicalTestPaths[0];
    if (firstTestPath === undefined) {
      const styler = createStyler();
      logger.info(`${styler.yellow("○")} ${styler.dim("no test files found")}`);
      return;
    }

    const baseManifest = await resolveProjectManifest(firstTestPath);
    const allInsideManifestRoot = canonicalTestPaths.every((testPath) =>
      isSubPath(baseManifest.projectRoot, testPath),
    );
    const effectiveProjectRoot = allInsideManifestRoot
      ? baseManifest.projectRoot
      : findCommonAncestorDirectory(canonicalTestPaths);
    const manifest = {
      ...baseManifest,
      projectRoot: effectiveProjectRoot,
    };
    const target = resolveHostTarget();
    const cacheMode = resolveCacheMode(options);

    await using testRunDirectory = await createTemporaryDirectory({ prefix: "ttunlov-test-" });
    const harnessPath = join(testRunDirectory.path, "_ttunlov_test_entry.ts");
    const harnessSource = generateTestHarnessSource(
      manifest.projectRoot,
      canonicalTestPaths,
      options.filter,
      options.verbose,
      options.concurrency,
    );
    await writeText(harnessPath, harnessSource);

    const binaryPath = join(testRunDirectory.path, "ttunlov_test_runner");
    await buildNativeBinary({
      entryPath: harnessPath,
      manifest,
      target,
      outputPath: binaryPath,
      release: false,
      ...(options.templateDirectory === undefined
        ? {}
        : { templateDirectory: options.templateDirectory }),
      ...(options.toolchainDirectory === undefined
        ? {}
        : { toolchainDirectory: options.toolchainDirectory }),
      cacheMode,
    });

    await spawnAndExitOnFailure(binaryPath);
  },
});
