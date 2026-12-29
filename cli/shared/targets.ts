import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";
import { readDirectory, stat } from "ttunlov:io/filesystem";
import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import {
  ARCHITECTURE,
  getArchitecture,
  getOperatingSystem,
  OPERATING_SYSTEM,
} from "ttunlov:platform/operating-system";
import { APPLICATION_DIRECTORIES, dirname, join } from "ttunlov:platform/path";
import { getExecutablePath } from "ttunlov:runtime/process";

export type { OperatingSystem as TargetPlatform } from "ttunlov:platform/operating-system";
export { OPERATING_SYSTEM as TARGET_PLATFORMS } from "ttunlov:platform/operating-system";

export const TARGET_ARCHITECTURES = {
  ...ARCHITECTURE,
  universal: "universal",
} as const;

export type TargetArchitecture = (typeof TARGET_ARCHITECTURES)[keyof typeof TARGET_ARCHITECTURES];

export interface ResolvedTarget {
  readonly architecture: TargetArchitecture;
  readonly clangTriples: readonly string[];
  readonly platform: OperatingSystem;
}

export interface ToolchainPaths {
  readonly clangBinary: string;
  readonly clangBuiltinInclude: string;
  readonly lldBinary: string;
  readonly shermesBinary: string;
  readonly templateDirectory: string;
}

export interface ToolchainDiscoveryOptions {
  readonly templateDirectory?: string;
  readonly toolchainDirectory?: string;
}

const TRIPLES_BY_TARGET: Readonly<Record<string, readonly string[]>> = {
  "windows:x86-64": ["x86_64-pc-windows-gnu"],
  "windows:x86": ["i686-pc-windows-gnu"],
  "windows:arm64": ["aarch64-pc-windows-gnu"],
  "macos:universal": ["aarch64-apple-macos12.0", "x86_64-apple-macos12.0"],
  "macos:arm64": ["aarch64-apple-macos12.0"],
  "macos:x86-64": ["x86_64-apple-macos12.0"],
  "linux:x86-64": ["x86_64-unknown-linux-gnu"],
  "linux:x86": ["i686-unknown-linux-gnu"],
  "linux:arm64": ["aarch64-unknown-linux-gnu"],
  "linux:arm32": ["armv7a-unknown-linux-gnueabihf"],
  "android:universal": [
    "aarch64-linux-android24",
    "armv7a-linux-androideabi24",
    "x86_64-linux-android24",
    "i686-linux-android24",
  ],
  "android:arm64": ["aarch64-linux-android24"],
  "android:arm32": ["armv7a-linux-androideabi24"],
  "android:x86-64": ["x86_64-linux-android24"],
  "android:x86": ["i686-linux-android24"],
  "ios:arm64": ["aarch64-apple-ios15.0"],
};

export function isApplePlatform(platform: OperatingSystem): boolean {
  return platform === OPERATING_SYSTEM.macos || platform === OPERATING_SYSTEM.ios;
}

export function detectHostPlatform(): OperatingSystem {
  return getOperatingSystem();
}

export function detectHostArchitecture(): Architecture {
  return getArchitecture();
}

export function defaultArchitectureForPlatform(platform: OperatingSystem): TargetArchitecture {
  if (platform === OPERATING_SYSTEM.macos || platform === OPERATING_SYSTEM.android) {
    return TARGET_ARCHITECTURES.universal;
  }
  if (platform === OPERATING_SYSTEM.ios) {
    return TARGET_ARCHITECTURES.arm64;
  }
  return detectHostPlatform() === platform ? detectHostArchitecture() : TARGET_ARCHITECTURES.x86_64;
}

export function resolveTarget(
  platform: OperatingSystem,
  architecture: TargetArchitecture,
): ResolvedTarget {
  const clangTriples = TRIPLES_BY_TARGET[`${platform}:${architecture}`];
  if (clangTriples === undefined) {
    throw new Error(`Unsupported target combination '${platform}' with '${architecture}'`);
  }
  return { platform, architecture, clangTriples };
}

export function resolveHostTarget(): ResolvedTarget {
  return resolveTarget(detectHostPlatform(), detectHostArchitecture());
}

async function hasPathKind(path: string, expectedKind: "file" | "directory"): Promise<boolean> {
  try {
    return (await stat(path)).kind === expectedKind;
  } catch {
    return false;
  }
}

async function findExistingPath(
  candidates: readonly (string | undefined)[],
  expectedKind: "file" | "directory",
  errorMessage: string,
): Promise<string> {
  for (const candidate of candidates) {
    if (candidate !== undefined && (await hasPathKind(candidate, expectedKind))) {
      return candidate;
    }
  }
  throw new Error(errorMessage);
}

export function resolveTemplateDirectory(triple: string): string {
  return join(APPLICATION_DIRECTORIES.cache, "templates", TTUNLOV_VERSION, triple);
}

export async function discoverToolchainPaths(
  target: ResolvedTarget,
  options?: ToolchainDiscoveryOptions,
): Promise<ToolchainPaths> {
  const installRoot = options?.toolchainDirectory ?? dirname(dirname(getExecutablePath()));
  const binDirectory = join(installRoot, "bin");
  const executableSuffix = detectHostPlatform() === OPERATING_SYSTEM.windows ? ".exe" : "";

  const shermesBinary = await findExistingPath(
    [join(binDirectory, `shermes${executableSuffix}`)],
    "file",
    `Missing bundled shermes binary alongside ttunlov in '${binDirectory}'`,
  );

  const clangBinary = await findExistingPath(
    [join(binDirectory, `clang${executableSuffix}`)],
    "file",
    `Missing bundled clang binary alongside ttunlov in '${binDirectory}'`,
  );
  const linkerName = isApplePlatform(target.platform) ? "ld64.lld" : "ld.lld";
  const lldBinary = await findExistingPath(
    [join(binDirectory, `${linkerName}${executableSuffix}`)],
    "file",
    `Missing bundled linker '${linkerName}${executableSuffix}' alongside ttunlov in '${binDirectory}'`,
  );

  const clangLibDirectory = join(installRoot, "lib", "clang");
  let clangBuiltinInclude: string | undefined;
  for await (const entry of readDirectory(clangLibDirectory)) {
    const candidate = join(clangLibDirectory, entry.name, "include");
    if (await hasPathKind(candidate, "directory")) {
      clangBuiltinInclude = candidate;
      break;
    }
  }
  if (clangBuiltinInclude === undefined) {
    throw new Error(`Could not locate Clang builtin headers under '${clangLibDirectory}'`);
  }

  const primaryTriple = target.clangTriples[0];
  if (primaryTriple === undefined) {
    throw new Error(
      `No LLVM target triple resolved for '${target.platform}'/'${target.architecture}'`,
    );
  }
  const expectedTemplateDirectory =
    options?.templateDirectory ?? resolveTemplateDirectory(primaryTriple);
  const templateDirectory = await findExistingPath(
    [expectedTemplateDirectory],
    "directory",
    `Could not locate export template at '${expectedTemplateDirectory}'`,
  );

  return { shermesBinary, clangBinary, lldBinary, clangBuiltinInclude, templateDirectory };
}
