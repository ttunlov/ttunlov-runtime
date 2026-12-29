/**
 * `ttunlov:toolchain/targeting`: Resolves cross-compilation target triples,
 * concrete architecture slices, and bundled `shermes`/`clang`/`lld` toolchain
 * paths for `ttunlov:toolchain/*` modules.
 */

import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";
import { readDirectory, stat } from "ttunlov:io/filesystem";
import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import {
  ARCHITECTURE,
  getArchitecture,
  getOperatingSystem,
  isApplePlatform,
  OPERATING_SYSTEM,
} from "ttunlov:platform/operating-system";
import { APPLICATION_DIRECTORIES, dirname, join } from "ttunlov:platform/path";
import { getExecutablePath } from "ttunlov:runtime/process";
import { assertOptionalNonEmptyString } from "ttunlov:toolchain/_internal";

/**
 * Target operating system supported by `ttunlov:toolchain/targeting`.
 */
export type TargetPlatform = OperatingSystem;

/**
 * Supported target operating system identifiers.
 */
export { OPERATING_SYSTEM as TARGET_PLATFORMS } from "ttunlov:platform/operating-system";

/**
 * Supported target CPU architecture identifiers, including `"universal"` for
 * multi-architecture Apple and Android targets.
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
 */
export type TargetArchitecture = (typeof TARGET_ARCHITECTURES)[keyof typeof TARGET_ARCHITECTURES];

/**
 * Single concrete architecture slice within a `ResolvedTarget`.
 */
export interface TargetSlice {
  /** Concrete CPU architecture for this slice. */
  readonly architecture: Architecture;
  /** LLVM/Clang target triple for this slice. */
  readonly clangTriple: string;
  /** Target operating system for this slice. */
  readonly platform: TargetPlatform;
}

/**
 * Resolved compilation target with its primary triple, all Clang triples, and
 * concrete per-architecture slices.
 */
export interface ResolvedTarget {
  /** Requested target architecture (may be `"universal"`). */
  readonly architecture: TargetArchitecture;
  /** Ordered list of LLVM/Clang triples for this target. */
  readonly clangTriples: readonly string[];
  /** Target operating system. */
  readonly platform: TargetPlatform;
  /** Primary LLVM/Clang target triple (first entry of `clangTriples`). */
  readonly primaryTriple: string;
  /** Concrete architecture slices corresponding 1:1 with `clangTriples`. */
  readonly slices: readonly TargetSlice[];
}

/**
 * Machine-readable error categories reported by `TargetError`.
 */
export type TargetErrorCode = "ToolchainMissing" | "UnsupportedTarget";

/**
 * Options for constructing a `TargetError`.
 */
export interface TargetErrorOptions extends ErrorOptions {
  /** Machine-readable error category. */
  readonly code?: TargetErrorCode;
}

/**
 * Thrown or rejected when a target combination is unsupported or bundled
 * toolchain binaries/templates cannot be located.
 */
export class TargetError extends Error {
  /** Machine-readable error category, when reported. */
  readonly code: TargetErrorCode | undefined;

  constructor(message?: string, options?: TargetErrorOptions) {
    super(message, options);
    this.name = "TargetError";
    this.code = options?.code;
  }
}

/**
 * Directory overrides for locating the bundled toolchain and export template.
 */
export interface ToolchainDiscoveryOptions {
  /** Optional export template directory override (defaults to the CLI cache directory). */
  readonly templateDirectory?: string;
  /** Optional bundled toolchain root directory override (defaults to executable parent directory). */
  readonly toolchainDirectory?: string;
}

/**
 * Configuration options for `createToolchain()`.
 */
export interface ToolchainOptions extends ToolchainDiscoveryOptions {
  /** Pre-resolved compilation target (takes precedence over `targetPlatform`/`targetArchitecture`). */
  readonly target?: ResolvedTarget;
  /** Target CPU architecture (defaults to `defaultArchitectureForPlatform(targetPlatform)` or host). */
  readonly targetArchitecture?: TargetArchitecture;
  /** Target operating system (defaults to the current host operating system). */
  readonly targetPlatform?: TargetPlatform;
}

/**
 * Resolved filesystem paths to the bundled AOT toolchain and export template.
 */
export interface ToolchainPaths {
  /** Path to the bundled `clang` executable. */
  readonly clangBinary: string;
  /** Path to Clang's builtin header directory (`lib/clang/<version>/include`). */
  readonly clangBuiltinInclude: string;
  /** Path to the bundled `ld.lld` or `ld64.lld` linker executable. */
  readonly lldBinary: string;
  /** Path to the bundled `shermes` executable. */
  readonly shermesBinary: string;
  /** Path to the target export template directory. */
  readonly templateDirectory: string;
}

/**
 * Reusable, memoized toolchain handle bound to a resolved target and optional
 * directory overrides. Pass into `createLinker({ toolchain })` to share one
 * discovery pass across multiple links.
 */
