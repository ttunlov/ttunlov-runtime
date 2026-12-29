/**
 * `ttunlov:toolchain/testing`: Discovers TypeScript test files, generates
 * sharded test harness entrypoints, compiles them through `createBundler()`,
 * `createCompiler()`, and `createLinker()`, and executes each shard.
 */

import type { Disposable } from "ttunlov:shared/types";
import type { SuiteDiagnostic, TestFailure } from "ttunlov:test/runner";
import type { Bundler } from "ttunlov:toolchain/bundling";
import type { Linker } from "ttunlov:toolchain/linking";
import type { TargetSlice, Toolchain } from "ttunlov:toolchain/targeting";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import {
  createTemporaryDirectory,
  ensureDirectory,
  exists,
  glob,
  readText,
  realPath,
  remove,
  stat,
  walkDirectory,
  writeText,
} from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import {
  basename,
  dirname,
  isAbsolute,
  isSubPath,
  join,
  normalize,
  relative,
} from "ttunlov:platform/path";
import { getExecutablePath } from "ttunlov:runtime/process";
import { createListenerRegistry } from "ttunlov:shared/listeners";
import { hasGlobSyntax } from "ttunlov:text/glob";
import { assertNonEmptyString, assertOptionalNonEmptyString } from "ttunlov:toolchain/_internal";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createCompiler } from "ttunlov:toolchain/compiling";
import { detectLanguageFromExtension, LANGUAGES } from "ttunlov:toolchain/languages";
import { createLinker } from "ttunlov:toolchain/linking";
import { createToolchain } from "ttunlov:toolchain/targeting";

/**
 * Machine-readable error categories reported by `TestError`.
 */
export type TestErrorCode = "DiscoveryFailed" | "CompilationFailed" | "ExecutionFailed";

/**
 * Options for constructing a `TestError`.
 */
export interface TestErrorOptions extends ErrorOptions {
  /** Machine-readable error category. */
  readonly code?: TestErrorCode;
}

/**
 * Thrown or rejected when test discovery, compilation, or execution fails.
 */
export class TestError extends Error {
  /** Machine-readable error category, when reported. */
  readonly code: TestErrorCode | undefined;

  constructor(message?: string, options?: TestErrorOptions) {
    super(message, options);
    this.name = "TestError";
    this.code = options?.code;
  }
}

/**
 * Configuration options for `createTestRunner()`.
 */
export interface TestRunnerOptions {
  /** Optional cache directory for compiled test binaries (omit to disable caching). */
  readonly cacheDirectory?: string;
  /** Deterministic project identifier passed to `createCompiler()`. */
  readonly projectID: string;
  /** Project root used to resolve imports and compute relative harness specifiers. */
  readonly projectRoot: string;
  /** Optional reusable `Toolchain` handle (defaults to `createToolchain()` for the host target). */
  readonly toolchain?: Toolchain;
}

/**
 * Per-run execution options passed to `TestRunner.run()`.
 */
export interface TestRunOptions {
  /** Maximum number of top-level suites to run concurrently inside each shard. */
  readonly concurrency?: number;
  /** Only run tests whose full name contains this substring. */
  readonly filter?: string;
  /** Ignore existing cached binaries for this run and rebuild them. */
  readonly rebuildCache?: boolean;
  /**
   * Number of parallel test-binary shards to compile and run concurrently.
   * Defaults to `1` when `testFiles.length <= 4`, otherwise `Math.min(4, testFiles.length)`.
   */
  readonly shardCount?: number;
}

/**
 * Per-suite diagnostic event emitted to `TestRunner.onSuite()` subscribers.
 */
export interface TestSuiteEvent {
  /** Zero-based shard index that executed this suite. */
  readonly shardIndex: number;
  /** Structured diagnostic tree for the completed suite. */
  readonly suite: SuiteDiagnostic;
}

/**
 * Outcome of compiling and executing a single test shard.
 */
