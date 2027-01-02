/**
 * CLI binary resolution and test compilation helpers for first-party stdlib
 * and CLI test suites.
 *
 * @module ttunlov:test/_internal/binary
 * @internal
 */
import type { ExecOptions, ExecOutput } from "ttunlov:io/shell";
import { exists } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { get as getEnvironment } from "ttunlov:platform/environment";
import { getOperatingSystem } from "ttunlov:platform/operating-system";
import { join } from "ttunlov:platform/path";
import { getWorkingDirectory } from "ttunlov:runtime/process";
import { defaultArchitectureForPlatform } from "ttunlov:toolchain/targeting";

/**
 * Resolves the compiled `ttunlov` CLI binary path from `TTUNLOV_BINARY_PATH`, falling
 * back to `target/stage2/bin/ttunlov` under the current working directory.
 *
 * @returns Path to the `ttunlov` binary.
 */
export function getTtunlovBinaryPath(): string {
  const configured = getEnvironment("TTUNLOV_BINARY_PATH");
  if (configured !== undefined && configured.length > 0) {
    return configured;
  }
  return join(getWorkingDirectory(), "target/stage2/bin/ttunlov");
}

/**
 * Returns `["--template-directory", <repo-template>]` when the in-repo host
 * export template exists under `templates/<os>/<arch>/`, or `[]` otherwise.
 */
export async function getHostTemplateDirectoryArguments(): Promise<readonly string[]> {
  const platform = getOperatingSystem();
  const hostTemplateDirectory = join(
    getWorkingDirectory(),
    "templates",
    platform,
    defaultArchitectureForPlatform(platform),
  );
  return (await exists(hostTemplateDirectory))
    ? ["--template-directory", hostTemplateDirectory]
    : [];
}

/**
 * Executes the resolved `ttunlov` CLI binary with the provided arguments and options.
 *
 * @param argumentsList CLI arguments excluding `argv[0]`.
 * @param options Optional execution configuration excluding `arguments`.
 * @returns Captured process output and exit status.
 */
export function runTtunlovCommand(
  argumentsList: readonly string[],
  options: Omit<ExecOptions, "arguments"> = {},
): Promise<ExecOutput> {
  return exec(getTtunlovBinaryPath(), {
    ...options,
    arguments: argumentsList,
  });
}

/**
 * Compiles `entryPath` to `outputPath` with the resolved `ttunlov` CLI binary,
 * automatically supplying `--template-directory` when the host template exists.
 *
 * @param entryPath Source entry file passed to `ttunlov compile`.
 * @param outputPath Destination binary path passed to `--output`.
 * @param extraArguments Additional CLI flags appended after `--output <outputPath>`.
 * @returns Captured compiler output and exit status.
 */
export async function compileTestBinary(
  entryPath: string,
  outputPath: string,
  extraArguments: readonly string[] = [],
): Promise<ExecOutput> {
  const templateArguments = await getHostTemplateDirectoryArguments();
  return runTtunlovCommand([
    "compile",
    ...templateArguments,
    entryPath,
    "--output",
    outputPath,
    ...extraArguments,
  ]);
}
