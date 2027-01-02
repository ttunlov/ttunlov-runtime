/**
 * `ttunlov:toolchain/running`: Compiles and executes TypeScript or Svelte
 * entry points with optional incremental run caching.
 *
 * @module
 */
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import type { Toolchain } from "ttunlov:toolchain/targeting";
import { createTemporaryDirectory, realPath } from "ttunlov:io/filesystem";
import { spawn } from "ttunlov:io/shell";
import { basename, extname, join } from "ttunlov:platform/path";
import {
  assertNonEmptyString,
  assertOptionalNonEmptyString,
} from "ttunlov:toolchain/_internal/validation";
import { buildDebugHostBinary } from "ttunlov:toolchain/_running/build";

/**
 * Process termination summary returned by `Runner.run()` and `run()`.
 *
 * @example
 * ```ts
 * import type { RunResult } from "ttunlov:toolchain/running";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { run } from "ttunlov:toolchain/running";
 *
 * const result: RunResult = await run("src/main.ts", {
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * console.log(result.success, result.code);
 * ```
 */
export interface RunResult {
  /** Exit status code when the process exited normally, or `null` when terminated by a signal. */
  readonly code: number | null;
  /** Signal name that terminated the process, or `null` when exited normally. */
  readonly signal: string | null;
  /** `true` when the process exited with status code `0`. */
  readonly success: boolean;
}

/**
 * Configuration options for `createRunner()`.
 *
 * @example
 * ```ts
 * import type { RunnerOptions } from "ttunlov:toolchain/running";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createRunner } from "ttunlov:toolchain/running";
 *
 * const options: RunnerOptions = {
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 *   shouldUseCache: true,
 * };
 * const runner = createRunner(options);
 * console.log(runner.projectID);
 * ```
 */
export interface RunnerOptions {
  /** Project directory layout used for module resolution and incremental run caching. */
  readonly project: ProjectDirectories;
  /** Reverse-DNS project identifier embedded into the compiled binary. */
  readonly projectID: string;
  /**
   * Whether to reuse incremental build and run caches under `project.cache`.
   *
   * @default `true`
   */
  readonly shouldUseCache?: boolean;
  /** Optional reusable `Toolchain` handle. Defaults to the host toolchain. */
  readonly toolchain?: Toolchain;
}

/**
 * Per-invocation execution options for `Runner.run()`.
 *
 * @example
 * ```ts
 * import type { RunOptions } from "ttunlov:toolchain/running";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createRunner } from "ttunlov:toolchain/running";
 *
 * const options: RunOptions = { arguments: ["--verbose"] };
 * const runner = createRunner({
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * await runner.run("src/main.ts", options);
 * ```
 */
export interface RunOptions {
  /** Command-line arguments forwarded to the executed entry point. */
  readonly arguments?: readonly string[];
  /** Optional directory to embed as a read-only VFSAR archive. */
  readonly embedDirectory?: string;
  /** Optional extra environment variables merged into the spawned process environment. */
  readonly environment?: Readonly<Record<string, string>>;
  /** Ignore and rebuild cached artifacts before executing. */
  readonly rebuildCache?: boolean;
  /** Optional `AbortSignal` that terminates the running process when aborted. */
  readonly signal?: AbortSignal;
}

/**
 * Reusable runner handle bound to a project root, identifier, optional cache
 * directory, and toolchain handle.
 *
 * @example
 * ```ts
 * import type { Runner } from "ttunlov:toolchain/running";
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createRunner } from "ttunlov:toolchain/running";
 *
 * const runner: Runner = createRunner({
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * const result = await runner.run("src/main.ts");
 * console.log(result.success);
 * ```
 */
export interface Runner {
  /** Bound project directory layout. */
  readonly project: ProjectDirectories;
  /** Bound project identifier. */
  readonly projectID: string;
  /** Whether incremental build and run caching is enabled. */
  readonly shouldUseCache: boolean;
  /**
   * Compiles (or reuses the cached binary for) `entryPath` and executes it.
   *
   * @param entryPath Path to the TypeScript or Svelte entry point.
   * @param options Optional passthrough arguments, environment, embedding, and abort controls.
   * @returns Exit status summary of the executed process.
   */
  readonly run: (entryPath: string, options?: RunOptions) => Promise<RunResult>;
}

