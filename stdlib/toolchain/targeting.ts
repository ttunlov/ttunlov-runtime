/**
 * Resolves cross-compilation target triples,
 * concrete architecture slices, and bundled compiler toolchain paths for
 * `ttunlov:toolchain/*` modules.
 *
 * @module ttunlov:toolchain/targeting
 */

import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";
import type {
  TemplateDirectories,
  TemplateDirectory,
  ToolchainDirectories,
} from "ttunlov:toolchain/pathing";
import { readDirectory } from "ttunlov:io/filesystem";
import {
  ARCHITECTURE,
  getArchitecture,
  getOperatingSystem,
  isApplePlatform,
  OPERATING_SYSTEM,
} from "ttunlov:platform/operating-system";
import { join } from "ttunlov:platform/path";
import { hasPathKind } from "ttunlov:toolchain/_internal/discovery";
import { TEMPLATE_DIRECTORIES, TOOLCHAIN_DIRECTORIES } from "ttunlov:toolchain/pathing";

/**
 * Target operating system supported by `ttunlov:toolchain/targeting`.
 *
 * @example
 * ```ts
 * import type { TargetPlatform } from "ttunlov:toolchain/targeting";
 * import { TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";
 *
 * const platform: TargetPlatform = TARGET_PLATFORMS.linux;
 * console.log(platform);
 * ```
 */
export type TargetPlatform = OperatingSystem;

/**
 * Supported target operating system identifiers.
 *
 * @example
 * ```ts
 * import { TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";
 *
 * console.log(TARGET_PLATFORMS.linux, TARGET_PLATFORMS.windows);
 * ```
 */
export { OPERATING_SYSTEM as TARGET_PLATFORMS } from "ttunlov:platform/operating-system";

/**
 * Supported target CPU architecture identifiers, including `"universal"` for
 * multi-architecture targets.
 *
 * @example
 * ```ts
 * import { TARGET_ARCHITECTURES } from "ttunlov:toolchain/targeting";
 *
 * console.log(TARGET_ARCHITECTURES.arm64, TARGET_ARCHITECTURES.x86_64);
 * ```
 */
export const TARGET_ARCHITECTURES = {
  x86_64: "x86-64",
  x86: "x86",
  arm64: "arm64",
  arm32: "arm32",
  universal: "universal",
} as const;

/**
 * Target CPU architecture union supported by `ttunlov:toolchain/targeting`.
 *
 * @example
 * ```ts
 * import type { TargetArchitecture } from "ttunlov:toolchain/targeting";
 * import { TARGET_ARCHITECTURES } from "ttunlov:toolchain/targeting";
 *
 * const architecture: TargetArchitecture = TARGET_ARCHITECTURES.arm64;
 * console.log(architecture);
 * ```
 */
export type TargetArchitecture = (typeof TARGET_ARCHITECTURES)[keyof typeof TARGET_ARCHITECTURES];

/**
 * Single concrete architecture slice within a `ResolvedTarget`.
 *
 * @example
 * ```ts
 * import type { TargetSlice } from "ttunlov:toolchain/targeting";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 *
 * const slice: TargetSlice | undefined = resolveHostTarget().slices[0];
 * console.log(slice?.clangTriple);
 * ```
 */
export interface TargetSlice {
  /** Concrete CPU architecture for this slice. */
  readonly architecture: Architecture;
  /** Target triple for this slice. */
  readonly clangTriple: string;
  /** Target operating system for this slice. */
  readonly platform: TargetPlatform;
}

/**
 * Resolved compilation target with its primary triple, all target triples, and
 * concrete per-architecture slices.
 *
 * @example
 * ```ts
 * import type { ResolvedTarget } from "ttunlov:toolchain/targeting";
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 *
 * const target: ResolvedTarget = resolveHostTarget();
 * console.log(target.primaryTriple, target.slices.length);
 * ```
 */
export interface ResolvedTarget {
  /** Requested target architecture (may be `"universal"`). */
  readonly architecture: TargetArchitecture;
  /** Ordered list of target triples for this target. */
  readonly clangTriples: readonly string[];
  /** Target operating system. */
  readonly platform: TargetPlatform;
  /** Primary target triple (first entry of `clangTriples`). */
  readonly primaryTriple: string;
  /** Concrete architecture slices corresponding 1:1 with `clangTriples`. */
  readonly slices: readonly TargetSlice[];
}

/**
 * Machine-readable error categories reported by `TargetError`.
 *
 * @example
 * ```ts
 * import type { TargetErrorCode } from "ttunlov:toolchain/targeting";
 *
 * const code: TargetErrorCode = "UnsupportedTarget";
 * console.log(code);
 * ```
 */
export type TargetErrorCode = "TemplateMissing" | "ToolchainMissing" | "UnsupportedTarget";

