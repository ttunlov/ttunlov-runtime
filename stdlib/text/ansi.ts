/**
 * `ttunlov:text/ansi`: ANSI terminal styling, OSC-8 hyperlinks, and escape-sequence inspection
 * with automatic TTY and `NO_COLOR` detection.
 *
 * @module
 */
export type {
  ANSIColor,
  ANSIStyleOptions,
  ColorValue,
  Styler,
  StylerOptions,
} from "ttunlov:text/_ansi/types";
export {
  bgBlack,
  bgBlue,
  bgBrightBlack,
  bgBrightBlue,
  bgBrightCyan,
  bgBrightGreen,
  bgBrightMagenta,
  bgBrightRed,
  bgBrightWhite,
  bgBrightYellow,
  bgColor256,
  bgCyan,
  bgGreen,
  bgMagenta,
  bgRGB,
  bgRed,
  bgWhite,
  bgYellow,
  black,
  blue,
  bold,
  brightBlack,
  brightBlue,
  brightCyan,
  brightGreen,
  brightMagenta,
  brightRed,
  brightWhite,
  brightYellow,
  color256,
  cyan,
  dim,
  green,
  inverse,
  italic,
  magenta,
  red,
  rgb,
  strikethrough,
  underline,
  white,
  yellow,
} from "ttunlov:text/_ansi/helpers";
export { createStyler, hasANSI, hyperlink, strip, style } from "ttunlov:text/_ansi/render";
export { ANSI_COLOR } from "ttunlov:text/_ansi/types";
