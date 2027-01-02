import type { Logger } from "ttunlov:io/logger";
import type { SpawnOptions } from "ttunlov:io/shell";
import type { CompileResult } from "ttunlov:toolchain/compiling";
import type { ResolvedTarget, ToolchainDiscoveryOptions } from "ttunlov:toolchain/targeting";
import type { TypeDiagnostic } from "ttunlov:toolchain/typechecking";
import { packDirectory } from "ttunlov:archive/vfsar";
import { flag, stringOption } from "ttunlov:cli/command";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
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
import { spawn } from "ttunlov:io/shell";
import { basename, dirname, join } from "ttunlov:platform/path";
import { exit } from "ttunlov:runtime/lifecycle";
import { createStyler } from "ttunlov:text/ansi";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createCompiler } from "ttunlov:toolchain/compiling";
import { createLinker } from "ttunlov:toolchain/linking";
import { createLinuxPackager } from "ttunlov:toolchain/packaging";
import {
  createProjectDirectories,
  createTemplateDirectory,
  createToolchainDirectories,
} from "ttunlov:toolchain/pathing";
import { createToolchain, TARGET_PLATFORMS, TargetError } from "ttunlov:toolchain/targeting";

import type { ProjectManifest } from "./manifest.ts";

export type CacheMode = "enabled" | "rebuild" | "disabled";

export const TOOLCHAIN_OPTIONS = {
  templateDirectory: stringOption({
    valueName: "PATH",
    description: "Override the export template directory instead of reading from the CLI cache",
  }),
  toolchainDirectory: stringOption({
    valueName: "PATH",
    description: "Override the bundled toolchain root directory (containing bin/ and lib/clang/)",
  }),
};

export const CACHE_OPTIONS = {
  noCache: flag({
    description: "Disable reading and writing .ttunlov/cache/",
    conflictsWith: ["rebuildCache"],
  }),
  rebuildCache: flag({
    description: "Ignore and rebuild .ttunlov/cache/",
    conflictsWith: ["noCache"],
  }),
};

export function pickToolchainOptions(options?: {
  readonly templateDirectory?: string | undefined;
  readonly toolchainDirectory?: string | undefined;
}): ToolchainDiscoveryOptions {
  return {
    ...(options?.templateDirectory === undefined
      ? {}
      : {
          templates: createTemplateDirectory(options.templateDirectory),
        }),
    ...(options?.toolchainDirectory === undefined
      ? {}
      : {
          toolchainDirectories: createToolchainDirectories({
            rootDirectory: options.toolchainDirectory,
          }),
        }),
  };
}

export function resolveCacheMode(options: {
  readonly noCache: boolean;
  readonly rebuildCache: boolean;
}): CacheMode {
  if (options.noCache) {
    return "disabled";
  }
  if (options.rebuildCache) {
    return "rebuild";
  }
  return "enabled";
}

function findMissingTemplateError(error: unknown): TargetError | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current instanceof Error; depth += 1) {
    if (current instanceof TargetError && current.code === "TemplateMissing") {
      return current;
    }
    current = current.cause;
  }
  return undefined;
}

export function reportMissingTemplateIfApplicable(
  error: unknown,
  target: ResolvedTarget,
  logger: Logger,
): void {
  const missingTemplateError = findMissingTemplateError(error);
  if (missingTemplateError === undefined) {
    return;
  }
  const targetSpecifier = `${target.platform}/${target.architecture}`;
  logger.error(missingTemplateError.message);
  logger.info(
    `Install the missing export template with 'ttunlov templates install ${targetSpecifier}' (or 'ttunlov templates install' for the host target).`,
  );
  exit(1);
}

export function logTypeDiagnostics(diagnostics: readonly TypeDiagnostic[], logger: Logger): void {
  const styler = createStyler();
  for (const diagnostic of diagnostics) {
    const location =
      diagnostic.filePath !== undefined &&
      diagnostic.line !== undefined &&
      diagnostic.column !== undefined
        ? `${styler.dim(`${diagnostic.filePath}:${String(diagnostic.line)}:${String(diagnostic.column)}:`)} `
        : "";
    const code =
      diagnostic.code === undefined ? "" : `${styler.bold(styler.red(`${diagnostic.code}:`))} `;
    logger.error(`${location}${code}${diagnostic.message}`);
  }
}

export function reportTypeDiagnostics(
  diagnostics: readonly TypeDiagnostic[],
  logger: Logger,
): never {
  const styler = createStyler();
  logTypeDiagnostics(diagnostics, logger);
  logger.error(`type-checking failed with ${styler.bold(String(diagnostics.length))} error(s)`);
  exit(1);
}

export async function spawnAndExitOnFailure(
  binaryPath: string,
  args: readonly string[] = [],
  options?: Omit<SpawnOptions, "arguments">,
): Promise<void> {
  await using child = spawn(binaryPath, {
    ...options,
    arguments: [...args],
  });
  const status = await child.status;
  if (!status.success) {
    exit(status.code ?? 1);
  }
}

const EXECUTABLE_EXTENSIONS = [".exe", ".bin", ".elf", ".out"] as const;

export function resolveSidecarPath(executablePath: string, suffix: string): string {
  const fileName = basename(executablePath);
  const lowercaseName = fileName.toLowerCase();
  for (const extension of EXECUTABLE_EXTENSIONS) {
    if (lowercaseName.length > extension.length && lowercaseName.endsWith(extension)) {
      return `${executablePath.slice(0, executablePath.length - extension.length)}${suffix}`;
    }
  }
  return `${executablePath}${suffix}`;
}

