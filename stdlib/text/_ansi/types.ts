/** Shared ANSI color names, styling options, and styler interface definitions.
 *
 * @module ttunlov:text/_ansi/types
 * @internal
 */
import type { RGBColor } from "ttunlov:shared/types";

/**
 * Standard 16 ANSI color names (8 base colors and 8 bright variants).
 *
 * @example
 * ```ts
 * import { ANSI_COLOR, style } from "ttunlov:text/ansi";
 *
 * console.log(style("ready", { foreground: ANSI_COLOR.green }));
 * ```
 */
export const ANSI_COLOR: {
  readonly black: "black";
  readonly red: "red";
  readonly green: "green";
  readonly yellow: "yellow";
  readonly blue: "blue";
  readonly magenta: "magenta";
  readonly cyan: "cyan";
  readonly white: "white";
  readonly brightBlack: "brightBlack";
  readonly brightRed: "brightRed";
  readonly brightGreen: "brightGreen";
  readonly brightYellow: "brightYellow";
  readonly brightBlue: "brightBlue";
  readonly brightMagenta: "brightMagenta";
  readonly brightCyan: "brightCyan";
  readonly brightWhite: "brightWhite";
} = {
  black: "black",
  red: "red",
  green: "green",
  yellow: "yellow",
  blue: "blue",
  magenta: "magenta",
  cyan: "cyan",
  white: "white",
  brightBlack: "brightBlack",
  brightRed: "brightRed",
  brightGreen: "brightGreen",
  brightYellow: "brightYellow",
  brightBlue: "brightBlue",
  brightMagenta: "brightMagenta",
  brightCyan: "brightCyan",
  brightWhite: "brightWhite",
} as const;

/**
 * Named ANSI color union.
 *
 * @example
 * ```ts
 * import type { ANSIColor } from "ttunlov:text/ansi";
 * import { ANSI_COLOR } from "ttunlov:text/ansi";
 *
 * const accent: ANSIColor = ANSI_COLOR.cyan;
 * ```
 */
export type ANSIColor = (typeof ANSI_COLOR)[keyof typeof ANSI_COLOR];

/**
 * Color specification accepted by `ANSIStyleOptions` (named 16-color, 24-bit `RGBColor`, or
 * 8-bit 256-color palette index `0` to `255`).
 *
 * @example
 * ```ts
 * import type { ColorValue } from "ttunlov:text/ansi";
 *
 * const foreground: ColorValue = "cyan";
 * const background: ColorValue = 236;
 * ```
 */
export type ColorValue = ANSIColor | RGBColor | number;

/**
 * Styling options passed to `style()`.
 *
 * @example
 * ```ts
 * import type { ANSIStyleOptions } from "ttunlov:text/ansi";
 *
 * const options: ANSIStyleOptions = { foreground: "yellow", isBold: true };
 * ```
 */
export interface ANSIStyleOptions {
  /**
   * Background color.
   *
   * @default `undefined`
   */
  readonly background?: ColorValue;
  /**
   * Foreground color.
   *
   * @default `undefined`
   */
  readonly foreground?: ColorValue;
  /**
   * Enables bold weight.
   *
   * @default `false`
   */
  readonly isBold?: boolean;
  /**
   * Enables dim intensity.
   *
   * @default `false`
   */
  readonly isDim?: boolean;
  /**
   * Swaps foreground and background colors.
   *
   * @default `false`
   */
  readonly isInverse?: boolean;
  /**
   * Enables italic slant.
   *
   * @default `false`
   */
  readonly isItalic?: boolean;
  /**
   * Enables strikethrough decoration.
   *
   * @default `false`
   */
  readonly isStrikethrough?: boolean;
  /**
   * Enables underline decoration.
   *
   * @default `false`
   */
  readonly isUnderline?: boolean;
}

/**
 * Options for `createStyler()`.
 *
 * @example
 * ```ts
 * import type { StylerOptions } from "ttunlov:text/ansi";
 *
 * const options: StylerOptions = { enabled: true };
 * ```
 */
export interface StylerOptions {
  /**
   * Explicitly enables or disables ANSI escape output.
   * When omitted, automatically detects TTY status while honoring `NO_COLOR` and `FORCE_COLOR`.
   *
   * @default auto-detected from TTY status, `NO_COLOR`, and `FORCE_COLOR`
   */
  readonly enabled?: boolean;
}

/**
 * ANSI text styling handle returned by `createStyler()`.
 *
 * @example
 * ```ts
 * import type { Styler } from "ttunlov:text/ansi";
 * import { createStyler } from "ttunlov:text/ansi";
 *
 * const styler: Styler = createStyler({ enabled: true });
 * console.log(styler.bold(styler.cyan("Ready")));
 * ```
 */
