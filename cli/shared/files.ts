import type { Language } from "ttunlov:toolchain/languages";
import { glob, stat, walkDirectory } from "ttunlov:io/filesystem";
import { normalize } from "ttunlov:platform/path";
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

export type FileFilter = (filePath: string) => boolean;

export interface DiscoveredLanguageFile<LanguageType extends Language> {
  readonly filePath: string;
  readonly language: LanguageType;
}

function shouldDescendDirectory(entry: { readonly name: string }): boolean {
  return !IGNORED_DIRECTORY_NAMES.has(entry.name);
}

async function collectMatchingFiles(rootDirectory: string, filter?: FileFilter): Promise<string[]> {
  const results: string[] = [];
  for await (const entry of walkDirectory(rootDirectory, {
    shouldDescend: shouldDescendDirectory,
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
  const globPatterns = effectiveInputs.filter((input) => hasGlobSyntax(input));
  const literalInputs = effectiveInputs.filter((input) => !hasGlobSyntax(input));

  if (globPatterns.length > 0) {
    for await (const entry of glob(globPatterns, {
      baseDirectory,
      shouldDescend: shouldDescendDirectory,
    })) {
      if (entry.kind === "file" && (filter === undefined || filter(entry.path))) {
        seen.add(normalize(entry.path));
      }
    }
  }

  for (const input of literalInputs) {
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
    return language === undefined ? [] : [{ filePath, language }];
  });
}
