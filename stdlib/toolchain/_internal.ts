/**
 * `ttunlov:toolchain/_internal`: Internal string validation and workspace file
 * discovery helpers shared across `ttunlov:toolchain/*` modules.
 *
 * @module
 * @internal
 */
import type { Language } from "ttunlov:toolchain/languages";
import { glob, stat, walkDirectory } from "ttunlov:io/filesystem";
import { isAbsolute, join, normalize } from "ttunlov:platform/path";
import { hasGlobSyntax } from "ttunlov:text/glob";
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
  readonly filter?: FileFilter;
  readonly mapMissingPathError?: (input: string, cause: unknown) => Error;
}

function shouldDescendDirectory(entry: { readonly name: string }): boolean {
  return !IGNORED_DIRECTORY_NAMES.has(entry.name);
}

async function collectMatchingFiles(
  entries: AsyncIterable<{ readonly kind: string; readonly path: string }>,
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
    return fileFilter === undefined || fileFilter(resolvedInput) ? [normalize(resolvedInput)] : [];
  }
  if (metadata.kind === "directory") {
    return collectMatchingFiles(
      walkDirectory(resolvedInput, { shouldDescend: shouldDescendDirectory }),
      directoryFilter,
    );
  }
  return [];
}

/**
 * Discovers files from explicit paths, directories, and glob patterns while
 * skipping default ignored workspace directories.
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

  const batches = await Promise.all([
    ...(globPatterns.length > 0
      ? [
          collectMatchingFiles(
            glob(globPatterns, {
              baseDirectory,
              shouldDescend: shouldDescendDirectory,
            }),
            fileFilter,
          ),
        ]
      : []),
    ...literalInputs.map((input) =>
      discoverLiteralInput(
        input,
        baseDirectory,
        fileFilter,
        directoryFilter,
        options?.mapMissingPathError,
      ),
    ),
  ]);
  return [...new Set(batches.flat())].toSorted();
}

/**
 * Discovers workspace files matching a toolchain language type guard.
 */
export async function discoverFilesByLanguage<LanguageType extends Language>(
  inputs: readonly string[],
  guard: (language: Language) => language is LanguageType,
  baseDirectory = ".",
): Promise<readonly DiscoveredLanguageFile<LanguageType>[]> {
  const languageByPath = new Map<string, LanguageType>();
  const filePaths = await discoverTargetFiles(inputs, {
    baseDirectory,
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