async function spawnAndWait(binaryPath: string, options?: RunOptions): Promise<RunResult> {
  if (options?.signal?.aborted === true) {
    return { code: null, signal: "SIGTERM", success: false };
  }
  await using child = spawn(binaryPath, {
    ...(options?.arguments === undefined ? {} : { arguments: [...options.arguments] }),
    ...(options?.environment === undefined ? {} : { environment: options.environment }),
  });
  const onAbort = (): void => {
    child.kill();
  };
  options?.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const status = await child.status;
    return {
      code: status.code,
      signal: status.signal,
      success: status.success,
    };
  } finally {
    options?.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Creates a reusable `Runner` handle bound to a project root, project ID,
 * optional cache directory, and toolchain handle.
 *
 * @param options Project and toolchain configuration.
 * @returns Configured `Runner` handle.
 * @supports native
 * @throws `TypeError` When `options.projectID` is empty.
 *
 * @example
 * ```ts
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { createRunner } from "ttunlov:toolchain/running";
 *
 * const runner = createRunner({
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * const result = await runner.run("src/main.ts");
 * console.log(result.code);
 * ```
 */
export function createRunner(options: RunnerOptions): Runner {
  assertNonEmptyString(options.projectID, "options.projectID");

  const { project, projectID, toolchain } = options;
  const shouldUseCache = options.shouldUseCache ?? true;

  return {
    project,
    projectID,
    shouldUseCache,

    async run(entryPath: string, runOptions?: RunOptions): Promise<RunResult> {
      assertNonEmptyString(entryPath, "entryPath");
      assertOptionalNonEmptyString(runOptions?.embedDirectory, "options.embedDirectory");
      const canonicalEntry = await realPath(entryPath);

      if (!shouldUseCache) {
        await using runDirectory = await createTemporaryDirectory({ prefix: "ttunlov-run-" });
        const binaryPath = join(
          runDirectory.path,
          basename(canonicalEntry, extname(canonicalEntry)),
        );
        await buildDebugHostBinary({
          entryPath: canonicalEntry,
          project,
          projectID,
          outputPath: binaryPath,
          shouldUseCache: false,
          ...(runOptions?.embedDirectory === undefined
            ? {}
            : { embedDirectory: runOptions.embedDirectory }),
          ...(toolchain === undefined ? {} : { toolchain }),
        });
        return await spawnAndWait(binaryPath, runOptions);
      }

      const entryStem = basename(canonicalEntry, extname(canonicalEntry));
      const cachedBinaryPath = join(project.cache.run, entryStem);
      const cachedKeyPath = join(project.cache.run, `${entryStem}.cache-key`);

      await buildDebugHostBinary({
        entryPath: canonicalEntry,
        project,
        projectID,
        outputPath: cachedBinaryPath,
        shouldUseCache: true,
        cachedRunKeyPath: cachedKeyPath,
        ...(runOptions?.embedDirectory === undefined
          ? {}
          : { embedDirectory: runOptions.embedDirectory }),
        ...(runOptions?.rebuildCache === undefined
          ? {}
          : { rebuildCache: runOptions.rebuildCache }),
        ...(toolchain === undefined ? {} : { toolchain }),
      });

      return spawnAndWait(cachedBinaryPath, runOptions);
    },
  };
}

/**
 * Compiles and executes `entryPath` in a single call.
 *
 * @param entryPath Path to the TypeScript or Svelte entry point.
 * @param options Project, cache, toolchain, argument, and abort options.
 * @returns Exit status summary of the executed process.
 * @supports native
 * @throws `TypeError` When required string fields are empty.
 *
 * @example
 * ```ts
 * import { createProjectDirectories } from "ttunlov:toolchain/pathing";
 * import { run } from "ttunlov:toolchain/running";
 *
 * const result = await run("src/main.ts", {
 *   project: createProjectDirectories("."),
 *   projectID: "com.example.app",
 * });
 * console.log(result.success);
 * ```
 */
export function run(entryPath: string, options: RunnerOptions & RunOptions): Promise<RunResult> {
  const runner = createRunner({
    project: options.project,
    projectID: options.projectID,
    ...(options.shouldUseCache === undefined ? {} : { shouldUseCache: options.shouldUseCache }),
    ...(options.toolchain === undefined ? {} : { toolchain: options.toolchain }),
  });
  return runner.run(entryPath, {
    ...(options.arguments === undefined ? {} : { arguments: options.arguments }),
    ...(options.embedDirectory === undefined ? {} : { embedDirectory: options.embedDirectory }),
    ...(options.environment === undefined ? {} : { environment: options.environment }),
    ...(options.rebuildCache === undefined ? {} : { rebuildCache: options.rebuildCache }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
}
