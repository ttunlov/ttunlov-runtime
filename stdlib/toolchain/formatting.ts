/**
 * Formats and checks source code across
 * JavaScript, TypeScript, JSX, TSX, CSS, SCSS, Less, JSON, JSONC, JSON5, and
 * TOML.
 *
 * @module ttunlov:toolchain/formatting
 */
import type { Language } from "ttunlov:toolchain/languages";
import { detectLanguageFromExtension, LANGUAGES } from "ttunlov:toolchain/languages";

declare const $ttunlov_toolchain_formatting_bridge: __TtunlovHostChannelBridge;

/**
 * Thrown when source formatting fails due to a syntax error or unsupported
 * language.
 *
 * @example
 * ```ts
 * import { format, FormatError } from "ttunlov:toolchain/formatting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * try {
 *   format("const = ;", LANGUAGES.typescript);
 * } catch (error: unknown) {
 *   if (error instanceof FormatError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class FormatError extends Error {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FormatError";
  }
}

/**
 * Subset of `LANGUAGES` from `ttunlov:toolchain/languages` supported by
 * `format()` and `check()`.
 *
 * @example
 * ```ts
 * import type { FormatLanguage } from "ttunlov:toolchain/formatting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const language: FormatLanguage = LANGUAGES.typescript;
 * console.log(language);
 * ```
 */
export type FormatLanguage =
  | typeof LANGUAGES.javascript
  | typeof LANGUAGES.jsx
  | typeof LANGUAGES.typescript
  | typeof LANGUAGES.tsx
  | typeof LANGUAGES.css
  | typeof LANGUAGES.scss
  | typeof LANGUAGES.less
  | typeof LANGUAGES.json
  | typeof LANGUAGES.jsonc
  | typeof LANGUAGES.json5
  | typeof LANGUAGES.toml;

const FORMAT_LANGUAGE_SET: ReadonlySet<Language> = new Set<FormatLanguage>([
  LANGUAGES.javascript,
  LANGUAGES.jsx,
  LANGUAGES.typescript,
  LANGUAGES.tsx,
  LANGUAGES.css,
  LANGUAGES.scss,
  LANGUAGES.less,
  LANGUAGES.json,
  LANGUAGES.jsonc,
  LANGUAGES.json5,
  LANGUAGES.toml,
]);

/**
 * Type guard returning `true` when `language` is supported by `format()`.
 *
 * @param language Language identifier from `ttunlov:toolchain/languages`.
 * @returns Whether `language` is a `FormatLanguage`.
 *
 * @example
 * ```ts
 * import { isFormatLanguage } from "ttunlov:toolchain/formatting";
 * import { detectLanguageFromExtension } from "ttunlov:toolchain/languages";
 *
 * const language = detectLanguageFromExtension("src/mod.ts");
 * if (language !== undefined && isFormatLanguage(language)) {
 *   console.log(language);
 * }
 * ```
 */
export function isFormatLanguage(language: Language): language is FormatLanguage {
  return FORMAT_LANGUAGE_SET.has(language);
}

/**
 * Single file entry passed to `formatFiles()` or `checkFiles()`.
 *
 * @example
 * ```ts
 * import type { FileFormatEntry } from "ttunlov:toolchain/formatting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const entry: FileFormatEntry = {
 *   filePath: "src/mod.ts",
 *   language: LANGUAGES.typescript,
 * };
 * console.log(entry.filePath);
 * ```
 */
export interface FileFormatEntry {
  /** Path to the source file on disk. */
  readonly filePath: string;
  /** Optional explicit `FormatLanguage` override. Auto-detected from `filePath` when omitted. */
  readonly language?: FormatLanguage;
}

/**
 * Formatting or check outcome for a single file returned by `formatFiles()` or `checkFiles()`.
 *
 * @example
 * ```ts
 * import type { FileFormatResult } from "ttunlov:toolchain/formatting";
 * import { checkFiles } from "ttunlov:toolchain/formatting";
 *
 * const results: readonly FileFormatResult[] = await checkFiles([{ filePath: "src/mod.ts" }]);
 * console.log(results[0]?.changed);
 * ```
 */
export interface FileFormatResult {
  /** Whether the file's formatted output differs from its content on disk. */
  readonly changed: boolean;
  /** File path matching the corresponding input `FileFormatEntry`. */
  readonly filePath: string;
}

const FORMAT_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_formatting_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_formatting_bridge,
  {
    defaultErrorName: "FormatError",
    errorConstructors: {
      FormatError,
      TypeError,
    },
  },
);