export interface Toolchain {
  /** Resolved target bound to this toolchain handle. */
  readonly target: ResolvedTarget;
  /** Explicit export template directory override, if configured. */
  readonly templateDirectoryOverride: string | undefined;
  /** Explicit toolchain root directory override, if configured. */
  readonly toolchainDirectoryOverride: string | undefined;
  /** Discovers (and memoizes) the bundled `shermes`, `clang`, `lld`, headers, and template paths. */
  discover(): Promise<ToolchainPaths>;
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

function assertDiscoveryOptions(options?: ToolchainDiscoveryOptions): void {
  assertOptionalNonEmptyString(options?.templateDirectory, "options.templateDirectory");
  assertOptionalNonEmptyString(options?.toolchainDirectory, "options.toolchainDirectory");
}

async function hasPathKind(path: string, expectedKind: "file" | "directory"): Promise<boolean> {
  try {
    return (await stat(path)).kind === expectedKind;
  } catch {
    return false;
  }
}

async function requirePath(
  path: string,
  expectedKind: "file" | "directory",
  errorMessage: string,
): Promise<string> {
  if (await hasPathKind(path, expectedKind)) {
    return path;
  }
  throw new TargetError(errorMessage, { code: "ToolchainMissing" });
}

/**
 * Returns the default target architecture for `platform` (`"universal"` on macOS
 * and Android, `"arm64"` on iOS, host architecture for the host OS, or `"x86-64"`).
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
 * Resolves a `(platform, architecture)` pair to its LLVM/Clang triples and
 * concrete architecture slices.
 *
 * @throws `TargetError` With `code: "UnsupportedTarget"` when the combination is unsupported.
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
 * Resolves the compilation target matching the current host OS and CPU architecture.
 */
export function resolveHostTarget(): ResolvedTarget {
  return resolveTarget(getOperatingSystem(), getArchitecture());
}

/**
 * Returns the default cache path where export templates for `triple` are stored.
 */
export function resolveTemplateDirectory(triple: string): string {
  return join(APPLICATION_DIRECTORIES.cache, "templates", TTUNLOV_VERSION, triple);
}

/**
 * Discovers the bundled `shermes`, `clang`, `lld`, Clang builtin headers, and
 * export template directory for `target`.
 *
 * @throws `TargetError` With `code: "ToolchainMissing"` when any required artifact is missing.
 * @supports native
 */
export async function discoverToolchain(
  target: ResolvedTarget | TargetSlice,
  options?: ToolchainDiscoveryOptions,
): Promise<ToolchainPaths> {
  assertDiscoveryOptions(options);

  const primaryTriple = "primaryTriple" in target ? target.primaryTriple : target.clangTriple;
  const installRoot = options?.toolchainDirectory ?? dirname(dirname(getExecutablePath()));
  const binDirectory = join(installRoot, "bin");
  const executableSuffix = getOperatingSystem() === OPERATING_SYSTEM.windows ? ".exe" : "";
  const linkerName = isApplePlatform(target.platform) ? "ld64.lld" : "ld.lld";
  const clangLibDirectory = join(installRoot, "lib", "clang");
  const expectedTemplateDirectory =
    options?.templateDirectory ?? resolveTemplateDirectory(primaryTriple);

  const requireBinary = (name: string, label: string): Promise<string> =>
    requirePath(
      join(binDirectory, `${name}${executableSuffix}`),
      "file",
      `Missing bundled ${label} alongside ttunlov in '${binDirectory}'`,
    );

  const findClangBuiltinInclude = async (): Promise<string> => {
    try {
      for await (const entry of readDirectory(clangLibDirectory)) {
        const candidate = join(clangLibDirectory, entry.name, "include");
        if (await hasPathKind(candidate, "directory")) {
          return candidate;
        }
      }
    } catch {
      // Fall through to the ToolchainMissing error below when lib/clang does not exist.
    }
    throw new TargetError(`Could not locate Clang builtin headers under '${clangLibDirectory}'`, {
      code: "ToolchainMissing",
    });
  };

  const [shermesBinary, clangBinary, lldBinary, clangBuiltinInclude, templateDirectory] =
    await Promise.all([
      requireBinary("shermes", "shermes binary"),
      requireBinary("clang", "clang binary"),
      requireBinary(linkerName, `linker '${linkerName}${executableSuffix}'`),
      findClangBuiltinInclude(),
      requirePath(
        expectedTemplateDirectory,
        "directory",
        `Could not locate export template at '${expectedTemplateDirectory}'`,
      ),
    ]);

  return { shermesBinary, clangBinary, lldBinary, clangBuiltinInclude, templateDirectory };
}

/**
 * Creates a reusable, memoized `Toolchain` handle bound to a resolved target
 * and optional directory overrides.
 *
 * @supports native
 */
export function createToolchain(options?: ToolchainOptions): Toolchain {
  assertDiscoveryOptions(options);

  const target =
    options?.target ??
    (options?.targetPlatform === undefined && options?.targetArchitecture === undefined
      ? resolveHostTarget()
      : resolveTarget(
          options?.targetPlatform ?? getOperatingSystem(),
          options?.targetArchitecture,
        ));
  const templateDirectoryOverride = options?.templateDirectory;
  const toolchainDirectoryOverride = options?.toolchainDirectory;
  const discoveryOptions: ToolchainDiscoveryOptions = {
    ...(templateDirectoryOverride === undefined
      ? {}
      : { templateDirectory: templateDirectoryOverride }),
    ...(toolchainDirectoryOverride === undefined
      ? {}
      : { toolchainDirectory: toolchainDirectoryOverride }),
  };

  let discoveredPromise: Promise<ToolchainPaths> | undefined;
  return {
    target,
    templateDirectoryOverride,
    toolchainDirectoryOverride,
    discover(): Promise<ToolchainPaths> {
      discoveredPromise ??= discoverToolchain(target, discoveryOptions);
      return discoveredPromise;
    },
  };
}
