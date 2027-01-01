/**
 * `ttunlov:toolchain/_running/build`: Shared debug host binary and shared hot
 * unit build helpers used by `ttunlov:toolchain/running` and
 * `ttunlov:toolchain/hot-reload`.
 *
 * @module
 * @internal
 */
import type { CompileResult } from "ttunlov:toolchain/compiling";
import type { ProjectDirectories } from "ttunlov:toolchain/pathing";
import type { ResolvedTarget, Toolchain } from "ttunlov:toolchain/targeting";
import { packDirectory } from "ttunlov:archive/vfsar";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import { encodeBytes as encodeHex } from "ttunlov:encoding/hex";
import {
  createTemporaryDirectory,
  ensureDirectory,
  exists,
  readBytes,
  readText,
  remove,
  writeBytes,
  writeText,
} from "ttunlov:io/filesystem";
import { dirname, join } from "ttunlov:platform/path";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createCompiler } from "ttunlov:toolchain/compiling";
import { createLinker } from "ttunlov:toolchain/linking";
import { createLinuxPackager } from "ttunlov:toolchain/packaging";
import { createToolchain, TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";

export interface DebugHostBuildOptions {
  readonly cachedRunKeyPath?: string;
  readonly dynamicUnit?: boolean;
  readonly embedDirectory?: string;
  readonly entryPath: string;
  readonly initialSharedUnitPath?: string;
  readonly outputPath: string;
  readonly project: ProjectDirectories;
  readonly projectID: string;
  readonly rebuildCache?: boolean;
  readonly shouldUseCache?: boolean;
  readonly toolchain?: Toolchain;
}

export interface DebugHostBuildResult {
  readonly cacheKey: string;
  readonly outputPath: string;
  readonly sourceMap: string | undefined;
}

async function bundleAndCompileDebugEntry(
  entryPath: string,
  project: ProjectDirectories,
  projectID: string,
  target: ResolvedTarget,
  dynamicUnit: boolean,
  shouldUseCache: boolean,
  embeddedArchivePath?: string,
): Promise<CompileResult> {
  const primarySlice = target.slices[0];
  if (primarySlice === undefined) {
    throw new Error("Resolved target has no architecture slices");
  }
  const bundler = createBundler({ project, shouldUseCache });
  const appBundle = await bundler.bundleApplication({
    entryPath,
    minify: false,
    sourceMap: true,
    targetTriple: primarySlice.clangTriple,
    targetArchitecture: primarySlice.architecture,
    targetOperatingSystem: primarySlice.platform,
    isRelease: false,
    isHotReloadEnabled: dynamicUnit,
  });
  const compiler = createCompiler({
    projectID,
    release: false,
    dynamicUnit,
    ...(embeddedArchivePath === undefined ? {} : { embeddedArchivePath }),
  });
  return compiler.compile(appBundle);
}

async function writePackagedExecutable(
  rawLinkedPath: string,
  outputPath: string,
  platform: ResolvedTarget["platform"],
): Promise<void> {
  await ensureDirectory(dirname(outputPath));
  if (platform === TARGET_PLATFORMS.linux) {
    const packager = createLinuxPackager();
    await packager.package({ executablePath: rawLinkedPath, outputPath });
    return;
  }
  await writeBytes(outputPath, await readBytes(rawLinkedPath));
}

/**
 * Builds a debug host binary (and optional initial shared hot-reload unit)
 * with optional incremental build caching.
 */
export async function buildDebugHostBinary(
  options: DebugHostBuildOptions,
): Promise<DebugHostBuildResult> {
  const toolchain = options.toolchain ?? createToolchain();
  const target = toolchain.target;
  const shouldUseCache = options.shouldUseCache ?? true;
  if (
    options.rebuildCache === true &&
    shouldUseCache &&
    (await exists(options.project.cache.root))
  ) {
    await remove(options.project.cache.root, { recursive: true });
  }

  await using staging = await createTemporaryDirectory({ prefix: "ttunlov-run-build-" });
  let embeddedArchivePath: string | undefined;
  let embeddedArchiveHash = "";
  if (options.embedDirectory !== undefined) {
    const archiveBytes = await packDirectory(options.embedDirectory);
    embeddedArchivePath = join(staging.path, "embedded.vfsar");
    await writeBytes(embeddedArchivePath, archiveBytes);
    embeddedArchiveHash = encodeHex(digestSync(DIGEST_ALGORITHMS.sha256, archiveBytes));
  }

  const isDynamicUnit = options.dynamicUnit === true;
  const compiled = await bundleAndCompileDebugEntry(
    options.entryPath,
    options.project,
    options.projectID,
    target,
    isDynamicUnit,
    shouldUseCache,
    embeddedArchivePath,
  );

  const linker = createLinker({
    toolchain,
    release: false,
    cache: options.project.cache,
    shouldUseCache,
  });
  const rawLinkedPath = join(staging.path, "linked.bin");
  const linkTask = linker.link({
    code: compiled.code,
    appConfigC: compiled.appConfigC,
    dynamicUnit: isDynamicUnit,
    needsToolchainBridge: compiled.needsToolchainBridge,
    outputPath: rawLinkedPath,
    stagingPrefixToNormalize: staging.path,
    cacheKeyExtras: [embeddedArchiveHash],
    ...(compiled.sourceMap === undefined ? {} : { sourceMap: compiled.sourceMap }),
  });

  const linked =
    options.initialSharedUnitPath === undefined
      ? await linkTask
      : (
          await Promise.all([
            linkTask,
            linker.linkSharedUnit({
              code: compiled.code,
              outputPath: options.initialSharedUnitPath,
            }),
          ])
        )[0];

  if (
    options.rebuildCache !== true &&
    shouldUseCache &&
    options.cachedRunKeyPath !== undefined &&
    (await exists(options.outputPath)) &&
    (await exists(options.cachedRunKeyPath)) &&
    (await readText(options.cachedRunKeyPath)).trim() === linked.cacheKey
  ) {
    return {
      outputPath: options.outputPath,
      cacheKey: linked.cacheKey,
      sourceMap: compiled.sourceMap,
    };
  }

  await writePackagedExecutable(linked.outputPath, options.outputPath, target.platform);

  if (shouldUseCache && options.cachedRunKeyPath !== undefined) {
    await ensureDirectory(dirname(options.cachedRunKeyPath));
    await writeText(options.cachedRunKeyPath, `${linked.cacheKey}\n`);
  }

  return {
    outputPath: options.outputPath,
    cacheKey: linked.cacheKey,
    sourceMap: compiled.sourceMap,
  };
}

/**
 * Compiles and links a dynamic shared hot-reload unit (`.so`) for `entryPath`.
 */
export async function buildDebugHotUnit(options: {
  readonly entryPath: string;
  readonly outputSharedLibraryPath: string;
  readonly project: ProjectDirectories;
  readonly projectID: string;
  readonly shouldUseCache?: boolean;
  readonly toolchain?: Toolchain;
}): Promise<string | undefined> {
  const toolchain = options.toolchain ?? createToolchain();
  const compiled = await bundleAndCompileDebugEntry(
    options.entryPath,
    options.project,
    options.projectID,
    toolchain.target,
    true,
    options.shouldUseCache ?? true,
  );
  const linker = createLinker({ toolchain, release: false });
  await linker.linkSharedUnit({
    code: compiled.code,
    outputPath: options.outputSharedLibraryPath,
  });
  return compiled.sourceMap;
}
