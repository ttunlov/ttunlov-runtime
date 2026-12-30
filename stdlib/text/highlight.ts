/**
 * `ttunlov:text/highlight`: Syntax highlighting to HTML, ANSI terminal sequences, structured
 * tokens, and theme stylesheets.
 */
import type { Disposable, RGBAColor } from "ttunlov:shared/types";

export type { RGBAColor };

declare const $ttunlov_text_highlight_bridge: __TtunlovHostChannelBridge;

/**
 * Thrown when syntax highlighting fails due to an unknown language, unknown theme, invalid custom
 * grammar/theme definition, or disposed highlighter handle.
 *
 * @example
 * ```ts
 * import { HighlightError, renderHTML } from "ttunlov:text/highlight";
 *
 * try {
 *   renderHTML("const x = 1;", "unknown-lang");
 * } catch (error) {
 *   if (error instanceof HighlightError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class HighlightError extends Error {
  constructor(message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "HighlightError";
  }
}

/**
 * Styled syntax token emitted by `tokenize()`.
 *
 * @example
 * ```ts
 * import type { HighlightToken } from "ttunlov:text/highlight";
 * import { tokenize } from "ttunlov:text/highlight";
 *
 * const lines: readonly (readonly HighlightToken[])[] = tokenize("const count = 1;", "ts");
 * console.log(lines[0]?.[0]?.text);
 * ```
 */
export interface HighlightToken {
  /** Foreground token color. */
  readonly foreground: RGBAColor;
  /** Whether the token uses bold styling. */
  readonly isBold: boolean;
  /** Whether the token uses italic styling. */
  readonly isItalic: boolean;
  /** Whether the token uses underline styling. */
  readonly isUnderline: boolean;
  /** Raw source substring for this token. */
  readonly text: string;
}

/**
 * Metadata describing a supported syntax grammar.
 *
 * @example
 * ```ts
 * import type { LanguageInfo } from "ttunlov:text/highlight";
 * import { listLanguages } from "ttunlov:text/highlight";
 *
 * const languages: readonly LanguageInfo[] = listLanguages();
 * console.log(languages[0]?.name, languages[0]?.extensions);
 * ```
 */
export interface LanguageInfo {
  /** Recognized file extensions and short tokens (for example `["ts", "mts"]`). */
  readonly extensions: readonly string[];
  /** Human-readable grammar name (for example `"TypeScript"` or `"Rust"`). */
  readonly name: string;
}

/**
 * Options for `renderHTML()`.
 *
 * @example
 * ```ts
 * import type { HTMLHighlightOptions } from "ttunlov:text/highlight";
 *
 * const options: HTMLHighlightOptions = { theme: "OneHalfDark", classPrefix: "hl-" };
 * ```
 */
export interface HTMLHighlightOptions {
  /**
   * When set, emits CSS classes (`<span class="${classPrefix}...">`) instead of inline styles.
   *
   * @default `undefined`
   */
  readonly classPrefix?: string;
  /**
   * Theme name used for highlighting.
   *
   * @default `"OneHalfDark"` or the highlighter's `defaultTheme`
   */
  readonly theme?: string;
}

/**
 * Options for `renderANSI()`.
 *
 * @example
 * ```ts
 * import type { ANSIHighlightOptions } from "ttunlov:text/highlight";
 *
 * const options: ANSIHighlightOptions = { theme: "OneHalfDark", includeBackground: true };
 * ```
 */
export interface ANSIHighlightOptions {
  /**
   * Whether to emit 24-bit ANSI background escape codes.
   *
   * @default `false`
   */
  readonly includeBackground?: boolean;
  /**
   * Theme name used for highlighting.
   *
   * @default `"OneHalfDark"` or the highlighter's `defaultTheme`
   */
  readonly theme?: string;
}

/**
 * Options for `tokenize()`.
 *
 * @example
 * ```ts
 * import type { TokenizeOptions } from "ttunlov:text/highlight";
 *
 * const options: TokenizeOptions = { theme: "OneHalfDark" };
 * ```
 */