/**
 * Options for constructing a `TargetError`.
 *
 * @example
 * ```ts
 * import type { TargetErrorOptions } from "ttunlov:toolchain/targeting";
 * import { TargetError } from "ttunlov:toolchain/targeting";
 *
 * const options: TargetErrorOptions = { code: "ToolchainMissing" };
 * throw new TargetError("Missing toolchain", options);
 * ```
 */
export interface TargetErrorOptions extends ErrorOptions {
  /** Machine-readable error category. */
  readonly code?: TargetErrorCode;
}

/**
 * Thrown or rejected when a target combination is unsupported or bundled
 * toolchain binaries/templates cannot be located.
 *
 * @example
 * ```ts
 * import { resolveTarget, TARGET_PLATFORMS, TargetError } from "ttunlov:toolchain/targeting";
 *
 * try {
 *   resolveTarget(TARGET_PLATFORMS.linux, "universal");
 * } catch (error: unknown) {
 *   if (error instanceof TargetError) {
 *     console.error(error.code, error.message);
 *   }
 * }
 * ```
 */
export class TargetError extends Error {
  /** Machine-readable error category, when reported. */
  readonly code: TargetErrorCode | undefined;

  constructor(message?: string, options?: Readonly<TargetErrorOptions>) {
    super(message, options);
    this.name = "TargetError";
    this.code = options?.code;
  }
}

/**
 * Directory overrides for locating the bundled toolchain and export template.
 *
 * @example
 * ```ts
 * import type { ToolchainDiscoveryOptions } from "ttunlov:toolchain/targeting";
 * import { createTemplateDirectory } from "ttunlov:toolchain/pathing";
 *
 * const options: ToolchainDiscoveryOptions = {
 *   templates: createTemplateDirectory(".ttunlov/templates"),
 * };
 * console.log(options.templates);
 * ```
 */
export interface ToolchainDiscoveryOptions {
  /**
   * Optional export template cache layout (`TemplateDirectories`) or concrete
   * template directory (`TemplateDirectory`).
   *
   * @default `TEMPLATE_DIRECTORIES`
   */
  readonly templates?: TemplateDirectories | TemplateDirectory;
  /**
   * Optional bundled toolchain directory layout override.
   *
   * @default `TOOLCHAIN_DIRECTORIES`
   */
  readonly toolchainDirectories?: ToolchainDirectories;
}

/**
 * Configuration options for `createToolchain()`.
 *
 * @example
 * ```ts
 * import type { ToolchainOptions } from "ttunlov:toolchain/targeting";
 * import { TARGET_ARCHITECTURES, TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";
 *
 * const options: ToolchainOptions = {
 *   targetPlatform: TARGET_PLATFORMS.linux,
 *   targetArchitecture: TARGET_ARCHITECTURES.x86_64,
 * };
 * console.log(options.targetPlatform);
 * ```
 */
export interface ToolchainOptions extends ToolchainDiscoveryOptions {
  /** Pre-resolved compilation target (takes precedence over `targetPlatform`/`targetArchitecture`). */
  readonly target?: ResolvedTarget;
  /**
   * Target CPU architecture.
   *
   * @default `defaultArchitectureForPlatform(targetPlatform)` or host architecture
   */
  readonly targetArchitecture?: TargetArchitecture;
  /**
   * Target operating system.
   *
   * @default current host operating system
   */
  readonly targetPlatform?: TargetPlatform;
}

/**
 * Resolved filesystem paths to the bundled toolchain and export template.
 *
 * @example
 * ```ts
 * import type { ToolchainPaths } from "ttunlov:toolchain/targeting";
 * import { discoverToolchain, resolveHostTarget } from "ttunlov:toolchain/targeting";
 *
 * const paths: ToolchainPaths = await discoverToolchain(resolveHostTarget());
 * console.log(paths.templateDirectory);
 * ```
 */
export interface ToolchainPaths {
  /** Path to the bundled C compiler executable. */
  readonly clangBinary: string;
  /** Path to the C compiler builtin header directory. */
  readonly clangBuiltinInclude: string;
  /** Path to the bundled linker executable. */
  readonly lldBinary: string;
  /** Path to the bundled JS-to-C compiler executable. */
  readonly shermesBinary: string;
  /** Resolved concrete export template directory layout. */
  readonly templateDirectory: TemplateDirectory;
}

/**
 * Reusable, memoized toolchain handle bound to a resolved target and directory
 * layouts. Pass into `createLinker({ toolchain })` to share one discovery pass
 * across multiple links.
 *
 * @example
 * ```ts
 * import type { Toolchain } from "ttunlov:toolchain/targeting";
 * import { createToolchain } from "ttunlov:toolchain/targeting";
 *
 * const toolchain: Toolchain = createToolchain();
 * const paths = await toolchain.discover();
 * console.log(paths.templateDirectory.root);
 * ```
 */
