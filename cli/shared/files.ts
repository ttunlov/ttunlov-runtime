import type { Language } from "ttunlov:toolchain/languages";
import { createDirectory, stat, walkDirectory } from "ttunlov:io/filesystem";
import { dirname, normalize, relative } from "ttunlov:platform/path";
import { hasGlobSyntax, test as matchesGlob } from "ttunlov:text/glob";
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

export type FileFilter = (filePath: string) => boolean;

export interface DiscoveredLanguageFile<LanguageType extends Language> {
  readonly filePath: string;
  readonly language: LanguageType;
}

async function collectMatchingFiles(rootDirectory: string, filter?: FileFilter): Promise<string[]> {
  const results: string[] = [];
  for await (const entry of walkDirectory(rootDirectory, {
    shouldDescend(directoryEntry) {
      return !IGNORED_DIRECTORY_NAMES.has(directoryEntry.name);
    },
  })) {
    if (entry.kind === "file" && (filter === undefined || filter(entry.path))) {
      results.push(entry.path);
    }
  }
  return results;
}

export async function discoverTargetFiles(
  inputs: readonly string[],
  filter?: FileFilter,
  baseDirectory = ".",
): Promise<readonly string[]> {
  const effectiveInputs = inputs.length > 0 ? inputs : [baseDirectory];
  const seen = new Set<string>();
  let cachedBaseFiles: string[] | null = null;

  for (const input of effectiveInputs) {
    if (hasGlobSyntax(input)) {
      cachedBaseFiles ??= await collectMatchingFiles(baseDirectory, filter);
      for (const candidate of cachedBaseFiles) {
        if (
          matchesGlob(input, relative(baseDirectory, candidate)) ||
          matchesGlob(input, candidate)
        ) {
          seen.add(normalize(candidate));
        }
      }
      continue;
    }

    let metadata;
    try {
      metadata = await stat(input);
    } catch (error: unknown) {
      throw new Error(`Path does not exist: '${input}'`, { cause: error });
    }
    if (metadata.kind === "file" && (filter === undefined || filter(input))) {
      seen.add(normalize(input));
    } else if (metadata.kind === "directory") {
      for (const filePath of await collectMatchingFiles(input, filter)) {
        seen.add(normalize(filePath));
      }
    }
  }

  return [...seen].toSorted();
}

export async function discoverFilesByLanguage<LanguageType extends Language>(
  inputs: readonly string[],
  guard: (language: Language) => language is LanguageType,
  baseDirectory = ".",
): Promise<readonly DiscoveredLanguageFile<LanguageType>[]> {
  const languageByPath = new Map<string, LanguageType>();
  const filePaths = await discoverTargetFiles(
    inputs,
    (filePath) => {
      const language = detectLanguageFromExtension(filePath);
      if (language !== undefined && guard(language)) {
        languageByPath.set(normalize(filePath), language);
        return true;
      }
      return false;
    },
    baseDirectory,
  );
  return filePaths.flatMap((filePath) => {
    const language = languageByPath.get(filePath);
    return language !== undefined ? [{ filePath, language }] : [];
  });
}

/**
 * Ensures that `directoryPath` exists and is a directory, creating any missing
 * parent directories along the way.
 *
 * @param directoryPath Path to the directory to ensure.
 * @returns Promise resolving once the directory exists.
 * @throws `Error` When `directoryPath` exists as a non-directory or cannot be created.
 */
export async function ensureDirectory(directoryPath: string): Promise<void> {
  if (directoryPath.length === 0 || directoryPath === ".") {
    return;
  }

  try {
    await createDirectory(directoryPath, { recursive: true });
  } catch (error: unknown) {
    let existingKind: string | undefined;
    try {
      existingKind = (await stat(directoryPath)).kind;
    } catch {
      existingKind = undefined;
    }
    if (existingKind !== undefined && existingKind !== "directory") {
      throw new Error(`Path exists and is not a directory: '${directoryPath}'`, { cause: error });
    }
    throw new Error(`Failed to create directory '${directoryPath}'`, { cause: error });
  }
}

/**
 * Ensures that the parent directory of `filePath` exists and is a directory.
 *
 * @param filePath Path to the file whose parent directory should be ensured.
 * @returns Promise resolving once the parent directory exists.
 * @throws `Error` When the parent directory exists as a non-directory or cannot be created.
 */
export async function ensureParentDirectory(filePath: string): Promise<void> {
  await ensureDirectory(dirname(filePath));
}