export interface TokenizeOptions {
  /**
   * Theme name used for highlighting.
   *
   * @default `"OneHalfDark"` or the highlighter's `defaultTheme`
   */
  readonly theme?: string;
}

/**
 * Options for `getThemeCSS()`.
 *
 * @example
 * ```ts
 * import type { ThemeCSSOptions } from "ttunlov:text/highlight";
 *
 * const options: ThemeCSSOptions = { classPrefix: "code-" };
 * ```
 */
export interface ThemeCSSOptions {
  /**
   * Class prefix matching `HTMLHighlightOptions.classPrefix`.
   *
   * @default `"hl-"`
   */
  readonly classPrefix?: string;
}

/**
 * Configuration for `createHighlighter()`.
 *
 * @example
 * ```ts
 * import type { HighlighterOptions } from "ttunlov:text/highlight";
 *
 * const options: HighlighterOptions = { defaultTheme: "OneHalfDark", classPrefix: "hl-" };
 * ```
 */
export interface HighlighterOptions {
  /**
   * Default CSS class prefix used by `renderHTML()` and `getThemeCSS()`.
   *
   * @default `"hl-"`
   */
  readonly classPrefix?: string;
  /**
   * Default theme name used when per-call options omit `theme`.
   *
   * @default `"OneHalfDark"`
   */
  readonly defaultTheme?: string;
  /**
   * Additional `.sublime-syntax` YAML grammar sources to register.
   *
   * @default `[]`
   */
  readonly syntaxes?: readonly string[];
  /**
   * Additional `.tmTheme` XML theme sources keyed by theme name.
   *
   * @default `{}`
   */
  readonly themes?: Readonly<Record<string, string>>;
}

/**
 * Reusable syntax highlighter handle configured with default theme, class prefix, and optional
 * custom syntaxes and themes.
 *
 * @example
 * ```ts
 * import type { Highlighter } from "ttunlov:text/highlight";
 * import { createHighlighter } from "ttunlov:text/highlight";
 *
 * using highlighter: Highlighter = createHighlighter({ defaultTheme: "OneHalfDark" });
 * console.log(highlighter.renderANSI("fn main() {}", "rust"));
 * ```
 */
export interface Highlighter extends Disposable {
  /** `true` once the highlighter has been disposed. */
  readonly disposed: boolean;
  /**
   * Generates CSS rules for `theme`.
   *
   * @param theme Optional theme name (defaults to the highlighter's `defaultTheme`).
   * @param options Optional CSS class prefix configuration.
   * @returns Generated CSS stylesheet text.
   */
  getThemeCSS(theme?: string, options?: ThemeCSSOptions): string;
  /**
   * Lists all languages registered in this highlighter.
   *
   * @returns Metadata for every registered language.
   */
  listLanguages(): readonly LanguageInfo[];
  /**
   * Lists all themes registered in this highlighter.
   *
   * @returns Registered theme names.
   */
  listThemes(): readonly string[];
  /**
   * Renders 24-bit ANSI terminal escape sequences for `code` in `language`.
   *
   * @param code Source code text to highlight.
   * @param language Language name, alias, or file extension.
   * @param options Optional theme and background rendering options.
   * @returns ANSI-highlighted text.
   */
  renderANSI(code: string, language: string, options?: ANSIHighlightOptions): string;
  /**
   * Renders highlighted HTML markup for `code` in `language`.
   *
   * @param code Source code text to highlight.
   * @param language Language name, alias, or file extension.
   * @param options Optional theme and CSS class prefix options.
   * @returns HTML markup for the highlighted code.
   */
  renderHTML(code: string, language: string, options?: HTMLHighlightOptions): string;
  /**
   * Tokenizes `code` into lines of styled `HighlightToken` entries.
   *
   * @param code Source code text to tokenize.
   * @param language Language name, alias, or file extension.
   * @param options Optional theme options.
   * @returns Array of lines, each containing its styled tokens.
   */
  tokenize(
    code: string,
    language: string,
    options?: TokenizeOptions,
  ): readonly (readonly HighlightToken[])[];
}

