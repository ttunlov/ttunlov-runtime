import type { ExecOptions, ExecOutput } from "ttunlov:io/shell";
import { createTemporaryDirectory, exists, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { get as getEnvironment } from "ttunlov:platform/environment";
import { getOperatingSystem } from "ttunlov:platform/operating-system";
import { join } from "ttunlov:platform/path";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { defaultArchitectureForPlatform } from "ttunlov:toolchain/targeting";

const TEMPLATE_SUBCOMMANDS = new Set(["compile", "run", "test"]);

/**
 * Resolves the path to the `ttunlov` binary under test (`TTUNLOV_BINARY_PATH` or `target/stage2/bin/ttunlov`).
 */
export async function getTtunlovBinaryPath(): Promise<string> {
  const configured = getEnvironment("TTUNLOV_BINARY_PATH");
  if (configured !== undefined && configured.length > 0) {
    if (!(await exists(configured))) {
      throw new Error(`TTUNLOV_BINARY_PATH does not point to an existing binary: ${configured}`);
    }
    return configured;
  }

  const stage2Path = join(getWorkingDirectory(), "target/stage2/bin/ttunlov");
  if (await exists(stage2Path)) {
    return stage2Path;
  }

  throw new Error(
    "No ttunlov binary found: set TTUNLOV_BINARY_PATH or build target/stage2/bin/ttunlov with `just build-cli`.",
  );
}

/**
 * Inserts `--template-directory <repo-template>` after the subcommand when running
 * `compile`, `run`, or `test` against a repository build that has `templates/` assembled.
 */
export async function withHostTemplateDirectory(
  argumentsList: readonly string[],
): Promise<readonly string[]> {
  const subcommand = argumentsList[0];
  if (
    subcommand === undefined ||
    !TEMPLATE_SUBCOMMANDS.has(subcommand) ||
    argumentsList.includes("--template-directory")
  ) {
    return argumentsList;
  }
  const platform = getOperatingSystem();
  const hostTemplateDirectory = join(
    getWorkingDirectory(),
    "templates",
    platform,
    defaultArchitectureForPlatform(platform),
  );
  if (!(await exists(hostTemplateDirectory))) {
    return argumentsList;
  }
  return [subcommand, "--template-directory", hostTemplateDirectory, ...argumentsList.slice(1)];
}

/**
 * Executes `ttunlov` with the given arguments and optional working directory / environment.
 */
export async function runTtunlov(
  argumentsList: readonly string[],
  options: Omit<ExecOptions, "arguments"> = {},
): Promise<ExecOutput> {
  const binaryPath = await getTtunlovBinaryPath();
  const effectiveArguments = await withHostTemplateDirectory(argumentsList);
  return exec(binaryPath, {
    ...options,
    arguments: effectiveArguments,
  });
}

/**
 * Writes a temporary TypeScript entry file, compiles it with `ttunlov compile`, and returns the output binary path.
 */
export async function compileTemporarySource(
  directoryPath: string,
  fileName: string,
  source: string,
  extraArguments: readonly string[] = [],
): Promise<string> {
  const entryPath = join(directoryPath, fileName);
  const outputBinaryPath = join(directoryPath, "app");
  await writeText(entryPath, source);

  const output = await runTtunlov([
    "compile",
    entryPath,
    "--output",
    outputBinaryPath,
    ...extraArguments,
  ]);
  if (!output.success) {
    throw new Error(
      `ttunlov compile failed (code ${String(output.code)}):\nstdout:\n${output.stdoutText()}\nstderr:\n${output.stderrText()}`,
    );
  }
  return outputBinaryPath;
}

/**
 * Runs a callback with an automatically cleaned-up temporary directory.
 */
export async function withTemporaryDirectory<TResult>(
  prefix: string,
  callback: (directoryPath: string) => Promise<TResult>,
): Promise<TResult> {
  await using temporaryDirectory = await createTemporaryDirectory({ prefix });
  return await callback(temporaryDirectory.path);
}
