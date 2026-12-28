import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";
import { readDirectory, stat } from "ttunlov:io/filesystem";
import { get as getEnvironmentVariable } from "ttunlov:platform/environment";
import {
  ARCHITECTURE,
  getArchitecture,
  getOperatingSystem,
  OPERATING_SYSTEM,
} from "ttunlov:platform/operating-system";
import { dirname, join } from "ttunlov:platform/path";
import { getExecutablePath } from "ttunlov:runtime/process";

export type { OperatingSystem as TargetPlatform } from "ttunlov:platform/operating-system";
export { OPERATING_SYSTEM as TARGET_PLATFORMS } from "ttunlov:platform/operating-system";

export const DEFAULT_LLVM_VERSION = "19.1.7";

export const TARGET_ARCHITECTURES = {
  x86_64: "x86-64",
  x86: "x86",
  arm64: "arm64",
  arm32: "arm32",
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

const HOST_ARCHITECTURE_MAP: Readonly<Record<Architecture, TargetArchitecture>> = {
  [ARCHITECTURE.x86_64]: TARGET_ARCHITECTURES.x86_64,
  [ARCHITECTURE.arm64]: TARGET_ARCHITECTURES.arm64,
  [ARCHITECTURE.arm]: TARGET_ARCHITECTURES.arm32,
};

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

export function detectHostArchitecture(): TargetArchitecture {
  return HOST_ARCHITECTURE_MAP[getArchitecture()];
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

function executableAncestorCandidates(relativeSubPath: string): string[] {
  const candidates: string[] = [];
  let current = dirname(getExecutablePath());
  for (let depth = 0; depth < 6; depth += 1) {
    candidates.push(join(current, relativeSubPath));
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return candidates;
}

export async function discoverToolchainPaths(target: ResolvedTarget): Promise<ToolchainPaths> {
  const home = getEnvironmentVariable("HOME");
  const ttunlovHome =
    getEnvironmentVariable("TTUNLOV_HOME") ??
    (home !== undefined ? join(home, ".ttunlov") : undefined);

  const shermesBinary = await findExistingPath(
    [
      getEnvironmentVariable("TTUNLOV_SHERMES"),
      getEnvironmentVariable("TTUNLOV_SHERMES_BIN"),
      "native/hermes-bridge/dist/bin/shermes",
      ...executableAncestorCandidates(join("native", "hermes-bridge", "dist", "bin", "shermes")),
      ttunlovHome !== undefined ? join(ttunlovHome, "bin", "shermes") : undefined,
    ],
    "file",
    "Could not locate shermes binary (set TTUNLOV_SHERMES or build 'native/hermes-bridge/dist/bin/shermes')",
  );

  const toolchainDirectory = await findExistingPath(
    [
      getEnvironmentVariable("TTUNLOV_TOOLCHAIN_DIR"),
      ttunlovHome !== undefined ? join(ttunlovHome, "toolchain", DEFAULT_LLVM_VERSION) : undefined,
    ],
    "directory",
    "Could not locate bundled LLVM toolchain directory (set TTUNLOV_TOOLCHAIN_DIR or install ~/.ttunlov/toolchain)",
  );

  const clangBinary = await findExistingPath(
    [join(toolchainDirectory, "bin", "clang")],
    "file",
    `Missing bundled clang binary in '${toolchainDirectory}'`,
  );
  const linkerName = isApplePlatform(target.platform) ? "ld64.lld" : "ld.lld";
  const lldBinary = await findExistingPath(
    [join(toolchainDirectory, "bin", linkerName)],
    "file",
    `Missing bundled linker '${linkerName}' in '${toolchainDirectory}'`,
  );

  const clangLibDirectory = join(toolchainDirectory, "lib", "clang");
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

  const workspaceTemplate = join("templates", target.platform, target.architecture);
  const templateDirectory = await findExistingPath(
    [
      getEnvironmentVariable("TTUNLOV_TEMPLATE_DIR"),
      workspaceTemplate,
      ...executableAncestorCandidates(workspaceTemplate),
      ttunlovHome !== undefined
        ? join(ttunlovHome, "templates", "0.1.0", target.platform, target.architecture)
        : undefined,
    ],
    "directory",
    `Could not locate export template '${workspaceTemplate}' (run 'just assemble-template' or set TTUNLOV_TEMPLATE_DIR)`,
  );

  return { shermesBinary, clangBinary, lldBinary, clangBuiltinInclude, templateDirectory };
}