const highlightChannel = $ttunlov_create_host_channel(
  typeof $ttunlov_text_highlight_bridge === "undefined"
    ? undefined
    : $ttunlov_text_highlight_bridge,
  {
    defaultErrorName: "HighlightError",
    errorConstructors: {
      Error,
      HighlightError,
      TypeError,
    },
  },
);

function callRenderHTML(
  code: string,
  language: string,
  options?: HTMLHighlightOptions,
  handleId?: number,
): string {
  const response = highlightChannel.call<{ readonly html: string }>("render_html", {
    handleId,
    code: String(code),
    language: String(language),
    theme: options?.theme,
    classPrefix: options?.classPrefix,
  });
  return response.html;
}

function callRenderANSI(
  code: string,
  language: string,
  options?: ANSIHighlightOptions,
  handleId?: number,
): string {
  const response = highlightChannel.call<{ readonly ansi: string }>("render_ansi", {
    handleId,
    code: String(code),
    language: String(language),
    theme: options?.theme,
    includeBackground: options?.includeBackground === true,
  });
  return response.ansi;
}

function callTokenize(
  code: string,
  language: string,
  options?: TokenizeOptions,
  handleId?: number,
): readonly (readonly HighlightToken[])[] {
  const response = highlightChannel.call<{
    readonly lines: readonly (readonly HighlightToken[])[];
  }>("tokenize", {
    handleId,
    code: String(code),
    language: String(language),
    theme: options?.theme,
  });
  return response.lines;
}

function callGetThemeCSS(
  theme: string | undefined,
  options?: ThemeCSSOptions,
  handleId?: number,
): string {
  const response = highlightChannel.call<{ readonly css: string }>("theme_css", {
    handleId,
    theme,
    classPrefix: options?.classPrefix,
  });
  return response.css;
}

function callListLanguages(handleId?: number): readonly LanguageInfo[] {
  const response = highlightChannel.call<{ readonly languages: readonly LanguageInfo[] }>(
    "list_languages",
    {
      handleId,
    },
  );
  return response.languages;
}

function callListThemes(handleId?: number): readonly string[] {
  const response = highlightChannel.call<{ readonly themes: readonly string[] }>("list_themes", {
    handleId,
  });
  return response.themes;
}

/**
 * Creates a reusable `Highlighter` handle with shared defaults and optional custom syntaxes or
 * themes.
 *
 * @param options Default theme, CSS class prefix, and optional custom `.sublime-syntax` or `.tmTheme` sources.
 * @returns `Highlighter` handle implementing `Disposable`.
 * @throws `HighlightError` When a custom syntax, custom theme, or `defaultTheme` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { createHighlighter } from "ttunlov:text/highlight";
 *
 * using highlighter = createHighlighter({
 *   defaultTheme: "OneHalfDark",
 *   classPrefix: "hl-",
 * });
 * console.log(highlighter.renderHTML("const answer = 42;", "ts"));
 * ```
 */
export function createHighlighter(options?: HighlighterOptions): Highlighter {
  const created = highlightChannel.call<{ readonly handleId: number }>("create", {
    defaultTheme: options?.defaultTheme,
    classPrefix: options?.classPrefix,
    syntaxes: options?.syntaxes ? [...options.syntaxes] : [],
    themes: options?.themes ?? {},
  });
  const handleId = created.handleId;
  let isDisposed = false;

  return {
    get disposed(): boolean {
      return isDisposed;
    },
    renderHTML(code: string, language: string, callOptions?: HTMLHighlightOptions): string {
      return callRenderHTML(code, language, callOptions, handleId);
    },
    renderANSI(code: string, language: string, callOptions?: ANSIHighlightOptions): string {
      return callRenderANSI(code, language, callOptions, handleId);
    },
    tokenize(
      code: string,
      language: string,
      callOptions?: TokenizeOptions,
    ): readonly (readonly HighlightToken[])[] {
      return callTokenize(code, language, callOptions, handleId);
    },
    getThemeCSS(theme?: string, callOptions?: ThemeCSSOptions): string {
      return callGetThemeCSS(theme, callOptions, handleId);
    },
    listLanguages(): readonly LanguageInfo[] {
      return callListLanguages(handleId);
    },
    listThemes(): readonly string[] {
      return callListThemes(handleId);
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      highlightChannel.call<Record<string, never>>("dispose", { handleId });
    },
  };
}

