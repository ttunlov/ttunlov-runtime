/** Shorthand ANSI foreground, background, and text-modifier helper functions.
 *
 * @module ttunlov:text/_ansi/helpers
 * @internal
 */
import type { RGBColor } from "ttunlov:shared/types";
import { style } from "ttunlov:text/_ansi/render";
import { ANSI_COLOR } from "ttunlov:text/_ansi/types";

/**
 * Applies bold styling using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bold } from "ttunlov:text/ansi";
 *
 * console.log(bold("Heading"));
 * ```
 */
export function bold(text: string): string {
  return style(text, { isBold: true });
}

/**
 * Applies dim styling using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { dim } from "ttunlov:text/ansi";
 *
 * console.log(dim("secondary note"));
 * ```
 */
export function dim(text: string): string {
  return style(text, { isDim: true });
}

/**
 * Applies italic styling using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { italic } from "ttunlov:text/ansi";
 *
 * console.log(italic("emphasis"));
 * ```
 */
export function italic(text: string): string {
  return style(text, { isItalic: true });
}

/**
 * Applies underline styling using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { underline } from "ttunlov:text/ansi";
 *
 * console.log(underline("Usage:"));
 * ```
 */
export function underline(text: string): string {
  return style(text, { isUnderline: true });
}

/**
 * Swaps foreground and background colors using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { inverse } from "ttunlov:text/ansi";
 *
 * console.log(inverse("SELECTED"));
 * ```
 */
export function inverse(text: string): string {
  return style(text, { isInverse: true });
}

/**
 * Applies strikethrough styling using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { strikethrough } from "ttunlov:text/ansi";
 *
 * console.log(strikethrough("deprecated"));
 * ```
 */
export function strikethrough(text: string): string {
  return style(text, { isStrikethrough: true });
}

/**
 * Applies black foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { black } from "ttunlov:text/ansi";
 *
 * console.log(black("label"));
 * ```
 */
export function black(text: string): string {
  return style(text, { foreground: ANSI_COLOR.black });
}

/**
 * Applies red foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { red } from "ttunlov:text/ansi";
 *
 * console.log(red("error"));
 * ```
 */
export function red(text: string): string {
  return style(text, { foreground: ANSI_COLOR.red });
}

/**
 * Applies green foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { green } from "ttunlov:text/ansi";
 *
 * console.log(green("passed"));
 * ```
 */
export function green(text: string): string {
  return style(text, { foreground: ANSI_COLOR.green });
}

/**
 * Applies yellow foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { yellow } from "ttunlov:text/ansi";
 *
 * console.log(yellow("warning"));
 * ```
 */
export function yellow(text: string): string {
  return style(text, { foreground: ANSI_COLOR.yellow });
}

/**
 * Applies blue foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { blue } from "ttunlov:text/ansi";
 *
 * console.log(blue("info"));
 * ```
 */
export function blue(text: string): string {
  return style(text, { foreground: ANSI_COLOR.blue });
}

/**
 * Applies magenta foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { magenta } from "ttunlov:text/ansi";
 *
 * console.log(magenta("debug"));
 * ```
 */
export function magenta(text: string): string {
  return style(text, { foreground: ANSI_COLOR.magenta });
}

/**
 * Applies cyan foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { cyan } from "ttunlov:text/ansi";
 *
 * console.log(cyan("--help"));
 * ```
 */
export function cyan(text: string): string {
  return style(text, { foreground: ANSI_COLOR.cyan });
}

/**
 * Applies white foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { white } from "ttunlov:text/ansi";
 *
 * console.log(white("text"));
 * ```
 */
export function white(text: string): string {
  return style(text, { foreground: ANSI_COLOR.white });
}

/**
 * Applies bright black (gray) foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightBlack } from "ttunlov:text/ansi";
 *
 * console.log(brightBlack("muted"));
 * ```
 */
export function brightBlack(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightBlack });
}

/**
 * Applies bright red foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightRed } from "ttunlov:text/ansi";
 *
 * console.log(brightRed("fatal"));
 * ```
 */
export function brightRed(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightRed });
}

/**
 * Applies bright green foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightGreen } from "ttunlov:text/ansi";
 *
 * console.log(brightGreen("ok"));
 * ```
 */
export function brightGreen(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightGreen });
}

/**
 * Applies bright yellow foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightYellow } from "ttunlov:text/ansi";
 *
 * console.log(brightYellow("caution"));
 * ```
 */
export function brightYellow(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightYellow });
}

/**
 * Applies bright blue foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightBlue } from "ttunlov:text/ansi";
 *
 * console.log(brightBlue("link"));
 * ```
 */
export function brightBlue(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightBlue });
}

/**
 * Applies bright magenta foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightMagenta } from "ttunlov:text/ansi";
 *
 * console.log(brightMagenta("trace"));
 * ```
 */
export function brightMagenta(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightMagenta });
}

/**
 * Applies bright cyan foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightCyan } from "ttunlov:text/ansi";
 *
 * console.log(brightCyan("hint"));
 * ```
 */
export function brightCyan(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightCyan });
}

/**
 * Applies bright white foreground color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { brightWhite } from "ttunlov:text/ansi";
 *
 * console.log(brightWhite("title"));
 * ```
 */
export function brightWhite(text: string): string {
  return style(text, { foreground: ANSI_COLOR.brightWhite });
}