/**
 * Formats `source` according to `language`.
 *
 * @param source Source text to format.
 * @param language Explicit `FormatLanguage` from `LANGUAGES` (`ttunlov:toolchain/languages`).
 * @returns Formatted source text.
 * @supports native
 * @throws `FormatError` When `source` contains syntax errors that prevent formatting.
 * @throws `TypeError` When `language` is not a supported `FormatLanguage`.
 *
 * @example
 * ```ts
 * import { format } from "ttunlov:toolchain/formatting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const formatted = format("const   x:number=1", LANGUAGES.typescript);
 * console.log(formatted); // "const x: number = 1;\n"
 * ```
 */
export function format(source: string, language: FormatLanguage): string {
  const response = FORMAT_CHANNEL.call<{ readonly output: string }>("format", {
    source,
    language,
  });
  return response.output;
}

/**
 * Reports whether `source` is already formatted according to `language`.
 *
 * @param source Source text to check.
 * @param language Explicit `FormatLanguage` from `LANGUAGES` (`ttunlov:toolchain/languages`).
 * @returns `true` if `format(source, language) === source`, otherwise `false`.
 * @supports native
 * @throws `FormatError` When `source` contains syntax errors that prevent formatting.
 * @throws `TypeError` When `language` is not a supported `FormatLanguage`.
 *
 * @example
 * ```ts
 * import { check } from "ttunlov:toolchain/formatting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * console.log(check("const x = 1;\n", LANGUAGES.typescript)); // true
 * console.log(check("const   x=1", LANGUAGES.typescript)); // false
 * ```
 */
export function check(source: string, language: FormatLanguage): boolean {
  return format(source, language) === source;
}

function resolveFileFormatEntries(
  entries: readonly FileFormatEntry[],
): readonly { readonly filePath: string; readonly language: FormatLanguage }[] {
  return entries.map((entry) => {
    const resolvedLanguage = entry.language ?? detectLanguageFromExtension(entry.filePath);
    if (resolvedLanguage === undefined || !isFormatLanguage(resolvedLanguage)) {
      throw new TypeError(`Unsupported format language for '${entry.filePath}'`);
    }
    return {
      filePath: entry.filePath,
      language: resolvedLanguage,
    };
  });
}

function runFormatBatch(
  operation: "format_files" | "check_files",
  entries: readonly FileFormatEntry[],
): Promise<readonly FileFormatResult[]> {
  try {
    const resolvedEntries = resolveFileFormatEntries(entries);
    if (resolvedEntries.length === 0) {
      return Promise.resolve([]);
    }
    const response = FORMAT_CHANNEL.call<{ readonly results: readonly FileFormatResult[] }>(
      operation,
      { entries: resolvedEntries },
    );
    return Promise.resolve(response.results);
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Formats a batch of files on disk in parallel across native OS threads,
 * writing only files whose formatted output changed. When `entry.language` is
 * omitted, it is detected from `entry.filePath` via `detectLanguageFromExtension()`.
 *
 * @param entries Readonly list of files to format.
 * @returns Promise resolving to per-file `FileFormatResult` entries in input order.
 * @supports native
 * @throws `FormatError` If any file cannot be read, parsed, formatted, or written.
 * @throws `TypeError` If any entry has an undetectable or unsupported `FormatLanguage`.
 *
 * @example
 * ```ts
 * import { formatFiles } from "ttunlov:toolchain/formatting";
 *
 * const results = await formatFiles([{ filePath: "src/mod.ts" }]);
 * console.log(results.filter((entry) => entry.changed).length);
 * ```
 */
export function formatFiles(
  entries: readonly FileFormatEntry[],
): Promise<readonly FileFormatResult[]> {
  return runFormatBatch("format_files", entries);
}

/**
 * Checks whether a batch of files on disk are already formatted in parallel
 * across native OS threads without modifying any files. When `entry.language`
 * is omitted, it is detected from `entry.filePath` via `detectLanguageFromExtension()`.
 *
 * @param entries Readonly list of files to check.
 * @returns Promise resolving to per-file `FileFormatResult` entries in input order (`changed: true` means unformatted).
 * @supports native
 * @throws `FormatError` If any file cannot be read, parsed, or formatted.
 * @throws `TypeError` If any entry has an undetectable or unsupported `FormatLanguage`.
 *
 * @example
 * ```ts
 * import { checkFiles } from "ttunlov:toolchain/formatting";
 *
 * const results = await checkFiles([{ filePath: "src/mod.ts" }]);
 * const unformatted = results.filter((entry) => entry.changed);
 * console.log(unformatted.length);
 * ```
 */
export function checkFiles(
  entries: readonly FileFormatEntry[],
): Promise<readonly FileFormatResult[]> {
  return runFormatBatch("check_files", entries);
}