export interface TestFileResult {
  /** Process exit code (`0` on success). */
  readonly exitCode: number;
  /** Detailed failure records captured in this shard. */
  readonly failures: readonly TestFailure[];
  /** Canonical test file paths compiled into this shard. */
  readonly files: readonly string[];
  /** Zero-based shard index within the run. */
  readonly shardIndex: number;
  /** Captured raw `stderr` emitted by the shard process. */
  readonly stderr: string;
  /** Captured raw `stdout` emitted by the shard process. */
  readonly stdout: string;
  /** `true` when the shard exited with status code `0`. */
  readonly success: boolean;
  /** Structured suite diagnostics captured in this shard. */
  readonly suites: readonly SuiteDiagnostic[];
}

/**
 * Aggregated outcome across all shards in a `TestRunner.run()` invocation.
 */
export interface TestRunSummary {
  /** Total wall-clock duration in milliseconds. */
  readonly durationMilliseconds: number;
  /** Number of shards that exited non-zero. */
  readonly failedShards: number;
  /** Canonical test file paths executed across all shards. */
  readonly files: readonly string[];
  /** Number of shards that exited with status code `0`. */
  readonly passedShards: number;
  /** Per-shard results ordered by `shardIndex`. */
  readonly shardResults: readonly TestFileResult[];
  /** `true` when every shard exited with status code `0`. */
  readonly success: boolean;
}

/**
 * Reusable test runner bound to a project root, project ID, and `Toolchain`.
 */
export interface TestRunner {
  /** Deterministic project identifier passed to `createCompiler()`. */
  readonly projectID: string;
  /** Project root used to resolve imports and default discovery. */
  readonly projectRoot: string;
  /** Reusable `Toolchain` handle forwarded to `createLinker()`. */
  readonly toolchain: Toolchain;
  /**
   * Discovers test files matching `paths` (directories, explicit files, or globs).
   * When `paths` is omitted or empty, searches `projectRoot` for `*.test.ts` and `*_test.ts`.
   */
  discover(paths?: readonly string[]): Promise<readonly string[]>;
  /**
   * Subscribes to per-shard completion results and returns a `Disposable` handle.
   */
  onShard(listener: (result: TestFileResult) => void): Disposable;
  /**
   * Subscribes to per-suite diagnostics emitted as shards complete and returns a `Disposable` handle.
   */
  onSuite(listener: (event: TestSuiteEvent) => void): Disposable;
  /**
   * Generates harness entrypoints, compiles shards via `createBundler`, `createCompiler`,
   * and `createLinker({ toolchain })`, runs them, and returns aggregated results.
   */
  run(testFiles: readonly string[], options?: TestRunOptions): Promise<TestRunSummary>;
}

const DEFAULT_IGNORED_DIRECTORIES: ReadonlySet<string> = new Set([
  ".git",
  ".ttunlov",
  "node_modules",
  "target",
  "dist",
  "vendor",
  "patches",
]);

const AUTO_SHARD_THRESHOLD = 4;
const DEFAULT_MAX_SHARDS = 4;
const EMPTY_RUN_SUMMARY: TestRunSummary = {
  durationMilliseconds: 0,
  failedShards: 0,
  files: [],
  passedShards: 0,
  shardResults: [],
  success: true,
};

function isDefaultTestFile(filePath: string): boolean {
  const fileName = basename(filePath);
  return fileName.endsWith(".test.ts") || fileName.endsWith("_test.ts");
}

function isTypeScriptFile(filePath: string): boolean {
  const language = detectLanguageFromExtension(filePath);
  return language === LANGUAGES.typescript || language === LANGUAGES.tsx;
}

function shouldDescendDirectory(entry: { readonly name: string }): boolean {
  return !DEFAULT_IGNORED_DIRECTORIES.has(entry.name);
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

function assertOptionalPositiveInteger(value: number | undefined, fieldName: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 1)) {
    throw new TypeError(`${fieldName} must be a positive integer`);
  }
}

function validateRunOptions(runOptions?: TestRunOptions): void {
  assertOptionalPositiveInteger(runOptions?.shardCount, "options.shardCount");
  assertOptionalPositiveInteger(runOptions?.concurrency, "options.concurrency");
}

