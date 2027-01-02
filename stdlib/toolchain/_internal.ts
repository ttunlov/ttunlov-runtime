/**
 * `ttunlov:toolchain/_internal`: Internal string validation and workspace file
 * discovery helpers shared across `ttunlov:toolchain/*` modules.
 *
 * @module
 * @internal
 */
import type { GlobMatcher } from "ttunlov:text/glob";
import type { Language } from "ttunlov:toolchain/languages";
import { glob, stat, walkDirectory } from "ttunlov:io/filesystem";
import { isAbsolute, isSubPath, join, normalize, relative } from "ttunlov:platform/path";
import { createGlobMatcher, hasGlobSyntax } from "ttunlov:text/glob";
import { detectLanguageFromExtension } from "ttunlov:toolchain/languages";

const IGNORED_DIRECTORY_NAMES: ReadonlySet<string> = new Set([
  ".git",
  ".ttunlov",
  "node_modules",
  "target",
  "dist",
  "vendor",
  "patches",
]);

/** Predicate determining whether a discovered file path should be included. */
export type FileFilter = (filePath: string) => boolean;

/** File path paired with the detected toolchain language. */
export interface DiscoveredLanguageFile<LanguageType extends Language> {
  readonly filePath: string;
  readonly language: LanguageType;
}

/** Configuration options for {@link discoverTargetFiles}. */
export interface DiscoverTargetFilesOptions {
  readonly baseDirectory?: string;
  readonly directoryFilter?: FileFilter;
  readonly exclude?: readonly string[];
  readonly filter?: FileFilter;
  readonly mapMissingPathError?: (input: string, cause: unknown) => Error;
}

interface ExcludeMatcher {
  readonly dispose: () => void;
  readonly isExcludedDirectory: (directoryPath: string) => boolean;
  readonly isExcludedFile: (filePath: string) => boolean;
}

function normalizeRelativePattern(pattern: string): string {
  return pattern.startsWith("./") ? pattern.slice(2) : pattern;
}

function createExcludeMatcher(
  exclude: readonly string[] | undefined,
  baseDirectory: string,
): ExcludeMatcher {
  if (exclude === undefined || exclude.length === 0) {
    return {
      dispose() {},
      isExcludedDirectory: () => false,
      isExcludedFile: () => false,
    };
  }

  const normalizedBase = normalize(baseDirectory);
  const excludedLiterals: string[] = [];
  const relativeGlobPatterns: string[] = [];
  const absoluteGlobPatterns: string[] = [];

  for (const entry of exclude) {
    if (hasGlobSyntax(entry)) {
      if (isAbsolute(entry)) {
        absoluteGlobPatterns.push(normalize(entry));
      } else {
        relativeGlobPatterns.push(normalizeRelativePattern(entry));
      }
    } else {
      excludedLiterals.push(normalize(isAbsolute(entry) ? entry : join(baseDirectory, entry)));
    }
  }

  const relativeGlobMatcher: GlobMatcher | undefined =
    relativeGlobPatterns.length > 0 ? createGlobMatcher(relativeGlobPatterns) : undefined;
  const absoluteGlobMatcher: GlobMatcher | undefined =
    absoluteGlobPatterns.length > 0 ? createGlobMatcher(absoluteGlobPatterns) : undefined;

  function isExcludedLiteral(candidatePath: string): boolean {
    return excludedLiterals.some((literal) => isSubPath(literal, candidatePath));
  }

  return {
    dispose() {
      relativeGlobMatcher?.[Symbol.dispose]();
      absoluteGlobMatcher?.[Symbol.dispose]();
    },
    isExcludedDirectory(directoryPath: string): boolean {
      return isExcludedLiteral(normalize(directoryPath));
    },
    isExcludedFile(filePath: string): boolean {
      const normalizedPath = normalize(filePath);
      if (isExcludedLiteral(normalizedPath)) {
        return true;
      }
      if (absoluteGlobMatcher !== undefined && absoluteGlobMatcher.test(normalizedPath)) {
        return true;
      }
      if (relativeGlobMatcher !== undefined) {
        const candidateRelative =
          isAbsolute(normalizedPath) === isAbsolute(normalizedBase)
            ? relative(normalizedBase, normalizedPath)
            : normalizedPath;
        if (relativeGlobMatcher.test(candidateRelative)) {
          return true;
        }
      }
      return false;
    },
  };
}

function shouldDescendDirectory(
  entry: { readonly name: string; readonly path: string },
  excludeMatcher: ExcludeMatcher,
): boolean {
  return (
    !IGNORED_DIRECTORY_NAMES.has(entry.name) && !excludeMatcher.isExcludedDirectory(entry.path)
  );
}

async function collectMatchingFiles(
  entries: Readonly<AsyncIterable<{ readonly kind: string; readonly path: string }>>,
  filter?: FileFilter,
): Promise<string[]> {
  const matches: string[] = [];
  for await (const entry of entries) {
    if (entry.kind === "file" && (filter === undefined || filter(entry.path))) {
      matches.push(normalize(entry.path));
    }
  }
  return matches;
}