export interface Styler {
  /** Whether ANSI escape sequences are emitted (`false` returns plain text unchanged). */
  readonly enabled: boolean;
  /**
   * Applies black background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBlack: (text: string) => string;
  /**
   * Applies blue background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBlue: (text: string) => string;
  /**
   * Applies bright black background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightBlack: (text: string) => string;
  /**
   * Applies bright blue background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightBlue: (text: string) => string;
  /**
   * Applies bright cyan background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightCyan: (text: string) => string;
  /**
   * Applies bright green background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightGreen: (text: string) => string;
  /**
   * Applies bright magenta background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightMagenta: (text: string) => string;
  /**
   * Applies bright red background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightRed: (text: string) => string;
  /**
   * Applies bright white background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightWhite: (text: string) => string;
  /**
   * Applies bright yellow background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgBrightYellow: (text: string) => string;
  /**
   * Applies an 8-bit 256-color background palette index (`0` to `255`).
   *
   * @param text Input string to style.
   * @param index Palette index in `[0, 255]`.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgColor256: (text: string, index: number) => string;
  /**
   * Applies cyan background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgCyan: (text: string) => string;
  /**
   * Applies green background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgGreen: (text: string) => string;
  /**
   * Applies magenta background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgMagenta: (text: string) => string;
  /**
   * Applies red background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgRed: (text: string) => string;
  /**
   * Applies 24-bit RGB background color.
   *
   * @param text Input string to style.
   * @param color RGB color tuple or object.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgRGB: (text: string, color: RGBColor) => string;
  /**
   * Applies white background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgWhite: (text: string) => string;
  /**
   * Applies yellow background color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bgYellow: (text: string) => string;
  /**
   * Applies black foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly black: (text: string) => string;
  /**
   * Applies blue foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly blue: (text: string) => string;
  /**
   * Applies bold styling.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly bold: (text: string) => string;
  /**
   * Applies bright black (gray) foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightBlack: (text: string) => string;
  /**
   * Applies bright blue foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightBlue: (text: string) => string;
  /**
   * Applies bright cyan foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightCyan: (text: string) => string;
  /**
   * Applies bright green foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightGreen: (text: string) => string;
  /**
   * Applies bright magenta foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightMagenta: (text: string) => string;
  /**
   * Applies bright red foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightRed: (text: string) => string;
  /**
   * Applies bright white foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightWhite: (text: string) => string;
  /**
   * Applies bright yellow foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly brightYellow: (text: string) => string;
  /**
   * Applies an 8-bit 256-color foreground palette index (`0` to `255`).
   *
   * @param text Input string to style.
   * @param index Palette index in `[0, 255]`.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly color256: (text: string, index: number) => string;
  /**
   * Applies cyan foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly cyan: (text: string) => string;
  /**
   * Applies dim styling.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly dim: (text: string) => string;
  /**
   * Applies green foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly green: (text: string) => string;
  /**
   * Wraps `text` in an OSC-8 clickable terminal hyperlink targeting `url`.
   *
   * @param text Display text for the hyperlink.
   * @param url Target URL for the hyperlink.
   * @returns Hyperlinked string (or plain `text` when disabled).
   */
  readonly hyperlink: (text: string, url: URL | string) => string;
  /**
   * Swaps foreground and background colors.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly inverse: (text: string) => string;
  /**
   * Applies italic styling.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly italic: (text: string) => string;
  /**
   * Applies magenta foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly magenta: (text: string) => string;
  /**
   * Applies red foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly red: (text: string) => string;
  /**
   * Applies 24-bit RGB foreground color.
   *
   * @param text Input string to style.
   * @param color RGB color tuple or object.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly rgb: (text: string, color: RGBColor) => string;
  /**
   * Applies strikethrough styling.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly strikethrough: (text: string) => string;
  /**
   * Applies combined ANSI SGR styling to `text`.
   *
   * @param text Input string to style.
   * @param options ANSI styling options to apply.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly style: (text: string, options: ANSIStyleOptions) => string;
  /**
   * Applies underline styling.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly underline: (text: string) => string;
  /**
   * Applies white foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly white: (text: string) => string;
  /**
   * Applies yellow foreground color.
   *
   * @param text Input string to style.
   * @returns Styled string (or plain `text` when disabled).
   */
  readonly yellow: (text: string) => string;
}
