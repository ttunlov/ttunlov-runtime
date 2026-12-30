/**
 * `ttunlov:toolchain/linking`: Compiles ahead-of-time C units and links
 * standalone native executables or hot-reload shared units.
 */

import type {
  ResolvedTarget,
  TargetArchitecture,
  TargetPlatform,
  Toolchain,
  ToolchainPaths,
} from "ttunlov:toolchain/targeting";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import {
  copyFile,
  createTemporaryDirectory,
  ensureDirectory,
  exists,
  readText,
  writeText,
} from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { isApplePlatform, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { dirname, join } from "ttunlov:platform/path";
import { assertOptionalNonEmptyString } from "ttunlov:toolchain/_internal";
import { createToolchain, TargetError } from "ttunlov:toolchain/targeting";

/**
 * Target operating system supported by `createLinker()`.
 *
 * @example
 * ```ts
 * import type { LinkTargetPlatform } from "ttunlov:toolchain/linking";
 *
 * const platform: LinkTargetPlatform = "linux";
 * console.log(platform);
 * ```
 */
export type LinkTargetPlatform = TargetPlatform;

/**
 * Target CPU architecture supported by `createLinker()`.
 *
 * @example
 * ```ts
 * import type { LinkTargetArchitecture } from "ttunlov:toolchain/linking";
 *
 * const architecture: LinkTargetArchitecture = "x86-64";
 * console.log(architecture);
 * ```
 */
export type LinkTargetArchitecture = TargetArchitecture;

/**
 * Options for constructing a `LinkError`.
 *
 * @example
 * ```ts
 * import type { LinkErrorOptions } from "ttunlov:toolchain/linking";
 * import { LinkError } from "ttunlov:toolchain/linking";
 *
 * const options: LinkErrorOptions = { code: "ToolFailed" };
 * throw new LinkError("Linking failed", options);
 * ```
 */
export interface LinkErrorOptions extends ErrorOptions {
  /** Machine-readable error category (for example `"ToolchainError"` or `"LinkFailed"`). */
  readonly code?: string;
}

/**
 * Thrown or rejected when toolchain discovery, C compilation, or native linking fails.
 *
 * @example
 * ```ts
 * import { createLinker, LinkError } from "ttunlov:toolchain/linking";
 *
 * const linker = createLinker();
 * try {
 *   await linker.link({ appConfigC: "", code: "", outputPath: "dist/app" });
 * } catch (error: unknown) {
 *   if (error instanceof LinkError) {
 *     console.error(error.code, error.message);
 *   }
 * }
 * ```
 */
export class LinkError extends Error {
  /** Machine-readable error category, when reported by the linker. */
  readonly code: string | undefined;

  constructor(message?: string, options?: LinkErrorOptions) {
    super(message, options);
    this.name = "LinkError";
    this.code = options?.code;
  }
}

/**
 * Configuration options for `createLinker()`.
 *
 * @example
 * ```ts
 * import type { LinkerOptions } from "ttunlov:toolchain/linking";
 * import { createLinker } from "ttunlov:toolchain/linking";
 *
 * const options: LinkerOptions = {
 *   release: true,
 *   cacheDirectory: ".ttunlov/cache/link",
 * };
 * const linker = createLinker(options);
 * console.log(linker.targetPlatform, linker.targetArchitecture);
 * ```
 */
export interface LinkerOptions {
  /** Optional cache root directory for object files and linked binaries (omit to disable caching). */
  readonly cacheDirectory?: string;
  /**
   * Release mode enables size optimization, identical code folding, and symbol stripping.
   *
   * @default `false`
   */
  readonly release?: boolean;
  /**
   * Target CPU architecture.
   *
   * @default current host architecture
   */
  readonly targetArchitecture?: LinkTargetArchitecture;
  /**
   * Target operating system.
   *
   * @default current host operating system
   */
  readonly targetPlatform?: LinkTargetPlatform;
  /**
   * Optional export template directory override.
   *
   * @default CLI cache directory
   */
  readonly templateDirectory?: string;
  /** Optional reusable `Toolchain` handle (takes precedence over target and directory overrides). */
  readonly toolchain?: Toolchain;
  /**
   * Optional bundled toolchain root directory override.
   *
   * @default executable parent directory
   */
  readonly toolchainDirectory?: string;
}

/**
 * Compiled application artifacts passed to `Linker.link()`.
 *
 * @example
 * ```ts
 * import type { LinkInput } from "ttunlov:toolchain/linking";
 *
 * const input: LinkInput = {
 *   appConfigC: "",
 *   code: 'console.log("hello");',
 *   outputPath: "dist/app",
 * };
 * console.log(input.outputPath);
 * ```
 */
export interface LinkInput {
  /** Generated `app_config.c` bootstrap table source text. */
  readonly appConfigC: string;
  /** Optional extra cache key components (such as embedded archive hashes). */
  readonly cacheKeyExtras?: readonly string[];
  /** Lowered application JavaScript payload ready for ahead-of-time C emission. */
  readonly code: string;
  /** When `true`, links a dynamic dev host without `app_unit.o` (`--hot-reload`). */
  readonly dynamicUnit?: boolean;
  /** Whether the application references `ttunlov:toolchain/*` and requires `libtoolchain_bridge.a`. */
  readonly needsToolchainBridge?: boolean;
  /** Destination path for the linked native executable. */
  readonly outputPath: string;
  /** Optional shifted source map included in the deterministic cache key. */
  readonly sourceMap?: string;
  /** Optional temporary staging prefix normalized out of `appConfigC` when computing cache keys. */
  readonly stagingPrefixToNormalize?: string;
}

/**
 * Outcome returned by `Linker.link()`.
 *
 * @example
 * ```ts
 * import type { LinkResult } from "ttunlov:toolchain/linking";
 * import { createLinker } from "ttunlov:toolchain/linking";
 *
 * const linker = createLinker();
 * const result: LinkResult = await linker.link({
 *   appConfigC: "",
 *   code: 'console.log("hello");',
 *   outputPath: "dist/app",
 * });
 * console.log(result.outputPath, result.cacheKey);
 * ```
 */
export interface LinkResult {
  /** Deterministic SHA-256 cache key computed for this link invocation. */
  readonly cacheKey: string;
  /** Path to the linked native executable. */
  readonly outputPath: string;
}

/**
 * Input passed to `Linker.linkSharedUnit()` for `--hot-reload` dynamic units.
 *
 * @example
 * ```ts
 * import type { SharedUnitLinkInput } from "ttunlov:toolchain/linking";
 *
 * const input: SharedUnitLinkInput = {
 *   code: 'console.log("reloaded");',
 *   outputPath: "build/unit.so",
 * };
 * console.log(input.outputPath);
 * ```
 */
export interface SharedUnitLinkInput {
  /** Lowered application JavaScript payload for the hot-reload unit. */
  readonly code: string;
  /** Destination path for the compiled `.so` / `.dylib` shared library. */
  readonly outputPath: string;
}

/**
 * Reusable native AOT linker bound to a target platform, architecture, and toolchain.
 *
 * @example
 * ```ts
 * import type { Linker } from "ttunlov:toolchain/linking";
 * import { createLinker } from "ttunlov:toolchain/linking";
 *
 * const linker: Linker = createLinker({ release: false });
 * const result = await linker.link({
 *   appConfigC: "",
 *   code: 'console.log("hello");',
 *   outputPath: "dist/app",
 * });
 * console.log(result.outputPath);
 * ```
 */
export interface Linker {
  /** Whether this linker builds stripped release binaries. */
  readonly release: boolean;
  /** Resolved target CPU architecture. */
  readonly targetArchitecture: LinkTargetArchitecture;
  /** Resolved target operating system. */
  readonly targetPlatform: LinkTargetPlatform;
  /**
   * Compiles object files and links a standalone native executable.
   *
   * @param input Compiled application artifacts and destination path.
   * @returns Link result with the output path and deterministic cache key.
   */
  link(input: LinkInput): Promise<LinkResult>;
  /**
   * Compiles a position-independent unit into a hot-reload shared library.
   *
   * @param input Hot-reload unit JavaScript payload and destination path.
   * @returns Path to the compiled shared library.
   */
  linkSharedUnit(input: SharedUnitLinkInput): Promise<string>;
}

interface ResolvedLinkerContext {
  readonly release: boolean;
  readonly target: ResolvedTarget;
  readonly toolchain: ToolchainPaths;
}

interface CObjectCompileOptions {
  readonly emitSections: boolean;
  readonly outputObjectPath: string;
  readonly positionIndependent: boolean;
  readonly sourceCPath: string;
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

const RELEASE_CLANG_FLAGS = [
  "-Oz",
  "-fno-asynchronous-unwind-tables",
  "-fno-unwind-tables",
  "-fvisibility=hidden",
  "-fno-ident",
] as const;

const LINUX_RELEASE_LINKER_FLAGS = [
  "--icf=all",
  "--exclude-libs=ALL",
  "-O2",
  "--build-id=none",
  "-z",
  "noseparate-code",
  "--strip-all",
] as const;

function wrapTargetError(error: unknown): never {
  if (error instanceof TargetError) {
    throw new LinkError(error.message, {
      ...(error.code === undefined ? {} : { code: error.code }),
      cause: error,
    });
  }
  throw error;
}

async function runCheckedTool(
  command: string,
  args: readonly string[],
  label: string,
): Promise<void> {
  const result = await exec(command, { arguments: [...args] });
  if (!result.success) {
    const details = `${result.stdoutText()}${result.stderrText()}`.trim();
    throw new LinkError(
      `${label} failed with exit code ${String(result.code ?? -1)}:\n${details}`,
      { code: "ToolFailed" },
    );
  }
}

async function compileCObject(
  context: ResolvedLinkerContext,
  options: CObjectCompileOptions,
): Promise<void> {
  const args = [
    `--target=${context.target.primaryTriple}`,
    "-nostdinc",
    "-isystem",
    context.toolchain.clangBuiltinInclude,
    "-I",
    join(context.toolchain.templateDirectory, "include"),
    "-DNDEBUG",
    ...(options.emitSections ? ["-ffunction-sections", "-fdata-sections"] : []),
    ...(options.positionIndependent ? ["-fPIC"] : []),
    ...(context.release ? RELEASE_CLANG_FLAGS : ["-O0"]),
    "-c",
    options.sourceCPath,
    "-o",
    options.outputObjectPath,
  ];
  await runCheckedTool(context.toolchain.clangBinary, args, "clang");
}

async function emitHermesUnitObject(
  context: ResolvedLinkerContext,
  stagingDirectory: string,
  code: string,
  positionIndependent: boolean,
): Promise<string> {
  const bundleJSPath = join(stagingDirectory, "bundle.js");
  const appUnitCPath = join(stagingDirectory, "app_unit.c");
  const appUnitOPath = join(stagingDirectory, "app_unit.o");
  await writeText(bundleJSPath, code);
  await runCheckedTool(
    context.toolchain.shermesBinary,
    [
      context.release ? "-O" : "-O0",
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
  await compileCObject(context, {
    sourceCPath: appUnitCPath,
    outputObjectPath: appUnitOPath,
    positionIndependent,
    emitSections: context.release,
  });
  return appUnitOPath;
}

async function resolveLinuxDynamicLinker(
  templateDirectory: string,
  architecture: LinkTargetArchitecture,
): Promise<string> {
  const linkerMetadataPath = join(templateDirectory, "dynamic-linker.txt");
  if (await exists(linkerMetadataPath)) {
    const trimmed = (await readText(linkerMetadataPath)).trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return LINUX_DYNAMIC_LINKERS[architecture] ?? "/lib64/ld-linux-x86-64.so.2";
}

async function invokeLinkerExecutable(
  context: ResolvedLinkerContext,
  options: {
    readonly appConfigOPath: string;
    readonly appUnitOPath: string | null;
    readonly isDynamicHost: boolean;
    readonly needsToolchainBridge: boolean;
    readonly outputPath: string;
  },
): Promise<void> {
  const libraryDirectory = join(context.toolchain.templateDirectory, "lib");
  const isLinux = context.target.platform === OPERATING_SYSTEM.linux;
  const isApple = isApplePlatform(context.target.platform);

  const args: string[] = isLinux
    ? [
        `--dynamic-linker=${await resolveLinuxDynamicLinker(context.toolchain.templateDirectory, context.target.architecture)}`,
        "--eh-frame-hdr",
        ...(options.isDynamicHost ? ["--export-dynamic"] : []),
        "--gc-sections",
        ...(context.release && !options.isDynamicHost ? LINUX_RELEASE_LINKER_FLAGS : []),
      ]
    : isApple
      ? ["-dead_strip", ...(context.release ? ["-S"] : [])]
      : ["--gc-sections", ...(context.release ? ["--icf=all", "--strip-all"] : [])];

  args.push(
    "-o",
    options.outputPath,
    ...(isLinux ? [join(libraryDirectory, "crt1.o"), join(libraryDirectory, "crti.o")] : []),
    ...(options.appUnitOPath === null ? [] : [options.appUnitOPath]),
    options.appConfigOPath,
  );

  const selectedArchives = options.needsToolchainBridge
    ? TEMPLATE_ARCHIVES
    : TEMPLATE_ARCHIVES.filter((archive) => archive !== "libtoolchain_bridge.a");
  const archivePresence = await Promise.all(
    selectedArchives.map(async (archive) => {
      const archivePath = join(libraryDirectory, archive);
      return { archive, archivePath, isPresent: await exists(archivePath) };
    }),
  );

  if (!isApple) {
    args.push("--start-group");
  }
  for (const { archive, archivePath, isPresent } of archivePresence) {
    if (!isPresent) {
      continue;
    }
    if (options.isDynamicHost && isLinux && archive === "libhermes_lean.a") {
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
    args.push(
      ...(context.release ? ["--as-needed"] : []),
      "-lc",
      "-lm",
      "-ldl",
      "-lpthread",
      ...((await exists(join(libraryDirectory, "librt.so"))) ? ["-lrt"] : []),
      join(libraryDirectory, "crtn.o"),
    );
  }

  await runCheckedTool(context.toolchain.lldBinary, args, "lld");
}

async function compileLinkObjects(
  context: ResolvedLinkerContext,
  input: LinkInput,
  stagingDirectory: string,
  cacheEntryDirectory: string | undefined,
): Promise<{ readonly appConfigOPath: string; readonly appUnitOPath: string | null }> {
  const compileConfigObject = async (): Promise<string> => {
    const appConfigCPath =
      cacheEntryDirectory === undefined
        ? join(stagingDirectory, "app_config.c")
        : join(cacheEntryDirectory, "app_config.c");
    await ensureDirectory(dirname(appConfigCPath));
    await writeText(appConfigCPath, input.appConfigC);
    const appConfigOPath = join(stagingDirectory, "app_config.o");
    await compileCObject(context, {
      sourceCPath: appConfigCPath,
      outputObjectPath: appConfigOPath,
      positionIndependent: false,
      emitSections: true,
    });
    return appConfigOPath;
  };

  const [appConfigOPath, appUnitOPath] = await Promise.all([
    compileConfigObject(),
    input.dynamicUnit === true
      ? Promise.resolve(null)
      : emitHermesUnitObject(context, stagingDirectory, input.code, false),
  ]);
  return { appConfigOPath, appUnitOPath };
}

function computeLinkCacheKey(
  target: ResolvedTarget,
  release: boolean,
  input: LinkInput,
  isDynamicUnit: boolean,
  needsToolchainBridge: boolean,
): string {
  const normalizedAppConfigC =
    input.stagingPrefixToNormalize === undefined
      ? input.appConfigC
      : input.appConfigC.replaceAll(input.stagingPrefixToNormalize, "<staging>");
  return digestSync(
    DIGEST_ALGORITHMS.sha256,
    [
      input.code,
      normalizedAppConfigC,
      input.sourceMap ?? "",
      target.platform,
      target.architecture,
      String(release),
      String(isDynamicUnit),
      String(needsToolchainBridge),
      ...(input.cacheKeyExtras ?? []),
    ].join("\0"),
  ).toHex();
}

/**
 * Creates a reusable native AOT `Linker` bound to a target platform,
 * architecture, and bundled toolchain/template directories.
 *
 * @param options Target platform/architecture, release mode, cache directory, and toolchain overrides.
 * @returns Read-only `Linker` handle with cached toolchain discovery.
 * @supports native
 *
 * @example
 * ```ts
 * import { createLinker } from "ttunlov:toolchain/linking";
 *
 * const linker = createLinker({ release: true });
 * const result = await linker.link({
 *   appConfigC: "",
 *   code: 'console.log("ok");',
 *   outputPath: "dist/app",
 * });
 * console.log(result.outputPath);
 * ```
 */
export function createLinker(options?: LinkerOptions): Linker {
  assertOptionalNonEmptyString(options?.cacheDirectory, "options.cacheDirectory");
  assertOptionalNonEmptyString(options?.templateDirectory, "options.templateDirectory");
  assertOptionalNonEmptyString(options?.toolchainDirectory, "options.toolchainDirectory");

  let toolchainHandle: Toolchain;
  try {
    toolchainHandle =
      options?.toolchain ??
      createToolchain({
        ...(options?.targetPlatform === undefined
          ? {}
          : { targetPlatform: options.targetPlatform }),
        ...(options?.targetArchitecture === undefined
          ? {}
          : { targetArchitecture: options.targetArchitecture }),
        ...(options?.templateDirectory === undefined
          ? {}
          : { templateDirectory: options.templateDirectory }),
        ...(options?.toolchainDirectory === undefined
          ? {}
          : { toolchainDirectory: options.toolchainDirectory }),
      });
  } catch (error: unknown) {
    wrapTargetError(error);
  }

  const target = toolchainHandle.target;
  const release = options?.release ?? false;
  const cacheDirectory = options?.cacheDirectory;

  const getContext = async (): Promise<ResolvedLinkerContext> => {
    try {
      return { target, release, toolchain: await toolchainHandle.discover() };
    } catch (error: unknown) {
      wrapTargetError(error);
    }
  };

  return {
    release,
    targetArchitecture: target.architecture,
    targetPlatform: target.platform,

    async link(input: LinkInput): Promise<LinkResult> {
      const isDynamicUnit = input.dynamicUnit === true;
      const needsToolchainBridge = input.needsToolchainBridge ?? true;
      const cacheKey = computeLinkCacheKey(
        target,
        release,
        input,
        isDynamicUnit,
        needsToolchainBridge,
      );

      const cacheEntryDirectory =
        cacheDirectory === undefined ? undefined : join(cacheDirectory, cacheKey);
      const cachedLinkedBinaryPath =
        cacheEntryDirectory === undefined
          ? undefined
          : join(cacheEntryDirectory, "bin", `${target.platform}-${target.architecture}`);

      if (cachedLinkedBinaryPath !== undefined && (await exists(cachedLinkedBinaryPath))) {
        await ensureDirectory(dirname(input.outputPath));
        await copyFile(cachedLinkedBinaryPath, input.outputPath);
        return { cacheKey, outputPath: input.outputPath };
      }

      const context = await getContext();
      await using staging = await createTemporaryDirectory({ prefix: "ttunlov-link-" });
      const { appConfigOPath, appUnitOPath } = await compileLinkObjects(
        context,
        input,
        staging.path,
        cacheEntryDirectory,
      );

      await ensureDirectory(dirname(input.outputPath));
      await invokeLinkerExecutable(context, {
        isDynamicHost: isDynamicUnit,
        needsToolchainBridge,
        appUnitOPath,
        appConfigOPath,
        outputPath: input.outputPath,
      });
      if (cachedLinkedBinaryPath !== undefined) {
        await ensureDirectory(dirname(cachedLinkedBinaryPath));
        await copyFile(input.outputPath, cachedLinkedBinaryPath);
      }

      return { cacheKey, outputPath: input.outputPath };
    },

    async linkSharedUnit(input: SharedUnitLinkInput): Promise<string> {
      const context = await getContext();
      await using staging = await createTemporaryDirectory({ prefix: "ttunlov-hot-unit-" });
      const appUnitOPath = await emitHermesUnitObject(
        { ...context, release: false },
        staging.path,
        input.code,
        true,
      );
      await ensureDirectory(dirname(input.outputPath));
      const linkArgs = isApplePlatform(target.platform)
        ? ["-dylib", "-undefined", "dynamic_lookup", "-o", input.outputPath, appUnitOPath]
        : ["-shared", "--allow-shlib-undefined", "-o", input.outputPath, appUnitOPath];
      await runCheckedTool(context.toolchain.lldBinary, linkArgs, "lld");
      return input.outputPath;
    },
  };
}
