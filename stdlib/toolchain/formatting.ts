/**
 * `ttunlov:toolchain/formatting`: Formats and checks source code using the built-in
 * `oxc_formatter` engine (`oxfmt`) across JavaScript, TypeScript, JSX, TSX,
 * CSS, SCSS, Less, JSON, JSONC, JSON5, and TOML.
 */
import type { Language } from "ttunlov:toolchain/languages";
import { LANGUAGES } from "ttunlov:toolchain/languages";

// oxlint-disable-next-line no-underscore-dangle
declare const __ttunlov_toolchain_format_bridge: __TtunlovHostChannelBridge;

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
  constructor(message?: string, options?: ErrorOptions) {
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
 * const language = detectLanguageFromExtension("src/main.ts");
 * if (language !== undefined && isFormatLanguage(language)) {
 *   console.log(language);
 * }
 * ```
 */
export function isFormatLanguage(language: Language): language is FormatLanguage {
  return FORMAT_LANGUAGE_SET.has(language);
}

const FORMAT_CHANNEL = __ttunlov_create_host_channel(
  typeof __ttunlov_toolchain_format_bridge === "undefined"
    ? undefined
    : __ttunlov_toolchain_format_bridge,
  {
    defaultErrorName: "FormatError",
    errorConstructors: {
      FormatError,
      TypeError,
    },
  },
);

/**
 * Formats `source` according to `language` using the built-in `oxc_formatter`
 * engine (`oxfmt`).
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
