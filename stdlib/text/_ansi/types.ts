/** Shared ANSI color names, styling options, and styler interface definitions.
 *
 * @module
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
  /** Background color. */
  readonly background?: ColorValue;
  /** Foreground color. */
  readonly foreground?: ColorValue;
  /** Enables bold weight. */
  readonly isBold?: boolean;
  /** Enables dim intensity. */
  readonly isDim?: boolean;
  /** Swaps foreground and background colors. */
  readonly isInverse?: boolean;
  /** Enables italic slant. */
  readonly isItalic?: boolean;
  /** Enables strikethrough decoration. */
  readonly isStrikethrough?: boolean;
  /** Enables underline decoration. */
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
  /** Applies black background color. */
  bgBlack(text: string): string;
  /** Applies blue background color. */
  bgBlue(text: string): string;
  /** Applies bright black background color. */
  bgBrightBlack(text: string): string;
  /** Applies bright blue background color. */
  bgBrightBlue(text: string): string;
  /** Applies bright cyan background color. */
  bgBrightCyan(text: string): string;
  /** Applies bright green background color. */
  bgBrightGreen(text: string): string;
  /** Applies bright magenta background color. */
  bgBrightMagenta(text: string): string;
  /** Applies bright red background color. */
  bgBrightRed(text: string): string;
  /** Applies bright white background color. */
  bgBrightWhite(text: string): string;
  /** Applies bright yellow background color. */
  bgBrightYellow(text: string): string;
  /** Applies an 8-bit 256-color background palette index (`0` to `255`). */
  bgColor256(text: string, index: number): string;
  /** Applies cyan background color. */
  bgCyan(text: string): string;
  /** Applies green background color. */
  bgGreen(text: string): string;
  /** Applies magenta background color. */
  bgMagenta(text: string): string;
  /** Applies red background color. */
  bgRed(text: string): string;
  /** Applies 24-bit RGB background color. */
  bgRGB(text: string, color: RGBColor): string;
  /** Applies white background color. */
  bgWhite(text: string): string;
  /** Applies yellow background color. */
  bgYellow(text: string): string;
  /** Applies black foreground color. */
  black(text: string): string;
  /** Applies blue foreground color. */
  blue(text: string): string;
  /** Applies bold styling. */
  bold(text: string): string;
  /** Applies bright black (gray) foreground color. */
  brightBlack(text: string): string;
  /** Applies bright blue foreground color. */
  brightBlue(text: string): string;
  /** Applies bright cyan foreground color. */
  brightCyan(text: string): string;
  /** Applies bright green foreground color. */
  brightGreen(text: string): string;
  /** Applies bright magenta foreground color. */
  brightMagenta(text: string): string;
  /** Applies bright red foreground color. */
  brightRed(text: string): string;
  /** Applies bright white foreground color. */
  brightWhite(text: string): string;
  /** Applies bright yellow foreground color. */
  brightYellow(text: string): string;
  /** Applies an 8-bit 256-color foreground palette index (`0` to `255`). */
  color256(text: string, index: number): string;
  /** Applies cyan foreground color. */
  cyan(text: string): string;
  /** Applies dim styling. */
  dim(text: string): string;
  /** Applies green foreground color. */
  green(text: string): string;
  /** Wraps `text` in an OSC-8 clickable terminal hyperlink targeting `url`. */
  hyperlink(text: string, url: URL | string): string;
  /** Swaps foreground and background colors. */
  inverse(text: string): string;
  /** Applies italic styling. */
  italic(text: string): string;
  /** Applies magenta foreground color. */
  magenta(text: string): string;
  /** Applies red foreground color. */
  red(text: string): string;
  /** Applies 24-bit RGB foreground color. */
  rgb(text: string, color: RGBColor): string;
  /** Applies strikethrough styling. */
  strikethrough(text: string): string;
  /** Applies combined ANSI SGR styling to `text`. */
  style(text: string, options: ANSIStyleOptions): string;
  /** Applies underline styling. */
  underline(text: string): string;
  /** Applies white foreground color. */
  white(text: string): string;
  /** Applies yellow foreground color. */
  yellow(text: string): string;
}