export interface NativeBuildOptions extends ToolchainDiscoveryOptions {
  readonly cachedRunKeyPath?: string;
  readonly cacheMode: CacheMode;
  readonly dynamicUnit?: boolean;
  readonly embedDirectory?: string;
  readonly entryPath: string;
  readonly initialSharedUnitPath?: string;
  readonly manifest: ProjectManifest;
  readonly outputPath: string;
  readonly release: boolean;
  readonly target: ResolvedTarget;
}

export interface NativeBuildResult {
  readonly cacheKey?: string;
  readonly outputPath: string;
  readonly sourceMap?: string;
}

async function bundleAndCompileApplication(
  entryPath: string,
  manifest: ProjectManifest,
  target: ResolvedTarget,
  release: boolean,
  dynamicUnit: boolean,
  cacheMode: CacheMode,
  embeddedArchivePath?: string,
  embeddedSourcemapPath?: string,
): Promise<CompileResult> {
  const primarySlice = target.slices[0];
  if (primarySlice === undefined) {
    throw new Error("Resolved target has no architecture slices");
  }
  const project = createProjectDirectories(manifest.projectRoot);
  const bundler = createBundler({
    project,
    shouldUseCache: cacheMode !== "disabled",
  });
  const appBundle = await bundler.bundleApplication({
    entryPath,
    minify: release,
    sourceMap: true,
    targetTriple: primarySlice.clangTriple,
    targetArchitecture: primarySlice.architecture,
    targetOperatingSystem: primarySlice.platform,
    isRelease: release,
  });
  const compiler = createCompiler({
    projectID: manifest.projectID,
    release,
    dynamicUnit,
    ...(embeddedArchivePath === undefined ? {} : { embeddedArchivePath }),
    ...(embeddedSourcemapPath === undefined ? {} : { embeddedSourcemapPath }),
  });
  return await compiler.compile(appBundle);
}

async function writeEmbeddedArchive(
  embedDirectory: string,
  stagingDirectory: string,
): Promise<{ readonly archiveHash: string; readonly archivePath: string }> {
  const archiveBytes = await packDirectory(embedDirectory);
  const archiveHash = digestSync(DIGEST_ALGORITHMS.sha256, archiveBytes).toHex();
  const archivePath = join(stagingDirectory, "embedded.vfsar");
  await writeBytes(archivePath, archiveBytes);
  return { archiveHash, archivePath };
}

async function writePackagedBinary(
  linkedPath: string,
  outputPath: string,
  platform: ResolvedTarget["platform"],
): Promise<void> {
  await ensureDirectory(dirname(outputPath));
  if (platform === TARGET_PLATFORMS.linux) {
    await createLinuxPackager().package({
      executablePath: linkedPath,
      outputPath,
    });
  } else {
    await writeBytes(outputPath, await readBytes(linkedPath));
  }
}

export async function buildNativeBinary(options: NativeBuildOptions): Promise<NativeBuildResult> {
  const project = createProjectDirectories(options.manifest.projectRoot);
  const cacheRoot = project.cache.root;
  if (options.cacheMode === "rebuild" && (await exists(cacheRoot))) {
    await remove(cacheRoot, { recursive: true });
  }

  await using staging = await createTemporaryDirectory({ prefix: "ttunlov-build-" });
  const stagingDirectory = staging.path;
  let embeddedArchivePath: string | undefined;
  let embeddedArchiveHash = "";
  if (options.embedDirectory !== undefined) {
    const archive = await writeEmbeddedArchive(options.embedDirectory, stagingDirectory);
    embeddedArchiveHash = archive.archiveHash;
    embeddedArchivePath = archive.archivePath;
  }

  const isDynamicUnit = options.dynamicUnit === true;
  const embeddedSourcemapPath = options.release
    ? undefined
    : join(stagingDirectory, "embedded.js.map");
  const compiled = await bundleAndCompileApplication(
    options.entryPath,
    options.manifest,
    options.target,
    options.release,
    isDynamicUnit,
    options.cacheMode,
    embeddedArchivePath,
    embeddedSourcemapPath,
  );

  const toolchain = createToolchain({
    target: options.target,
    ...(options.templates === undefined ? {} : { templates: options.templates }),
    ...(options.toolchainDirectories === undefined
      ? {}
      : { toolchainDirectories: options.toolchainDirectories }),
  });
  const linker = createLinker({
    toolchain,
    release: options.release,
    cache: project.cache,
    shouldUseCache: options.cacheMode !== "disabled",
  });

  const rawLinkedPath = join(stagingDirectory, "linked.bin");
  const linkTask = linker.link({
    code: compiled.code,
    appConfigC: compiled.appConfigC,
    dynamicUnit: isDynamicUnit,
    needsToolchainBridge: compiled.needsToolchainBridge,
    outputPath: rawLinkedPath,
    stagingPrefixToNormalize: stagingDirectory,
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
    options.cacheMode === "enabled" &&
    options.cachedRunKeyPath !== undefined &&
    (await exists(options.outputPath)) &&
    (await exists(options.cachedRunKeyPath)) &&
    (await readText(options.cachedRunKeyPath)).trim() === linked.cacheKey
  ) {
    return {
      outputPath: options.outputPath,
      cacheKey: linked.cacheKey,
      ...(compiled.sourceMap === undefined ? {} : { sourceMap: compiled.sourceMap }),
    };
  }

  await writePackagedBinary(linked.outputPath, options.outputPath, options.target.platform);

  if (options.cacheMode !== "disabled" && options.cachedRunKeyPath !== undefined) {
    await ensureDirectory(dirname(options.cachedRunKeyPath));
    await writeText(options.cachedRunKeyPath, `${linked.cacheKey}\n`);
  }

  return {
    outputPath: options.outputPath,
    cacheKey: linked.cacheKey,
    ...(compiled.sourceMap === undefined ? {} : { sourceMap: compiled.sourceMap }),
  };
}
