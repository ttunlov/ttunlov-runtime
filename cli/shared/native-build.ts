import type { VFSARInputEntry } from "ttunlov:archives/vfsar";
import type { CompileResult } from "ttunlov:toolchain/compiling";
import type { TypeDiagnostic } from "ttunlov:toolchain/typechecking";
import { pack } from "ttunlov:archives/vfsar";
import { flag, stringOption } from "ttunlov:cli/command";
import {
  copyFile,
  createTemporaryDirectory,
  exists,
  readBytes,
  readText,
  realPath,
  remove,
  walkDirectory,
  writeBytes,
  writeText,
} from "ttunlov:io/filesystem";
import type { SpawnOptions } from "ttunlov:io/shell";
import { exec, spawn } from "ttunlov:io/shell";
import { join, relative } from "ttunlov:platform/path";
import { exit } from "ttunlov:runtime/lifecycle";
import type { Logger } from "ttunlov:io/logger";
import { createStyler } from "ttunlov:text/ansi";
import { createBundler } from "ttunlov:toolchain/bundling";
import { createCompiler } from "ttunlov:toolchain/compiling";
import { createLinuxPackager } from "ttunlov:toolchain/packaging";

import type { ProjectManifest } from "./manifest.ts";
import type { ResolvedTarget, ToolchainDiscoveryOptions, ToolchainPaths } from "./targets.ts";
import { ensureDirectory, ensureParentDirectory } from "./files.ts";
import { discoverToolchainPaths, isApplePlatform, TARGET_PLATFORMS } from "./targets.ts";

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