/**
 * Applies black background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBlack } from "ttunlov:text/ansi";
 *
 * console.log(bgBlack(" badge "));
 * ```
 */
export function bgBlack(text: string): string {
  return style(text, { background: ANSI_COLOR.black });
}

/**
 * Applies red background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgRed } from "ttunlov:text/ansi";
 *
 * console.log(bgRed(" FAIL "));
 * ```
 */
export function bgRed(text: string): string {
  return style(text, { background: ANSI_COLOR.red });
}

/**
 * Applies green background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgGreen } from "ttunlov:text/ansi";
 *
 * console.log(bgGreen(" PASS "));
 * ```
 */
export function bgGreen(text: string): string {
  return style(text, { background: ANSI_COLOR.green });
}

/**
 * Applies yellow background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgYellow } from "ttunlov:text/ansi";
 *
 * console.log(bgYellow(" WARN "));
 * ```
 */
export function bgYellow(text: string): string {
  return style(text, { background: ANSI_COLOR.yellow });
}

/**
 * Applies blue background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBlue } from "ttunlov:text/ansi";
 *
 * console.log(bgBlue(" INFO "));
 * ```
 */
export function bgBlue(text: string): string {
  return style(text, { background: ANSI_COLOR.blue });
}

/**
 * Applies magenta background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgMagenta } from "ttunlov:text/ansi";
 *
 * console.log(bgMagenta(" NOTE "));
 * ```
 */
export function bgMagenta(text: string): string {
  return style(text, { background: ANSI_COLOR.magenta });
}

/**
 * Applies cyan background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgCyan } from "ttunlov:text/ansi";
 *
 * console.log(bgCyan(" TIP "));
 * ```
 */
export function bgCyan(text: string): string {
  return style(text, { background: ANSI_COLOR.cyan });
}

/**
 * Applies white background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgWhite } from "ttunlov:text/ansi";
 *
 * console.log(bgWhite(" TAG "));
 * ```
 */
export function bgWhite(text: string): string {
  return style(text, { background: ANSI_COLOR.white });
}

/**
 * Applies bright black background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightBlack } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightBlack(" MUTED "));
 * ```
 */
export function bgBrightBlack(text: string): string {
  return style(text, { background: ANSI_COLOR.brightBlack });
}

/**
 * Applies bright red background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightRed } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightRed(" ERR "));
 * ```
 */
export function bgBrightRed(text: string): string {
  return style(text, { background: ANSI_COLOR.brightRed });
}

/**
 * Applies bright green background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightGreen } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightGreen(" OK "));
 * ```
 */
export function bgBrightGreen(text: string): string {
  return style(text, { background: ANSI_COLOR.brightGreen });
}

/**
 * Applies bright yellow background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightYellow } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightYellow(" WARN "));
 * ```
 */
export function bgBrightYellow(text: string): string {
  return style(text, { background: ANSI_COLOR.brightYellow });
}

/**
 * Applies bright blue background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightBlue } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightBlue(" INFO "));
 * ```
 */
export function bgBrightBlue(text: string): string {
  return style(text, { background: ANSI_COLOR.brightBlue });
}

/**
 * Applies bright magenta background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightMagenta } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightMagenta(" TAG "));
 * ```
 */
export function bgBrightMagenta(text: string): string {
  return style(text, { background: ANSI_COLOR.brightMagenta });
}

/**
 * Applies bright cyan background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightCyan } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightCyan(" NEW "));
 * ```
 */
export function bgBrightCyan(text: string): string {
  return style(text, { background: ANSI_COLOR.brightCyan });
}

/**
 * Applies bright white background color using the default styler.
 *
 * @param text Input string to style.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgBrightWhite } from "ttunlov:text/ansi";
 *
 * console.log(bgBrightWhite(" KEY "));
 * ```
 */
export function bgBrightWhite(text: string): string {
  return style(text, { background: ANSI_COLOR.brightWhite });
}

/**
 * Applies 24-bit RGB foreground color using the default styler.
 *
 * @param text Input string to style.
 * @param color 24-bit RGB color values.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { rgb } from "ttunlov:text/ansi";
 *
 * console.log(rgb("accent", { red: 97, green: 175, blue: 239 }));
 * ```
 */
export function rgb(text: string, color: RGBColor): string {
  return style(text, { foreground: color });
}

/**
 * Applies 24-bit RGB background color using the default styler.
 *
 * @param text Input string to style.
 * @param color 24-bit RGB color values.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgRGB } from "ttunlov:text/ansi";
 *
 * console.log(bgRGB(" pill ", { red: 40, green: 44, blue: 52 }));
 * ```
 */
export function bgRGB(text: string, color: RGBColor): string {
  return style(text, { background: color });
}

/**
 * Applies an 8-bit 256-color foreground palette index using the default styler.
 *
 * @param text Input string to style.
 * @param index Palette color index (`0` to `255`).
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { color256 } from "ttunlov:text/ansi";
 *
 * console.log(color256("orange", 208));
 * ```
 */
export function color256(text: string, index: number): string {
  return style(text, { foreground: index });
}

/**
 * Applies an 8-bit 256-color background palette index using the default styler.
 *
 * @param text Input string to style.
 * @param index Palette color index (`0` to `255`).
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { bgColor256 } from "ttunlov:text/ansi";
 *
 * console.log(bgColor256(" chip ", 24));
 * ```
 */
export function bgColor256(text: string, index: number): string {
  return style(text, { background: index });
}