export interface Toolchain {
  /** Resolved target bound to this toolchain handle. */
  readonly target: ResolvedTarget;
  /** Resolved concrete export template directory for `target`. */
  readonly templateDirectory: TemplateDirectory;
  /** Bundled toolchain directory layout bound to this handle. */
  readonly toolchainDirectories: ToolchainDirectories;
  /**
   * Discovers and memoizes the bundled compiler, linker, header, and template paths.
   *
   * @returns Resolved toolchain paths.
   */
  readonly discover: () => Promise<ToolchainPaths>;
}

const TRIPLE_BY_CONCRETE_TARGET: Readonly<Record<string, string>> = {
  "windows:x86-64": "x86_64-pc-windows-gnu",
  "windows:x86": "i686-pc-windows-gnu",
  "windows:arm64": "aarch64-pc-windows-gnu",
  "macos:arm64": "aarch64-apple-macos12.0",
  "macos:x86-64": "x86_64-apple-macos12.0",
  "linux:x86-64": "x86_64-unknown-linux-gnu",
  "linux:x86": "i686-unknown-linux-gnu",
  "linux:arm64": "aarch64-unknown-linux-gnu",
  "linux:arm32": "armv7a-unknown-linux-gnueabihf",
  "android:arm64": "aarch64-linux-android24",
  "android:arm32": "armv7a-linux-androideabi24",
  "android:x86-64": "x86_64-linux-android24",
  "android:x86": "i686-linux-android24",
  "ios:arm64": "aarch64-apple-ios15.0",
};

const UNIVERSAL_ARCHITECTURES: Readonly<Record<string, readonly Architecture[]>> = {
  macos: [ARCHITECTURE.arm64, ARCHITECTURE.x86_64],
  android: [ARCHITECTURE.arm64, ARCHITECTURE.arm32, ARCHITECTURE.x86_64, ARCHITECTURE.x86],
};

function resolveConcreteTemplateDirectory(
  target: ResolvedTarget | TargetSlice,
  templates: TemplateDirectories | TemplateDirectory = TEMPLATE_DIRECTORIES,
): TemplateDirectory {
  return "targetDirectory" in templates ? templates.targetDirectory(target) : templates;
}

async function requirePath(
  path: string,
  expectedKind: "file" | "directory",
  errorMessage: string,
  code: TargetErrorCode = "ToolchainMissing",
): Promise<string> {
  if (await hasPathKind(path, expectedKind)) {
    return path;
  }
  throw new TargetError(errorMessage, { code });
}

/**
 * Returns the default target architecture for `platform`.
 *
 * @param platform Target operating system identifier.
 * @returns Default `TargetArchitecture` for `platform`.
 *
 * @example
 * ```ts
 * import { defaultArchitectureForPlatform, TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";
 *
 * console.log(defaultArchitectureForPlatform(TARGET_PLATFORMS.linux));
 * ```
 */
export function defaultArchitectureForPlatform(platform: TargetPlatform): TargetArchitecture {
  if (platform === OPERATING_SYSTEM.macos || platform === OPERATING_SYSTEM.android) {
    return TARGET_ARCHITECTURES.universal;
  }
  if (platform === OPERATING_SYSTEM.ios) {
    return TARGET_ARCHITECTURES.arm64;
  }
  return getOperatingSystem() === platform ? getArchitecture() : TARGET_ARCHITECTURES.x86_64;
}

/**
 * Resolves a `(platform, architecture)` pair to its target triples and
 * concrete architecture slices.
 *
 * @param platform Target operating system identifier.
 * @param architecture Target CPU architecture. Defaults to `defaultArchitectureForPlatform(platform)`.
 * @returns Resolved target metadata and architecture slices.
 * @throws `TargetError` With `code: "UnsupportedTarget"` when the combination is unsupported.
 *
 * @example
 * ```ts
 * import { resolveTarget, TARGET_ARCHITECTURES, TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";
 *
 * const target = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
 * console.log(target.primaryTriple);
 * ```
 */
export function resolveTarget(
  platform: TargetPlatform,
  architecture: TargetArchitecture = defaultArchitectureForPlatform(platform),
): ResolvedTarget {
  const concreteArchitectures =
    architecture === TARGET_ARCHITECTURES.universal
      ? UNIVERSAL_ARCHITECTURES[platform]
      : [architecture];
  const slices: TargetSlice[] = [];
  for (const concreteArchitecture of concreteArchitectures ?? []) {
    const clangTriple = TRIPLE_BY_CONCRETE_TARGET[`${platform}:${concreteArchitecture}`];
    if (clangTriple !== undefined) {
      slices.push({ platform, architecture: concreteArchitecture, clangTriple });
    }
  }
  const primarySlice = slices[0];
  if (
    concreteArchitectures === undefined ||
    slices.length !== concreteArchitectures.length ||
    primarySlice === undefined
  ) {
    throw new TargetError(`Unsupported target combination '${platform}' with '${architecture}'`, {
      code: "UnsupportedTarget",
    });
  }
  return {
    platform,
    architecture,
    primaryTriple: primarySlice.clangTriple,
    clangTriples: slices.map((slice) => slice.clangTriple),
    slices,
  };
}