async function discoverLiteralInput(
  input: string,
  baseDirectory: string,
  fileFilter: FileFilter | undefined,
  directoryFilter: FileFilter | undefined,
  excludeMatcher: ExcludeMatcher,
  mapMissingPathError: ((input: string, cause: unknown) => Error) | undefined,
): Promise<string[]> {
  const resolvedInput = isAbsolute(input) ? input : join(baseDirectory, input);
  let metadata;
  try {
    metadata = await stat(resolvedInput);
  } catch (error: unknown) {
    if (mapMissingPathError !== undefined) {
      throw mapMissingPathError(input, error);
    }
    throw new Error(`Path does not exist: '${input}'`, { cause: error });
  }
  if (metadata.kind === "file") {
    if (excludeMatcher.isExcludedFile(resolvedInput)) {
      return [];
    }
    return fileFilter === undefined || fileFilter(resolvedInput) ? [normalize(resolvedInput)] : [];
  }
  if (metadata.kind === "directory") {
    if (excludeMatcher.isExcludedDirectory(resolvedInput)) {
      return [];
    }
    return collectMatchingFiles(
      walkDirectory(resolvedInput, {
        shouldDescend: (entry) => shouldDescendDirectory(entry, excludeMatcher),
      }),
      (filePath) =>
        !excludeMatcher.isExcludedFile(filePath) &&
        (directoryFilter === undefined || directoryFilter(filePath)),
    );
  }
  return [];
}

/**
 * Discovers files from explicit paths, directories, and glob patterns while
 * skipping default ignored workspace directories and optional `exclude` entries.
 */
export async function discoverTargetFiles(
  inputs: readonly string[],
  options?: DiscoverTargetFilesOptions,
): Promise<readonly string[]> {
  const baseDirectory = options?.baseDirectory ?? ".";
  const fileFilter = options?.filter;
  const directoryFilter = options?.directoryFilter ?? fileFilter;
  const effectiveInputs = inputs.length > 0 ? inputs : [baseDirectory];
  const globPatterns = effectiveInputs.filter((input) => hasGlobSyntax(input));
  const literalInputs = effectiveInputs.filter((input) => !hasGlobSyntax(input));
  const excludeMatcher = createExcludeMatcher(options?.exclude, baseDirectory);

  try {
    const batches = await Promise.all([
      ...(globPatterns.length > 0
        ? [
            collectMatchingFiles(
              glob(globPatterns, {
                baseDirectory,
                shouldDescend: (entry) => shouldDescendDirectory(entry, excludeMatcher),
              }),
              (filePath) =>
                !excludeMatcher.isExcludedFile(filePath) &&
                (fileFilter === undefined || fileFilter(filePath)),
            ),
          ]
        : []),
      ...literalInputs.map((input) =>
        discoverLiteralInput(
          input,
          baseDirectory,
          fileFilter,
          directoryFilter,
          excludeMatcher,
          options?.mapMissingPathError,
        ),
      ),
    ]);
    return [...new Set(batches.flat())].toSorted();
  } finally {
    excludeMatcher.dispose();
  }
}

/**
 * Discovers workspace files matching a toolchain language type guard.
 */
export async function discoverFilesByLanguage<LanguageType extends Language>(
  inputs: readonly string[],
  guard: (language: Language) => language is LanguageType,
  baseDirectory = ".",
  exclude?: readonly string[],
): Promise<readonly DiscoveredLanguageFile<LanguageType>[]> {
  const languageByPath = new Map<string, LanguageType>();
  const filePaths = await discoverTargetFiles(inputs, {
    baseDirectory,
    ...(exclude === undefined ? {} : { exclude }),
    filter(filePath) {
      const language = detectLanguageFromExtension(filePath);
      if (language !== undefined && guard(language)) {
        languageByPath.set(normalize(filePath), language);
        return true;
      }
      return false;
    },
  });
  return filePaths.flatMap((filePath) => {
    const language = languageByPath.get(filePath);
    return language === undefined ? [] : [{ filePath, language }];
  });
}

/**
 * Asserts that `value` is a non-empty, non-whitespace string and returns it.
 *
 * @param value Candidate string value to validate.
 * @param fieldName Dotted field name used in the default `TypeError` message.
 * @param message Optional custom error message overriding the default.
 * @returns The validated `value`.
 * @throws `TypeError` When `value` is not a string or is empty after trimming.
 */
export function assertNonEmptyString(value: string, fieldName: string, message?: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(message ?? `Field ${fieldName} must be a non-empty string`);
  }
  return value;
}

/**
 * Asserts that `value`, when defined, is a non-empty, non-whitespace string.
 *
 * @param value Optional candidate string value to validate.
 * @param fieldName Dotted field name used in the `TypeError` message.
 * @returns The validated `value` or `undefined`.
 * @throws `TypeError` When `value` is defined and is not a non-empty string after trimming.
 */
export function assertOptionalNonEmptyString(
  value: string | undefined,
  fieldName: string,
): string | undefined {
  if (value !== undefined && (typeof value !== "string" || value.trim().length === 0)) {
    throw new TypeError(`Field ${fieldName} must be a non-empty string when provided`);
  }
  return value;
}

/**
 * Returns `true` when `path` exists on disk and matches `expectedKind`.
 */
export async function hasPathKind(
  path: string,
  expectedKind: "file" | "directory",
): Promise<boolean> {
  try {
    return (await stat(path)).kind === expectedKind;
  } catch {
    return false;
  }
}
