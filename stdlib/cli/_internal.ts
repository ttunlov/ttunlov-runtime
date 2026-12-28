/**
 * `ttunlov:cli/_internal`: Internal shared implementation for file-backed CLI
 * option loaders (`ttunlov:cli/json`, `ttunlov:cli/json5`, `ttunlov:cli/jsonc`,
 * `ttunlov:cli/toml`, `ttunlov:cli/yaml`).
 *
 * @module
 * @internal
 */
import type { FileOptionLoaderOptions, OptionLoader, OptionLoaderContext } from "ttunlov:cli/types";
import { exists, readText } from "ttunlov:io/filesystem";

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function selectSection(
  document: unknown,
  sectionOption: FileOptionLoaderOptions["section"],
  context: OptionLoaderContext,
): Readonly<Record<string, unknown>> | undefined {
  const resolvedSection =
    typeof sectionOption === "function" ? sectionOption(context) : sectionOption;
  const segments =
    resolvedSection === undefined
      ? []
      : typeof resolvedSection === "string"
        ? [resolvedSection]
        : resolvedSection;

  let current: unknown = document;
  for (const segment of segments) {
    if (!isPlainRecord(current)) {
      return undefined;
    }
    current = current[segment];
  }
  return isPlainRecord(current) ? current : undefined;
}

function applyKeyMapping(
  values: Readonly<Record<string, unknown>>,
  mapKey: ((key: string) => string) | undefined,
): Readonly<Record<string, unknown>> {
  if (mapKey === undefined) {
    return values;
  }
  const mapped: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(values)) {
    mapped[mapKey(key)] = entryValue;
  }
  return mapped;
}

/**
 * Creates an `OptionLoader` that reads, parses, selects a section from, maps
 * keys on, and optionally transforms a configuration file.
 *
 * @param formatName Human-readable format name (e.g. `"JSON"`, `"TOML"`).
 * @param parseText Parser function converting file text into a document value.
 * @param options File path, optional nested section, and transform settings.
 * @returns An `OptionLoader` compatible with `parseCommand()` and `runCommand()`.
 */
export function createFileOptionLoader(
  formatName: string,
  parseText: (source: string) => unknown,
  options: FileOptionLoaderOptions,
): OptionLoader {
  void formatName;
  return async (
    context: OptionLoaderContext,
  ): Promise<Readonly<Record<string, unknown>> | undefined> => {
    const resolvedPath =
      typeof options.path === "function" ? await options.path(context) : options.path;
    if (resolvedPath === undefined || resolvedPath.length === 0) {
      return undefined;
    }
    if (options.isRequired !== true && !(await exists(resolvedPath))) {
      return undefined;
    }
    const parsedDocument: unknown = parseText(await readText(resolvedPath));
    const section = selectSection(parsedDocument, options.section, context);
    if (section === undefined) {
      return undefined;
    }
    const mapped = applyKeyMapping(section, options.mapKey);
    return options.transform !== undefined ? options.transform(mapped, context) : mapped;
  };
}