export function reportTypeDiagnostics(
  diagnostics: readonly TypeDiagnostic[],
  logger: Logger,
): never {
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

export interface NativeBuildOptions {
  readonly cachedRunBinaryPath?: string;
  readonly cachedRunKeyPath?: string;
  readonly cacheMode: CacheMode;
  readonly dynamicUnit?: boolean;
  readonly embedDirectory?: string;
  readonly entryPath: string;
  readonly manifest: ProjectManifest;
  readonly outputPath: string;
  readonly release: boolean;
  readonly target: ResolvedTarget;
  readonly templateDirectory?: string;
  readonly toolchainDirectory?: string;
}

export interface NativeBuildResult {
  readonly cacheKey?: string;
  readonly outputPath: string;
  readonly sourceMap?: string;
}

const LINUX_DYNAMIC_LINKERS: Readonly<Record<string, string>> = {
  arm64: "/lib/ld-linux-aarch64.so.1",
  arm32: "/lib/ld-linux-armhf.so.3",
  x86: "/lib/ld-linux.so.2",
};

const TEMPLATE_ARCHIVES = [
  "libhost_runtime.a",
  "libtoolchain_bridge.a",
  "libhermes_bridge.a",
  "libhermes_lean.a",
  "libc++.a",
  "libc++abi.a",
  "libunwind.a",
  "libclang_rt.builtins.a",
] as const;

async function runCheckedTool(
  command: string,
  args: readonly string[],
  label: string,
): Promise<void> {
  const result = await exec(command, { arguments: [...args] });
  if (!result.success) {
    const details = `${result.stdoutText()}${result.stderrText()}`.trim();
    throw new Error(`${label} failed with exit code ${String(result.code ?? -1)}:\n${details}`);
  }
}

export async function sha256Hex(content: string | Uint8Array): Promise<string> {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return digest.toHex();
}

async function collectArchiveEntries(rootDirectory: string): Promise<VFSARInputEntry[]> {
  const entries: VFSARInputEntry[] = [];
  for await (const entry of walkDirectory(rootDirectory, {
    followSymlinks: true,
    includeDirectories: true,
  })) {
    const archivePath = relative(rootDirectory, entry.path).replaceAll("\\", "/");
    if (entry.kind === "directory") {
      entries.push({ kind: "directory", path: archivePath });
    } else if (entry.kind === "file") {
      entries.push({ kind: "file", path: archivePath, content: await readBytes(entry.path) });
    }
  }
  return entries;
}

async function bundleAndCompileApplication(
  entryPath: string,
  manifest: ProjectManifest,
  target: ResolvedTarget,
  triple: string,
  release: boolean,
  dynamicUnit: boolean,
  cacheMode: CacheMode,
  embeddedArchivePath?: string,
): Promise<CompileResult> {
  const bundler = createBundler({
    projectRoot: manifest.projectRoot,
    ...(cacheMode === "disabled"
      ? {}
      : { cacheDirectory: join(manifest.projectRoot, ".ttunlov", "cache", "bundler") }),
  });
  const concreteArchitecture =
    target.architecture === "universal"
      ? triple.startsWith("aarch64-")
        ? "arm64"
        : triple.startsWith("armv7")
          ? "arm32"
          : triple.startsWith("i686-")
            ? "x86"
            : "x86-64"
      : target.architecture;
  const appBundle = await bundler.bundleApplication({
    entryPath,
    minify: release,
    sourceMap: true,
    targetTriple: triple,
    targetArchitecture: concreteArchitecture,
    targetOperatingSystem: target.platform,
    isRelease: release,
  });
  const compiler = createCompiler({
    projectID: manifest.projectID,
    release,
    dynamicUnit,
    ...(embeddedArchivePath === undefined ? {} : { embeddedArchivePath }),
  });
  return await compiler.compile(appBundle);
}

async function compileCObject(
  toolchain: ToolchainPaths,
  triple: string,
  release: boolean,
  sourceCPath: string,
  objectOPath: string,
  positionIndependent: boolean,
): Promise<void> {
  const args = [
    `--target=${triple}`,
    "-nostdinc",
    "-isystem",
    toolchain.clangBuiltinInclude,
    "-I",
    join(toolchain.templateDirectory, "include"),
    "-ffunction-sections",
    "-fdata-sections",
    "-DNDEBUG",
    ...(release
      ? [
          "-Oz",
          "-fno-asynchronous-unwind-tables",
          "-fno-unwind-tables",
          "-fvisibility=hidden",
          "-fno-ident",
        ]
      : ["-O0"]),
    "-c",
    sourceCPath,
    "-o",
    objectOPath,
    ...(positionIndependent ? ["-fPIC"] : []),
  ];
  await runCheckedTool(toolchain.clangBinary, args, "clang");
}

async function emitHermesUnitObject(
  toolchain: ToolchainPaths,
  triple: string,
  stagingDirectory: string,
  code: string,
  release: boolean,
  positionIndependent: boolean,
): Promise<string> {
  const bundleJSPath = join(stagingDirectory, "bundle.js");
  const appUnitCPath = join(stagingDirectory, "app_unit.c");
  const appUnitOPath = join(stagingDirectory, "app_unit.o");
  await writeText(bundleJSPath, code);
  await runCheckedTool(
    toolchain.shermesBinary,
    [
      release ? "-O" : "-O0",
      "-lean",
      "-emit-c",
      "-exported-unit=app_unit",
      "-g1",
      "-o",
      appUnitCPath,
      bundleJSPath,
    ],
    "shermes",
  );
  await compileCObject(toolchain, triple, release, appUnitCPath, appUnitOPath, positionIndependent);
  return appUnitOPath;
}

async function writeEmbeddedArchive(
  embedDirectory: string,
  stagingDirectory: string,
): Promise<{ readonly archiveHash: string; readonly archivePath: string }> {
  const canonicalEmbed = await realPath(embedDirectory);
  const entries = await collectArchiveEntries(canonicalEmbed);
  const archiveBytes = await pack(entries);
  const archiveHash = await sha256Hex(archiveBytes);
  const archivePath = join(stagingDirectory, "embedded.vfsar");
  await writeBytes(archivePath, archiveBytes);
  return { archiveHash, archivePath };
}

async function tryReuseCachedRunBinary(
  options: NativeBuildOptions,
  cacheKey: string,
  sourceMap?: string,
): Promise<NativeBuildResult | undefined> {
  if (
    options.cacheMode !== "enabled" ||
    options.cachedRunBinaryPath === undefined ||
    options.cachedRunKeyPath === undefined ||
    !(await exists(options.cachedRunBinaryPath)) ||
    !(await exists(options.cachedRunKeyPath))
  ) {
    return undefined;
  }
  const storedKey = (await readText(options.cachedRunKeyPath)).trim();
  if (storedKey !== cacheKey) {
    return undefined;
  }
  return {
    outputPath: options.cachedRunBinaryPath,
    cacheKey,
    ...(sourceMap === undefined ? {} : { sourceMap }),
  };
}

async function compileApplicationObjects(
  toolchain: ToolchainPaths,
  triple: string,
  options: NativeBuildOptions,
  compiled: CompileResult,
  cacheEntryDirectory: string | undefined,
  stagingDirectory: string,
): Promise<{ readonly appConfigOPath: string; readonly appUnitOPath: string | null }> {
  const targetObjectDirectory =
    cacheEntryDirectory === undefined
      ? undefined
      : join(
          cacheEntryDirectory,
          "obj",
          `${options.target.platform}-${options.target.architecture}`,
        );
  if (targetObjectDirectory !== undefined) {
    await ensureDirectory(targetObjectDirectory);
  }

  const appConfigCPath =
    cacheEntryDirectory === undefined
      ? join(stagingDirectory, "app_config.c")
      : join(cacheEntryDirectory, "app_config.c");
  await writeText(appConfigCPath, compiled.appConfigC);

  const cachedAppConfigO =
    targetObjectDirectory === undefined ? undefined : join(targetObjectDirectory, "app_config.o");
  const appConfigOPath = cachedAppConfigO ?? join(stagingDirectory, "app_config.o");
  if (
    options.cacheMode !== "enabled" ||
    cachedAppConfigO === undefined ||
    !(await exists(cachedAppConfigO))
  ) {
    await compileCObject(toolchain, triple, options.release, appConfigCPath, appConfigOPath, false);
  }

  if (options.dynamicUnit === true) {
    return { appConfigOPath, appUnitOPath: null };
  }

  const cachedAppUnitO =
    targetObjectDirectory === undefined ? undefined : join(targetObjectDirectory, "app_unit.o");
  if (
    options.cacheMode === "enabled" &&
    cachedAppUnitO !== undefined &&
    (await exists(cachedAppUnitO))
  ) {
    return { appConfigOPath, appUnitOPath: cachedAppUnitO };
  }

  const builtUnitO = await emitHermesUnitObject(
    toolchain,
    triple,
    stagingDirectory,
    compiled.code,
    options.release,
    false,
  );
  if (cachedAppUnitO !== undefined) {
    await copyFile(builtUnitO, cachedAppUnitO);
    return { appConfigOPath, appUnitOPath: cachedAppUnitO };
  }
  return { appConfigOPath, appUnitOPath: builtUnitO };
}

export async function buildNativeBinary(options: NativeBuildOptions): Promise<NativeBuildResult> {
  const triple = options.target.clangTriples[0];
  if (triple === undefined) {
    throw new Error("Resolved target has no Clang triple");
  }

  const cacheRoot = join(options.manifest.projectRoot, ".ttunlov", "cache");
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
  const compiled = await bundleAndCompileApplication(
    options.entryPath,
    options.manifest,
    options.target,
    triple,
    options.release,
    isDynamicUnit,
    options.cacheMode,
    embeddedArchivePath,
  );

  const cacheKey = await sha256Hex(
    [
      compiled.code,
      compiled.appConfigC,
      options.target.platform,
      options.target.architecture,
      String(options.release),
      String(isDynamicUnit),
      embeddedArchiveHash,
    ].join("\0"),
  );

  const cachedResult = await tryReuseCachedRunBinary(options, cacheKey, compiled.sourceMap);
  if (cachedResult !== undefined) {
    return cachedResult;
  }

  const toolchain = await discoverToolchainPaths(options.target, {
    ...(options.templateDirectory === undefined
      ? {}
      : { templateDirectory: options.templateDirectory }),
    ...(options.toolchainDirectory === undefined
      ? {}
      : { toolchainDirectory: options.toolchainDirectory }),
  });
  const cacheEntryDirectory =
    options.cacheMode === "disabled" ? undefined : join(cacheRoot, cacheKey);
  const { appConfigOPath, appUnitOPath } = await compileApplicationObjects(
    toolchain,
    triple,
    options,
    compiled,
    cacheEntryDirectory,
    stagingDirectory,
  );

  const rawLinkedPath = join(stagingDirectory, "linked.bin");
  await linkNativeBinary(
    toolchain,
    options.target,
    options.release,
    isDynamicUnit,
    appUnitOPath,
    appConfigOPath,
    rawLinkedPath,
  );

  await ensureParentDirectory(options.outputPath);
  if (options.target.platform === TARGET_PLATFORMS.linux) {
    await createLinuxPackager().package({
      executablePath: rawLinkedPath,
      outputPath: options.outputPath,
    });
  } else {
    await writeBytes(options.outputPath, await readBytes(rawLinkedPath));
  }

  if (options.cacheMode !== "disabled" && options.cachedRunKeyPath !== undefined) {
    await ensureParentDirectory(options.cachedRunKeyPath);
    await writeText(options.cachedRunKeyPath, `${cacheKey}\n`);
  }

  return {
    outputPath: options.outputPath,
    cacheKey,
    ...(compiled.sourceMap === undefined ? {} : { sourceMap: compiled.sourceMap }),
  };
}

export async function buildHotReloadUnit(
  entryPath: string,
  manifest: ProjectManifest,
  target: ResolvedTarget,
  outputSharedLibraryPath: string,
  toolchainOptions?: ToolchainDiscoveryOptions,
): Promise<string | undefined> {
  const toolchain = await discoverToolchainPaths(target, toolchainOptions);
  const triple = target.clangTriples[0];
  if (triple === undefined) {
    throw new Error("Resolved target has no Clang triple");
  }

  await using staging = await createTemporaryDirectory({ prefix: "ttunlov-hot-unit-" });
  const compiled = await bundleAndCompileApplication(
    entryPath,
    manifest,
    target,
    triple,
    false,
    true,
    "enabled",
  );
  const appUnitOPath = await emitHermesUnitObject(
    toolchain,
    triple,
    staging.path,
    compiled.code,
    false,
    true,
  );
  await ensureParentDirectory(outputSharedLibraryPath);
  const linkArgs = isApplePlatform(target.platform)
    ? ["-dylib", "-undefined", "dynamic_lookup", "-o", outputSharedLibraryPath, appUnitOPath]
    : ["-shared", "--allow-shlib-undefined", "-o", outputSharedLibraryPath, appUnitOPath];
  await runCheckedTool(toolchain.lldBinary, linkArgs, "lld");
  return compiled.sourceMap;
}

async function resolveLinuxDynamicLinker(
  toolchain: ToolchainPaths,
  target: ResolvedTarget,
): Promise<string> {
  const linkerMetadataPath = join(toolchain.templateDirectory, "dynamic-linker.txt");
  if (await exists(linkerMetadataPath)) {
    const trimmed = (await readText(linkerMetadataPath)).trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return LINUX_DYNAMIC_LINKERS[target.architecture] ?? "/lib64/ld-linux-x86-64.so.2";
}

async function linkNativeBinary(
  toolchain: ToolchainPaths,
  target: ResolvedTarget,
  release: boolean,
  isDynamicHost: boolean,
  appUnitOPath: string | null,
  appConfigOPath: string,
  outputPath: string,
): Promise<void> {
  const libraryDirectory = join(toolchain.templateDirectory, "lib");
  const isLinux = target.platform === TARGET_PLATFORMS.linux;
  const isApple = isApplePlatform(target.platform);
  const args: string[] = [];

  if (isLinux) {
    args.push(
      `--dynamic-linker=${await resolveLinuxDynamicLinker(toolchain, target)}`,
      "--eh-frame-hdr",
    );
    if (isDynamicHost) {
      args.push("--export-dynamic");
    }
    args.push("--gc-sections");
    if (release && !isDynamicHost) {
      args.push(
        "--icf=all",
        "--exclude-libs=ALL",
        "-O2",
        "--build-id=none",
        "-z",
        "noseparate-code",
        "--strip-all",
      );
    }
  } else if (isApple) {
    args.push("-dead_strip", ...(release ? ["-S"] : []));
  } else {
    args.push("--gc-sections", ...(release ? ["--icf=all", "--strip-all"] : []));
  }

  args.push("-o", outputPath);
  if (isLinux) {
    args.push(join(libraryDirectory, "crt1.o"), join(libraryDirectory, "crti.o"));
  }
  if (appUnitOPath !== null) {
    args.push(appUnitOPath);
  }
  args.push(appConfigOPath);

  if (!isApple) {
    args.push("--start-group");
  }
  const archivePresence = await Promise.all(
    TEMPLATE_ARCHIVES.map(async (archive) => {
      const archivePath = join(libraryDirectory, archive);
      return { archive, archivePath, isPresent: await exists(archivePath) };
    }),
  );
  for (const { archive, archivePath, isPresent } of archivePresence) {
    if (!isPresent) {
      continue;
    }
    if (isDynamicHost && isLinux && archive === "libhermes_lean.a") {
      args.push("--whole-archive", archivePath, "--no-whole-archive");
    } else {
      args.push(archivePath);
    }
  }
  if (!isApple) {
    args.push("--end-group");
  }

  args.push("-L", libraryDirectory);
  if (isLinux) {
    if (release) {
      args.push("--as-needed");
    }
    args.push("-lc", "-lm", "-ldl", "-lpthread");
    if (await exists(join(libraryDirectory, "librt.so"))) {
      args.push("-lrt");
    }
    args.push(join(libraryDirectory, "crtn.o"));
  }

  await runCheckedTool(toolchain.lldBinary, args, "lld");
}
