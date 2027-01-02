/**
 * `ttunlov:toolchain/_templating/target`: Target specifier parsing, triple
 * lookup, deterministic sorting, and path/URL resolution helpers for
 * `ttunlov:toolchain/templating`.
 *
 * @module
 * @internal
 */
import type { BuildTemplate } from "ttunlov:platform/build";
import type { Architecture, OperatingSystem } from "ttunlov:platform/operating-system";
import type {
  ResolvedTarget,
  TargetArchitecture,
  TargetPlatform,
  TargetSlice,
} from "ttunlov:toolchain/targeting";
import type {
  TemplateEntry,
  TemplateStoreInstallOptions,
} from "ttunlov:toolchain/_templating/types";
import { TTUNLOV_REPOSITORY_URL, TTUNLOV_VERSION } from "ttunlov:platform/build";
import {
  assertNonEmptyString,
  assertOptionalNonEmptyString,
} from "ttunlov:toolchain/_internal/validation";
import { resolveTarget, TARGET_ARCHITECTURES, TARGET_PLATFORMS } from "ttunlov:toolchain/targeting";

const PLATFORM_BY_NAME: ReadonlyMap<string, TargetPlatform> = new Map(
  Object.values(TARGET_PLATFORMS).map((platform) => [platform, platform]),
);
const ARCHITECTURE_BY_NAME: ReadonlyMap<string, TargetArchitecture> = new Map(
  Object.values(TARGET_ARCHITECTURES).map((architecture) => [architecture, architecture]),
);

const CONCRETE_ARCHITECTURES: readonly Architecture[] = [
  TARGET_ARCHITECTURES.x86_64,
  TARGET_ARCHITECTURES.x86,
  TARGET_ARCHITECTURES.arm64,
  TARGET_ARCHITECTURES.arm32,
];

function buildSliceByTripleMap(): ReadonlyMap<string, TargetSlice> {
  const entries = new Map<string, TargetSlice>();
  for (const platform of Object.values(TARGET_PLATFORMS)) {
    for (const architecture of CONCRETE_ARCHITECTURES) {
      try {
        const resolved = resolveTarget(platform, architecture);
        const slice = resolved.slices[0];
        if (slice !== undefined) {
          entries.set(slice.clangTriple, slice);
        }
      } catch {
        // Unsupported (platform, architecture) combinations are skipped.
      }
    }
  }
  return entries;
}

const SLICE_BY_TRIPLE: ReadonlyMap<string, TargetSlice> = /* #__PURE__ */ buildSliceByTripleMap();

/**
 * Formats a concrete `(platform, architecture)` pair as `<platform>/<architecture>`.
 */
export function formatTemplateTarget(
  platform: OperatingSystem,
  architecture: Architecture,
): string {
  return `${platform}/${architecture}`;
}

/**
 * Extracts concrete architecture slices from a `ResolvedTarget` or `TargetSlice`.
 */
export function resolveTargetSlices(target: ResolvedTarget | TargetSlice): readonly TargetSlice[] {
  return "slices" in target ? target.slices : [target];
}

/**
 * Looks up the concrete `TargetSlice` corresponding to a target triple string.
 */
export function lookupSliceByTriple(triple: string): TargetSlice | undefined {
  return SLICE_BY_TRIPLE.get(triple);
}

/**
 * Parses a `<platform>/<architecture>` target specifier (such as `"linux/x86-64"`
 * or `"macos/universal"`) into a `ResolvedTarget`.
 *
 * @param specifier Target string in `<platform>/<architecture>` format.
 * @returns Resolved target metadata and concrete architecture slices.
 * @throws `TargetError` When the parsed `(platform, architecture)` pair is unsupported.
 * @throws `TypeError` When `specifier` is empty or does not match `<platform>/<architecture>`.
 *
 * @example
 * ```ts
 * import { parseTemplateTarget } from "ttunlov:toolchain/templating";
 *
 * const target = parseTemplateTarget("linux/x86-64");
 * console.log(target.primaryTriple);
 * ```
 */
