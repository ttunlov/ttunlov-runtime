/**
 * Shared source language identifiers and
 * file-extension detection for `ttunlov:toolchain/*` modules.
 *
 * @module ttunlov:toolchain/languages
 */
import { extname } from "ttunlov:platform/path";

/**
 * Canonical source language identifiers recognized across `ttunlov:toolchain/*`
 * modules (such as `ttunlov:toolchain/formatting` and `ttunlov:toolchain/linting`).
 *
 * @example
 * ```ts
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * console.log(LANGUAGES.typescript, LANGUAGES.svelte, LANGUAGES.toml);
 * ```
 */
export const LANGUAGES = {
  javascript: "javascript",
  jsx: "jsx",
  typescript: "typescript",
  tsx: "tsx",
  svelte: "svelte",
  css: "css",
  scss: "scss",
  less: "less",
  json: "json",
  jsonc: "jsonc",
  json5: "json5",
  toml: "toml",
} as const;

/**
 * Union of all canonical toolchain source language identifiers.
 *
 * @example
 * ```ts
 * import type { Language } from "ttunlov:toolchain/languages";
 * import { LANGUAGES } from "ttunlov:toolchain/languages";
 *
 * const language: Language = LANGUAGES.typescript;
 * console.log(language);
 * ```
 */
export type Language = (typeof LANGUAGES)[keyof typeof LANGUAGES];

const EXTENSION_TO_LANGUAGE: Readonly<Record<string, Language>> = {
  ".js": LANGUAGES.javascript,
  ".mjs": LANGUAGES.javascript,
  ".cjs": LANGUAGES.javascript,
  ".jsx": LANGUAGES.jsx,
  ".ts": LANGUAGES.typescript,
  ".mts": LANGUAGES.typescript,
  ".cts": LANGUAGES.typescript,
  ".tsx": LANGUAGES.tsx,
  ".svelte": LANGUAGES.svelte,
  ".css": LANGUAGES.css,
  ".scss": LANGUAGES.scss,
  ".less": LANGUAGES.less,
  ".json": LANGUAGES.json,
  ".jsonc": LANGUAGES.jsonc,
  ".json5": LANGUAGES.json5,
  ".toml": LANGUAGES.toml,
};

/**
 * Infers a canonical `Language` from a file path's extension, or returns
 * `undefined` if the extension is unrecognized.
 *
 * @param filePath File path or filename to inspect (for example `"src/mod.ts"` or `"App.svelte"`).
 * @returns Detected `Language`, or `undefined` when unrecognized.
 *
 * @example
 * ```ts
 * import { detectLanguageFromExtension } from "ttunlov:toolchain/languages";
 *
 * console.log(detectLanguageFromExtension("src/app.tsx")); // "tsx"
 * console.log(detectLanguageFromExtension("src/App.svelte")); // "svelte"
 * console.log(detectLanguageFromExtension("ttunlov.toml")); // "toml"
 * console.log(detectLanguageFromExtension("README.md")); // undefined
 * ```
 */
export function detectLanguageFromExtension(filePath: string): Language | undefined {
  const extension = extname(filePath).toLowerCase();
  if (extension.length === 0) {
    return undefined;
  }
  return EXTENSION_TO_LANGUAGE[extension];
}