function resolveShardCount(fileCount: number, requested?: number): number {
  if (requested !== undefined) {
    return Math.min(requested, fileCount);
  }
  return fileCount <= AUTO_SHARD_THRESHOLD ? 1 : Math.min(DEFAULT_MAX_SHARDS, fileCount);
}

function partitionFilesIntoShards(
  files: readonly string[],
  shardCount: number,
): readonly (readonly string[])[] {
  const shards: string[][] = Array.from({ length: shardCount }, () => []);
  for (const [index, filePath] of files.entries()) {
    const shardIndex = Math.floor((index * shardCount) / files.length);
    shards[shardIndex]?.push(filePath);
  }
  return shards;
}

function generateShardHarnessSource(
  projectRoot: string,
  canonicalTestPaths: readonly string[],
  options?: TestRunOptions,
): string {
  const importLines = canonicalTestPaths.map((testPath) => {
    const specifier = `/${relative(projectRoot, testPath).replaceAll("\\", "/")}`;
    return `import ${JSON.stringify(specifier)};`;
  });
  const runnerOptions = {
    ...(options?.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    ...(options?.filter === undefined ? {} : { filter: options.filter }),
  };
  const runTestsArgument =
    Object.keys(runnerOptions).length > 0 ? JSON.stringify(runnerOptions) : "";
  return [
    'import { writeText } from "ttunlov:io/filesystem";',
    'import { get } from "ttunlov:platform/environment";',
    'import { exit } from "ttunlov:runtime/lifecycle";',
    'import { runTests } from "ttunlov:test/runner";',
    ...importLines,
    "",
    `const summary = await runTests(${runTestsArgument});`,
    'const reportPath = get("TTUNLOV_TEST_REPORT_PATH");',
    "if (reportPath !== undefined && reportPath.length > 0) {",
    "  const payload = JSON.stringify(",
    "    { failures: summary.failures, suites: summary.suites },",
    '    (key, value) => (key === "error" ? undefined : value),',
    "  );",
    "  await writeText(reportPath, payload);",
    "}",
    "if (summary.failed > 0) {",
    "  exit(1);",
    "}",
    "",
  ].join("\n");
}

function wrapStageError(error: unknown, code: TestErrorCode, message: string): never {
  if (error instanceof TestError) {
    throw error;
  }
  throw new TestError(message, { code, cause: error });
}

async function collectMatchingFiles(
  entries: AsyncIterable<{ readonly kind: string; readonly path: string }>,
  predicate: (filePath: string) => boolean,
): Promise<string[]> {
  const matches: string[] = [];
  for await (const entry of entries) {
    if (entry.kind === "file" && predicate(entry.path)) {
      matches.push(normalize(entry.path));
    }
  }
  return matches;
}

async function discoverLiteralInput(projectRoot: string, input: string): Promise<string[]> {
  const resolvedInput = isAbsolute(input) ? input : join(projectRoot, input);
  let metadata;
  try {
    metadata = await stat(resolvedInput);
  } catch (error: unknown) {
    throw new TestError(`Test path does not exist: '${input}'`, {
      code: "DiscoveryFailed",
      cause: error,
    });
  }

  if (metadata.kind === "file") {
    return isTypeScriptFile(resolvedInput) ? [normalize(resolvedInput)] : [];
  }
  if (metadata.kind !== "directory") {
    return [];
  }
  return collectMatchingFiles(
    walkDirectory(resolvedInput, { shouldDescend: shouldDescendDirectory }),
    isDefaultTestFile,
  );
}

interface ShardReportPayload {
  readonly failures: readonly TestFailure[];
  readonly suites: readonly SuiteDiagnostic[];
}

async function readShardReportPayload(reportPath: string): Promise<ShardReportPayload> {
  try {
    const parsed = JSON.parse(await readText(reportPath)) as Partial<ShardReportPayload>;
    return {
      failures: Array.isArray(parsed.failures) ? parsed.failures : [],
      suites: Array.isArray(parsed.suites) ? parsed.suites : [],
    };
  } catch {
    return { failures: [], suites: [] };
  }
}

async function executeShardBinary(
  context: ShardCompileContext,
  binaryPath: string,
  shardIndex: number,
  files: readonly string[],
): Promise<TestFileResult> {
  const reportPath = join(context.stagingDirectory, `ttunlov_test_shard_${shardIndex}.report.json`);
  try {
    const output = await exec(binaryPath, {
      environment: { TTUNLOV_TEST_REPORT_PATH: reportPath },
    });
    const report = await readShardReportPayload(reportPath);
    const result: TestFileResult = {
      exitCode: output.code ?? 1,
      failures: report.failures,
      files,
      shardIndex,
      stderr: output.stderrText(),
      stdout: output.stdoutText(),
      success: output.success,
      suites: report.suites,
    };
    for (const suite of report.suites) {
      context.notifySuite({ shardIndex, suite });
    }
    context.notifyShard(result);
    return result;
  } catch (error: unknown) {
    wrapStageError(error, "ExecutionFailed", `Failed to execute test shard ${shardIndex}`);
  }
}

interface ShardInputStamp {
  readonly modifiedMilliseconds: number | null;
  readonly path: string;
  readonly sizeBytes: number;
}

interface ShardCacheManifest {
  readonly binaryPath: string;
  readonly inputs: readonly ShardInputStamp[];
}

interface ShardCompileContext {
  readonly bundler: Bundler;
  readonly cacheDirectory: string | undefined;
  readonly effectiveProjectRoot: string;
  readonly linker: Linker;
  readonly notifyShard: (result: TestFileResult) => void;
  readonly notifySuite: (event: TestSuiteEvent) => void;
  readonly projectID: string;
  readonly runOptions: TestRunOptions | undefined;
  readonly stagingDirectory: string;
  readonly targetSlice: TargetSlice;
  readonly toolchain: Toolchain;
}

async function tryResolveCachedShardBinary(manifestPath: string): Promise<string | undefined> {
  try {
    const manifest = JSON.parse(await readText(manifestPath)) as ShardCacheManifest;
    if (
      typeof manifest.binaryPath !== "string" ||
      !Array.isArray(manifest.inputs) ||
      manifest.inputs.length === 0
    ) {
      return undefined;
    }
    const binaryStat = await stat(manifest.binaryPath);
    if (binaryStat.kind !== "file") {
      return undefined;
    }
    const currentStats = await Promise.all(manifest.inputs.map((entry) => stat(entry.path)));
    for (const [index, entry] of manifest.inputs.entries()) {
      const current = currentStats[index];
      if (
        current === undefined ||
        entry.modifiedMilliseconds === null ||
        current.sizeBytes !== entry.sizeBytes ||
        current.modifiedMilliseconds !== entry.modifiedMilliseconds
      ) {
        return undefined;
      }
    }
    return manifest.binaryPath;
  } catch {
    return undefined;
  }
}

async function writeShardCacheManifest(
  manifestPath: string,
  binaryPath: string,
  harnessPath: string,
  bundleInputFiles: readonly string[],
  toolchain: Toolchain,
): Promise<void> {
  try {
    const [canonicalHarnessPath, toolchainPaths] = await Promise.all([
      realPath(harnessPath),
      toolchain.discover(),
    ]);
    const trackedPaths = [
      ...new Set([
        ...bundleInputFiles.filter((filePath) => filePath !== canonicalHarnessPath),
        getExecutablePath(),
        join(toolchainPaths.templateDirectory, "lib", "libhost_runtime.a"),
      ]),
    ];
    const stats = await Promise.all(trackedPaths.map((filePath) => stat(filePath)));
    const inputs: ShardInputStamp[] = trackedPaths.map((filePath, index) => ({
      path: filePath,
      sizeBytes: stats[index]?.sizeBytes ?? -1,
      modifiedMilliseconds: stats[index]?.modifiedMilliseconds ?? null,
    }));
    await ensureDirectory(dirname(manifestPath));
    await writeText(manifestPath, JSON.stringify({ binaryPath, inputs }));
  } catch {
    // Manifest caching is best-effort; a write failure falls back to normal compilation next run.
  }
}

async function compileAndRunShard(
  context: ShardCompileContext,
  shardFiles: readonly string[],
  shardIndex: number,
): Promise<TestFileResult> {
  const harnessSource = generateShardHarnessSource(
    context.effectiveProjectRoot,
    shardFiles,
    context.runOptions,
  );
  let manifestPath: string | undefined;
  let targetBinaryPath = join(context.stagingDirectory, `ttunlov_test_shard_${shardIndex}`);

  if (context.cacheDirectory !== undefined) {
    const shardKey = digestSync(
      DIGEST_ALGORITHMS.sha256,
      [
        context.effectiveProjectRoot,
        context.projectID,
        context.targetSlice.clangTriple,
        TTUNLOV_VERSION,
        harnessSource,
      ].join("\0"),
    ).toHex();
    const shardCacheDirectory = join(context.cacheDirectory, "test-shards");
    manifestPath = join(shardCacheDirectory, `${shardKey}.json`);
    const cachedBinaryPath = await tryResolveCachedShardBinary(manifestPath);
    if (cachedBinaryPath !== undefined) {
      return executeShardBinary(context, cachedBinaryPath, shardIndex, shardFiles);
    }
    targetBinaryPath = join(
      shardCacheDirectory,
      `${shardKey}-${context.targetSlice.platform}-${context.targetSlice.architecture}`,
    );
  }

  const harnessPath = join(context.stagingDirectory, `_ttunlov_test_shard_${shardIndex}.ts`);
  const sourcemapPath = join(context.stagingDirectory, `ttunlov_test_shard_${shardIndex}.js.map`);
  await writeText(harnessPath, harnessSource);

  let bundleInputFiles: readonly string[] | undefined;
  try {
    const bundle = await context.bundler.bundleApplication({
      entryPath: harnessPath,
      minify: false,
      sourceMap: true,
      targetTriple: context.targetSlice.clangTriple,
      targetArchitecture: context.targetSlice.architecture,
      targetOperatingSystem: context.targetSlice.platform,
      isRelease: false,
    });
    bundleInputFiles = bundle.inputFiles;
    const compiler = createCompiler({
      projectID: context.projectID,
      release: false,
      embeddedSourcemapPath: sourcemapPath,
    });
    const compiled = await compiler.compile(bundle);
    await context.linker.link({
      code: compiled.code,
      appConfigC: compiled.appConfigC,
      needsToolchainBridge: compiled.needsToolchainBridge,
      outputPath: targetBinaryPath,
      stagingPrefixToNormalize: context.stagingDirectory,
      ...(compiled.sourceMap === undefined ? {} : { sourceMap: compiled.sourceMap }),
    });
  } catch (error: unknown) {
    wrapStageError(error, "CompilationFailed", `Failed to compile test shard ${shardIndex}`);
  }

  if (manifestPath !== undefined && bundleInputFiles !== undefined) {
    await writeShardCacheManifest(
      manifestPath,
      targetBinaryPath,
      harnessPath,
      bundleInputFiles,
      context.toolchain,
    );
  }

  return executeShardBinary(context, targetBinaryPath, shardIndex, shardFiles);
}

async function resolveCanonicalTestLayout(
  projectRoot: string,
  testFiles: readonly string[],
): Promise<{
  readonly canonicalTestPaths: readonly string[];
  readonly effectiveProjectRoot: string;
}> {
  const [canonicalProjectRoot, ...canonicalTestPaths] = await Promise.all([
    realPath(projectRoot),
    ...testFiles.map((filePath) => realPath(filePath)),
  ]);
  const effectiveProjectRoot = canonicalTestPaths.every((testPath) =>
    isSubPath(canonicalProjectRoot, testPath),
  )
    ? canonicalProjectRoot
    : findCommonAncestorDirectory(canonicalTestPaths);
  return { canonicalTestPaths, effectiveProjectRoot };
}

async function clearCacheIfRequested(
  cacheDirectory: string | undefined,
  rebuildCache?: boolean,
): Promise<void> {
  if (rebuildCache === true && cacheDirectory !== undefined && (await exists(cacheDirectory))) {
    await remove(cacheDirectory, { recursive: true });
  }
}

/**
 * Creates a reusable `TestRunner` bound to a project root, deterministic
 * project identifier, optional cache directory, and `Toolchain` handle.
 *
 * @supports native
 */
export function createTestRunner(options: TestRunnerOptions): TestRunner {
  assertNonEmptyString(options.projectRoot, "options.projectRoot");
  assertNonEmptyString(options.projectID, "options.projectID");
  assertOptionalNonEmptyString(options.cacheDirectory, "options.cacheDirectory");

  const { projectRoot, projectID, cacheDirectory } = options;
  const toolchain = options.toolchain ?? createToolchain();
  const linker = createLinker({
    toolchain,
    release: false,
    ...(cacheDirectory === undefined ? {} : { cacheDirectory }),
  });
  const suiteListeners = createListenerRegistry<(event: TestSuiteEvent) => void>();
  const shardListeners = createListenerRegistry<(result: TestFileResult) => void>();

  return {
    projectID,
    projectRoot,
    toolchain,
    onShard: shardListeners.add,
    onSuite: suiteListeners.add,

    async discover(paths?: readonly string[]): Promise<readonly string[]> {
      const inputs = paths !== undefined && paths.length > 0 ? paths : [projectRoot];
      const globPatterns = inputs.filter((input) => hasGlobSyntax(input));
      const literalInputs = inputs.filter((input) => !hasGlobSyntax(input));
      const batches = await Promise.all([
        ...(globPatterns.length > 0
          ? [
              collectMatchingFiles(
                glob(globPatterns, {
                  baseDirectory: projectRoot,
                  shouldDescend: shouldDescendDirectory,
                }),
                isTypeScriptFile,
              ),
            ]
          : []),
        ...literalInputs.map((input) => discoverLiteralInput(projectRoot, input)),
      ]);
      return [...new Set(batches.flat())];
    },

    async run(testFiles: readonly string[], runOptions?: TestRunOptions): Promise<TestRunSummary> {
      validateRunOptions(runOptions);
      if (testFiles.length === 0) {
        return EMPTY_RUN_SUMMARY;
      }

      const startedAt = Date.now();
      const { canonicalTestPaths, effectiveProjectRoot } = await resolveCanonicalTestLayout(
        projectRoot,
        testFiles,
      );
      const shardCount = resolveShardCount(canonicalTestPaths.length, runOptions?.shardCount);
      const shards = partitionFilesIntoShards(canonicalTestPaths, shardCount);

      await clearCacheIfRequested(cacheDirectory, runOptions?.rebuildCache);

      const targetSlice = toolchain.target.slices[0];
      if (targetSlice === undefined) {
        throw new TestError("Resolved target has no architecture slices", {
          code: "CompilationFailed",
        });
      }

      const bundler = createBundler({
        projectRoot: effectiveProjectRoot,
        ...(cacheDirectory === undefined
          ? {}
          : { cacheDirectory: join(cacheDirectory, "bundler") }),
      });

      await using staging = await createTemporaryDirectory({ prefix: "ttunlov-test-" });
      const shardContext: ShardCompileContext = {
        bundler,
        cacheDirectory,
        effectiveProjectRoot,
        linker,
        notifyShard: shardListeners.notify,
        notifySuite: suiteListeners.notify,
        projectID,
        runOptions,
        stagingDirectory: staging.path,
        targetSlice,
        toolchain,
      };
      const shardResults = await Promise.all(
        shards.map((shardFiles, shardIndex) =>
          compileAndRunShard(shardContext, shardFiles, shardIndex),
        ),
      );
      const passedShards = shardResults.filter((result) => result.success).length;
      const failedShards = shardResults.length - passedShards;

      return {
        durationMilliseconds: Date.now() - startedAt,
        failedShards,
        files: canonicalTestPaths,
        passedShards,
        shardResults,
        success: failedShards === 0,
      };
    },
  };
}