export function parseTemplateTarget(specifier: string): ResolvedTarget {
  assertNonEmptyString(specifier, "specifier");
  const trimmed = specifier.trim();
  const segments = trimmed.split("/");
  if (segments.length !== 2) {
    throw new TypeError(
      `Invalid target specifier '${specifier}': expected '<platform>/<architecture>'`,
    );
  }
  const [platformText = "", architectureText = ""] = segments;
  const platform = PLATFORM_BY_NAME.get(platformText);
  if (platform === undefined) {
    throw new TypeError(`Unknown target platform '${platformText}' in '${specifier}'`);
  }
  const architecture = ARCHITECTURE_BY_NAME.get(architectureText);
  if (architecture === undefined) {
    throw new TypeError(`Unknown target architecture '${architectureText}' in '${specifier}'`);
  }
  return resolveTarget(platform, architecture);
}

const TRAILING_SLASHES_PATTERN = /\/+$/u;
const LEADING_VERSION_PREFIX_PATTERN = /^v/u;
const DIGITS_ONLY_PATTERN = /^\d+$/u;

/**
 * Constructs the release archive download URL for `template`.
 *
 * @param template Release template manifest entry.
 * @param options Optional repository URL and version overrides.
 * @returns Full download URL for the template archive.
 * @throws `TypeError` When `template.archive`, `options.repositoryURL`, or `options.version` is empty.
 *
 * @example
 * ```ts
 * import { TTUNLOV_TEMPLATES } from "ttunlov:platform/build";
 * import { resolveTemplateDownloadURL } from "ttunlov:toolchain/templating";
 *
 * const first = TTUNLOV_TEMPLATES[0];
 * if (first !== undefined) {
 *   console.log(resolveTemplateDownloadURL(first));
 * }
 * ```
 */
export function resolveTemplateDownloadURL(
  template: BuildTemplate,
  options?: Pick<TemplateStoreInstallOptions, "repositoryURL" | "version">,
): string {
  assertNonEmptyString(template.archive, "template.archive");
  assertOptionalNonEmptyString(options?.repositoryURL, "options.repositoryURL");
  assertOptionalNonEmptyString(options?.version, "options.version");
  const baseURL = (options?.repositoryURL ?? TTUNLOV_REPOSITORY_URL).replace(
    TRAILING_SLASHES_PATTERN,
    "",
  );
  const version = (options?.version ?? TTUNLOV_VERSION).replace(LEADING_VERSION_PREFIX_PATTERN, "");
  return `${baseURL}/releases/download/v${version}/${template.archive}`;
}

function compareCoreVersionSegments(leftCore: string, rightCore: string): number {
  const leftParts = leftCore.split(".");
  const rightParts = rightCore.split(".");
  const segmentCount = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < segmentCount; index += 1) {
    const leftText = leftParts[index] ?? "0";
    const rightText = rightParts[index] ?? "0";
    const leftNumber = DIGITS_ONLY_PATTERN.test(leftText) ? Number(leftText) : Number.NaN;
    const rightNumber = DIGITS_ONLY_PATTERN.test(rightText) ? Number(rightText) : Number.NaN;
    if (!Number.isNaN(leftNumber) && !Number.isNaN(rightNumber)) {
      if (leftNumber !== rightNumber) {
        return leftNumber - rightNumber;
      }
      continue;
    }
    if (leftText !== rightText) {
      return leftText < rightText ? -1 : 1;
    }
  }
  return 0;
}

/**
 * Compares two version strings in ascending semantic-version order with lexical
 * fallback for non-numeric segments.
 */
export function compareTemplateVersions(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  const [leftCore = "", leftPrerelease] = left.split("-", 2);
  const [rightCore = "", rightPrerelease] = right.split("-", 2);
  const coreOrder = compareCoreVersionSegments(leftCore, rightCore);
  if (coreOrder !== 0) {
    return coreOrder;
  }
  if (leftPrerelease === rightPrerelease) {
    return 0;
  }
  if (leftPrerelease === undefined) {
    return 1;
  }
  if (rightPrerelease === undefined) {
    return -1;
  }
  return leftPrerelease < rightPrerelease ? -1 : 1;
}

/**
 * Deterministic comparator sorting template entries by version, then target, then triple.
 */
export function compareTemplateEntries(left: TemplateEntry, right: TemplateEntry): number {
  const versionOrder = compareTemplateVersions(left.version, right.version);
  if (versionOrder !== 0) {
    return versionOrder;
  }
  if (left.target !== right.target) {
    return left.target < right.target ? -1 : 1;
  }
  if (left.triple !== right.triple) {
    return left.triple < right.triple ? -1 : 1;
  }
  return 0;
}