/**
 * Resolves the compilation target matching the current host operating system and CPU architecture.
 *
 * @returns Resolved host target metadata and architecture slices.
 *
 * @example
 * ```ts
 * import { resolveHostTarget } from "ttunlov:toolchain/targeting";
 *
 * const host = resolveHostTarget();
 * console.log(host.primaryTriple);
 * ```
 */
export function resolveHostTarget(): ResolvedTarget {
  return resolveTarget(getOperatingSystem(), getArchitecture());
}

/**
 * Discovers the bundled compiler, linker, builtin headers, and export template
 * directory for `target`.
 *
 * @param target Resolved target or concrete architecture slice.
 * @param options Optional directory overrides for template and toolchain discovery.
 * @returns Resolved filesystem paths to the bundled toolchain artifacts.
 * @supports native
 * @throws `TargetError` With `code: "TemplateMissing"` or `code: "ToolchainMissing"` when a required artifact is missing.
 *
 * @example
 * ```ts
 * import { discoverToolchain, resolveHostTarget } from "ttunlov:toolchain/targeting";
 *
 * const paths = await discoverToolchain(resolveHostTarget());
 * console.log(paths.templateDirectory);
 * ```
 */
export async function discoverToolchain(
  target: ResolvedTarget | TargetSlice,
  options?: ToolchainDiscoveryOptions,
): Promise<ToolchainPaths> {
  const toolchainDirectories = options?.toolchainDirectories ?? TOOLCHAIN_DIRECTORIES;
  const templateDirectory = resolveConcreteTemplateDirectory(target, options?.templates);
  const linkerName = isApplePlatform(target.platform) ? "ld64.lld" : "ld.lld";

  const requireBinary = (name: string, label: string): Promise<string> =>
    requirePath(
      toolchainDirectories.binary(name),
      "file",
      `Missing bundled ${label} alongside ttunlov in '${toolchainDirectories.bin}'`,
    );

  const findClangBuiltinInclude = async (): Promise<string> => {
    try {
      for await (const entry of readDirectory(toolchainDirectories.clangLib)) {
        const candidate = join(toolchainDirectories.clangLib, entry.name, "include");
        if (await hasPathKind(join(candidate, "stddef.h"), "file")) {
          return candidate;
        }
      }
    } catch {
      // Fall through to the ToolchainMissing error below when lib/clang does not exist.
    }
    throw new TargetError(
      `Could not locate Clang builtin headers under '${toolchainDirectories.clangLib}'`,
      {
        code: "ToolchainMissing",
      },
    );
  };

  const [shermesBinary, clangBinary, lldBinary, clangBuiltinInclude] = await Promise.all([
    requireBinary("shermes", "shermes binary"),
    requireBinary("clang", "clang binary"),
    requireBinary(linkerName, `linker '${linkerName}'`),
    findClangBuiltinInclude(),
    requirePath(
      templateDirectory.root,
      "directory",
      `Could not locate export template at '${templateDirectory.root}'`,
      "TemplateMissing",
    ),
  ]);

  return { shermesBinary, clangBinary, lldBinary, clangBuiltinInclude, templateDirectory };
}

/**
 * Creates a reusable, memoized `Toolchain` handle bound to a resolved target
 * and directory layouts.
 *
 * @param options Optional target and directory overrides.
 * @returns Reusable `Toolchain` handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createToolchain } from "ttunlov:toolchain/targeting";
 *
 * const toolchain = createToolchain();
 * const paths = await toolchain.discover();
 * console.log(paths.templateDirectory.root);
 * ```
 */
export function createToolchain(options?: ToolchainOptions): Toolchain {
  const target =
    options?.target ??
    (options?.targetPlatform === undefined && options?.targetArchitecture === undefined
      ? resolveHostTarget()
      : resolveTarget(
          options?.targetPlatform ?? getOperatingSystem(),
          options?.targetArchitecture,
        ));
  const templateDirectory = resolveConcreteTemplateDirectory(target, options?.templates);
  const toolchainDirectories = options?.toolchainDirectories ?? TOOLCHAIN_DIRECTORIES;

  let discoveredPromise: Promise<ToolchainPaths> | undefined;
  return {
    target,
    templateDirectory,
    toolchainDirectories,
    discover(): Promise<ToolchainPaths> {
      discoveredPromise ??= discoverToolchain(target, {
        templates: templateDirectory,
        toolchainDirectories,
      });
      return discoveredPromise;
    },
  };
}