/**
 * Renders syntax-highlighted HTML markup for `code` in `language`.
 *
 * @param code Source code text to highlight.
 * @param language Language name or extension token (for example `"ts"`, `"rust"`, `"svelte"`).
 * @param options Optional `theme` and CSS `classPrefix`.
 * @returns Highlighted HTML string.
 * @throws `HighlightError` When `language` or `theme` is unknown.
 * @supports native
 *
 * @example
 * ```ts
 * import { renderHTML } from "ttunlov:text/highlight";
 *
 * const html = renderHTML("const x = 42;", "ts", { classPrefix: "hl-" });
 * console.log(html);
 * ```
 */
export function renderHTML(code: string, language: string, options?: HTMLHighlightOptions): string {
  return callRenderHTML(code, language, options);
}

/**
 * Renders 24-bit ANSI terminal escape sequences for `code` in `language`.
 *
 * @param code Source code text to highlight.
 * @param language Language name or extension token (for example `"ts"`, `"rust"`, `"bash"`).
 * @param options Optional `theme` and `includeBackground` toggle.
 * @returns ANSI-escaped string terminated with a reset sequence.
 * @throws `HighlightError` When `language` or `theme` is unknown.
 * @supports native
 *
 * @example
 * ```ts
 * import { renderANSI } from "ttunlov:text/highlight";
 *
 * console.log(renderANSI("fn main() {}", "rust"));
 * ```
 */
export function renderANSI(code: string, language: string, options?: ANSIHighlightOptions): string {
  return callRenderANSI(code, language, options);
}

/**
 * Tokenizes `code` into lines of styled `HighlightToken` entries.
 *
 * @param code Source code text to tokenize.
 * @param language Language name or extension token.
 * @param options Optional `theme`.
 * @returns Array of lines, each containing an array of styled `HighlightToken` objects.
 * @throws `HighlightError` When `language` or `theme` is unknown.
 * @supports native
 *
 * @example
 * ```ts
 * import { tokenize } from "ttunlov:text/highlight";
 *
 * const lines = tokenize("let count = 0;", "ts");
 * console.log(lines[0]?.length);
 * ```
 */
export function tokenize(
  code: string,
  language: string,
  options?: TokenizeOptions,
): readonly (readonly HighlightToken[])[] {
  return callTokenize(code, language, options);
}

/**
 * Generates CSS rules for `theme` matching the class names emitted by `renderHTML()` with
 * `classPrefix`.
 *
 * @param theme Embedded theme name (for example `"OneHalfDark"` or `"InspiredGitHub"`).
 * @param options Optional `classPrefix` (defaults to `"hl-"`).
 * @returns CSS stylesheet text.
 * @throws `HighlightError` When `theme` is unknown.
 * @supports native
 *
 * @example
 * ```ts
 * import { getThemeCSS } from "ttunlov:text/highlight";
 *
 * const css = getThemeCSS("OneHalfDark", { classPrefix: "hl-" });
 * console.log(css.length);
 * ```
 */
export function getThemeCSS(theme: string, options?: ThemeCSSOptions): string {
  return callGetThemeCSS(String(theme), options);
}

/**
 * Lists all built-in languages supported by `ttunlov:text/highlight`.
 *
 * @returns Sorted array of `LanguageInfo` entries.
 * @supports native
 *
 * @example
 * ```ts
 * import { listLanguages } from "ttunlov:text/highlight";
 *
 * const languages = listLanguages();
 * console.log(languages.map((entry) => entry.name));
 * ```
 */
export function listLanguages(): readonly LanguageInfo[] {
  return callListLanguages();
}

/**
 * Lists all built-in themes supported by `ttunlov:text/highlight`.
 *
 * @returns Sorted array of theme names.
 * @supports native
 *
 * @example
 * ```ts
 * import { listThemes } from "ttunlov:text/highlight";
 *
 * const themes = listThemes();
 * console.log(themes);
 * ```
 */
export function listThemes(): readonly string[] {
  return callListThemes();
}
