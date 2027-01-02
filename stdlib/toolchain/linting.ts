/**
 * Lints JavaScript, JSX, TypeScript, TSX, and Svelte
 * source code using `ttunlov`'s locked rule profile.
 *
 * @module ttunlov:toolchain/linting
 */
import type { Language } from "ttunlov:toolchain/languages";
import { detectLanguageFromExtension, LANGUAGES } from "ttunlov:toolchain/languages";

declare const $ttunlov_toolchain_linting_bridge: __TtunlovHostChannelBridge;

/**
 * Thrown when linting fails due to an unsupported language or internal linter
 * configuration error.
 *
 * @example
 * ```ts
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { lint, LintError } from "ttunlov:toolchain/linting";
 *
 * try {
 *   const diagnostics = lint("export const x = 1;", LANGUAGES.typescript);
 *   console.log(diagnostics.length);
 * } catch (error: unknown) {
 *   if (error instanceof LintError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class LintError extends Error {
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "LintError";
  }
}

/**
 * Subset of `LANGUAGES` from `ttunlov:toolchain/languages` supported by
 * `lint()`.
 *
 * @example
 * ```ts
 * import type { LintLanguage } from "ttunlov:toolchain/linting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const language: LintLanguage = LANGUAGES.typescript;
 * console.log(language);
 * ```
 */
export type LintLanguage =
  | typeof LANGUAGES.javascript
  | typeof LANGUAGES.jsx
  | typeof LANGUAGES.typescript
  | typeof LANGUAGES.tsx
  | typeof LANGUAGES.svelte;

const LINT_LANGUAGE_SET: ReadonlySet<Language> = new Set<LintLanguage>([
  LANGUAGES.javascript,
  LANGUAGES.jsx,
  LANGUAGES.typescript,
  LANGUAGES.tsx,
  LANGUAGES.svelte,
]);

/**
 * Type guard returning `true` when `language` is supported by `lint()`.
 *
 * @param language Language identifier from `ttunlov:toolchain/languages`.
 * @returns Whether `language` is a `LintLanguage`.
 *
 * @example
 * ```ts
 * import { detectLanguageFromExtension } from "ttunlov:toolchain/languages";
 * import { isLintLanguage } from "ttunlov:toolchain/linting";
 *
 * const language = detectLanguageFromExtension("src/App.svelte");
 * if (language !== undefined && isLintLanguage(language)) {
 *   console.log(language);
 * }
 * ```
 */
export function isLintLanguage(language: Language): language is LintLanguage {
  return LINT_LANGUAGE_SET.has(language);
}

/**
 * A single lint diagnostic reported by `lint()`.
 *
 * @example
 * ```ts
 * import type { LintDiagnostic } from "ttunlov:toolchain/linting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { lint } from "ttunlov:toolchain/linting";
 *
 * const diagnostics: readonly LintDiagnostic[] = lint("if (a == b) {}", LANGUAGES.typescript);
 * for (const diagnostic of diagnostics) {
 *   console.log(diagnostic.line, diagnostic.column, diagnostic.ruleCode, diagnostic.message);
 * }
 * ```
 */
export interface LintDiagnostic {
  /** 1-based column number (UTF-8 byte offset within the line) of the primary diagnostic span. */
  readonly column: number;
  /** Optional remediation hint when provided by the rule. */
  readonly help?: string;
  /** 1-based line number of the primary diagnostic span. */
  readonly line: number;
  /** Human-readable diagnostic message. */
  readonly message: string;
  /** Canonical rule identifier (for example `"no-debugger"` or `"eqeqeq"`). */
  readonly ruleCode: string;
}

/**
 * Optional metadata passed to `lint()`.
 *
 * @example
 * ```ts
 * import type { LintOptions } from "ttunlov:toolchain/linting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { lint } from "ttunlov:toolchain/linting";
 *
 * const options: LintOptions = { filePath: "types/global.d.ts" };
 * const diagnostics = lint("declare const value: string;\n", LANGUAGES.typescript, options);
 * console.log(diagnostics.length);
 * ```
 */
export interface LintOptions {
  /** Optional file path used to apply file-pattern rule overrides (such as `*.d.ts` and `*.test.ts`). */
  readonly filePath?: string;
}

/**
 * Single file entry passed to `lintFiles()`.
 *
 * @example
 * ```ts
 * import type { FileLintEntry } from "ttunlov:toolchain/linting";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const entry: FileLintEntry = {
 *   filePath: "src/mod.ts",
 *   language: LANGUAGES.typescript,
 * };
 * console.log(entry.filePath);
 * ```
 */
export interface FileLintEntry {
  /** Path to the source file on disk. */
  readonly filePath: string;
  /** Optional explicit `LintLanguage` override. Auto-detected from `filePath` when omitted. */
  readonly language?: LintLanguage;
}

/**
 * Linting outcome for a single file returned by `lintFiles()`.
 *
 * @example
 * ```ts
 * import type { FileLintResult } from "ttunlov:toolchain/linting";
 * import { lintFiles } from "ttunlov:toolchain/linting";
 *
 * const results: readonly FileLintResult[] = await lintFiles([{ filePath: "src/mod.ts" }]);
 * console.log(results[0]?.diagnostics.length);
 * ```
 */
export interface FileLintResult {
  /** Diagnostics reported for `filePath` (empty when clean). */
  readonly diagnostics: readonly LintDiagnostic[];
  /** File path matching the corresponding input `FileLintEntry`. */
  readonly filePath: string;
}

const LINT_CHANNEL = $ttunlov_create_host_channel(
  typeof $ttunlov_toolchain_linting_bridge === "undefined"
    ? undefined
    : $ttunlov_toolchain_linting_bridge,
  {
    defaultErrorName: "LintError",
    errorConstructors: {
      LintError,
      TypeError,
    },
  },
);

/**
 * Lints `source` using `ttunlov`'s built-in lint profile
 * (`correctness`, `suspicious`, `perf`, and `pedantic`, plus selected
 * non-contradictory `restriction` rules including `no-var`,
 * `typescript/no-explicit-any`, and `typescript/no-non-null-assertion`).
 *
 * @param source Source text to lint.
 * @param language Explicit `LintLanguage` from `LANGUAGES` (`ttunlov:toolchain/languages`).
 * @param options Optional metadata such as `filePath` for rule overrides.
 * @returns Readonly array of `LintDiagnostic` entries (empty when clean).
 * @supports native
 * @throws `LintError` When the built-in linter fails to initialize.
 * @throws `TypeError` When `language` is not a supported `LintLanguage`.
 *
 * @example
 * ```ts
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 * import { lint } from "ttunlov:toolchain/linting";
 *
 * const diagnostics = lint("export const flag = 1 == 2;\n", LANGUAGES.typescript);
 * console.log(diagnostics.map((item) => item.ruleCode));
 * ```
 */
export function lint(
  source: string,
  language: LintLanguage,
  options?: LintOptions,
): readonly LintDiagnostic[] {
  const response = LINT_CHANNEL.call<{ readonly diagnostics: readonly LintDiagnostic[] }>("lint", {
    source,
    language,
    ...(options?.filePath === undefined ? {} : { filePath: options.filePath }),
  });
  return response.diagnostics;
}

function resolveFileLintEntries(
  entries: readonly FileLintEntry[],
): readonly { readonly filePath: string; readonly language: LintLanguage }[] {
  return entries.map((entry) => {
    const resolvedLanguage = entry.language ?? detectLanguageFromExtension(entry.filePath);
    if (resolvedLanguage === undefined || !isLintLanguage(resolvedLanguage)) {
      throw new TypeError(`Unsupported lint language for '${entry.filePath}'`);
    }
    return {
      filePath: entry.filePath,
      language: resolvedLanguage,
    };
  });
}

/**
 * Lints a batch of files from disk in parallel across native OS threads,
 * preserving input order. When `entry.language` is omitted, it is detected
 * from `entry.filePath` via `detectLanguageFromExtension()`.
 *
 * @param entries Readonly list of files to lint.
 * @returns Promise resolving to per-file `FileLintResult` entries in input order.
 * @supports native
 * @throws `LintError` If any file cannot be read or the linter fails to initialize.
 * @throws `TypeError` If any entry has an undetectable or unsupported `LintLanguage`.
 *
 * @example
 * ```ts
 * import { lintFiles } from "ttunlov:toolchain/linting";
 *
 * const results = await lintFiles([{ filePath: "src/mod.ts" }]);
 * const diagnosticCount = results.reduce((sum, entry) => sum + entry.diagnostics.length, 0);
 * console.log(diagnosticCount);
 * ```
 */
export function lintFiles(entries: readonly FileLintEntry[]): Promise<readonly FileLintResult[]> {
  try {
    const resolvedEntries = resolveFileLintEntries(entries);
    if (resolvedEntries.length === 0) {
      return Promise.resolve([]);
    }
    const response = LINT_CHANNEL.call<{ readonly results: readonly FileLintResult[] }>(
      "lint_files",
      { entries: resolvedEntries },
    );
    return Promise.resolve(response.results);
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
