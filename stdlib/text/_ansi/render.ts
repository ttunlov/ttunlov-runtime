/** ANSI escape sequence rendering, OSC-8 hyperlink formatting, and color detection helpers.
 *
 * @module ttunlov:text/_ansi/render
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { RGBColor } from "ttunlov:shared/types";
import type {
  ANSIColor,
  ANSIStyleOptions,
  ColorValue,
  Styler,
  StylerOptions,
} from "ttunlov:text/_ansi/types";
import { isTTY } from "ttunlov:io/shell";
import { clampUint8 } from "ttunlov:math/clamp";
import { get } from "ttunlov:platform/environment";

const FOREGROUND_CODES: Readonly<Record<ANSIColor, number>> = {
  black: 30,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  brightBlack: 90,
  brightRed: 91,
  brightGreen: 92,
  brightYellow: 93,
  brightBlue: 94,
  brightMagenta: 95,
  brightCyan: 96,
  brightWhite: 97,
};

// Matches CSI sequences (parameter bytes 0x30-0x3F) and OSC-8 hyperlinks.
const ANSI_ESCAPE_SOURCE =
  "\\u001B\\][^\\u0007\\u001B]*(?:\\u0007|\\u001B\\\\)|\\u001B\\[[0-9:;<=>?]*[ -/]*[@-~]";
const ANSI_STRIP_PATTERN = new RegExp(ANSI_ESCAPE_SOURCE, "gu");
const ANSI_TEST_PATTERN = new RegExp(ANSI_ESCAPE_SOURCE, "u");
const CONTROL_CHARACTER_PATTERN = new RegExp(
  `[${String.fromCharCode(0)}-${String.fromCharCode(0x1f)}${String.fromCharCode(0x7f)}]`,
  "gu",
);

function encodeColorCode(color: ColorValue, isBackground: boolean): string {
  if (typeof color === "string") {
    if (!Object.hasOwn(FOREGROUND_CODES, color)) {
      throw new RangeError(`Unknown ANSI color: ${color}`);
    }
    const baseCode = FOREGROUND_CODES[color];
    return String(isBackground ? baseCode + 10 : baseCode);
  }
  if (typeof color === "number") {
    const prefix = isBackground ? "48;5" : "38;5";
    return `${prefix};${clampUint8(color)}`;
  }
  if (color === null || typeof color !== "object") {
    throw new TypeError("ANSI color must be a color name, palette index, or RGBColor object");
  }
  const prefix = isBackground ? "48;2" : "38;2";
  return `${prefix};${clampUint8(color.red)};${clampUint8(color.green)};${clampUint8(color.blue)}`;
}

function restoreInnerClose(
  body: string,
  closeCode: string,
  reopenCode: string,
  resetBeforeReopen: boolean,
): string {
  const closeSequence = `\u001B[${closeCode}m`;
  if (!body.includes(closeSequence)) {
    return body;
  }
  const replacement = resetBeforeReopen
    ? `${closeSequence}\u001B[${reopenCode}m`
    : `\u001B[${reopenCode}m`;
  return body.replaceAll(closeSequence, replacement);
}

const BOOLEAN_SGR_FLAGS: readonly (readonly [
  "isItalic" | "isUnderline" | "isInverse" | "isStrikethrough",
  string,
  string,
])[] = [
  ["isItalic", "3", "23"],
  ["isUnderline", "4", "24"],
  ["isInverse", "7", "27"],
  ["isStrikethrough", "9", "29"],
];

function applyStyle(enabled: boolean, text: string, styleOptions: ANSIStyleOptions): string {
  const input = text;
  if (!enabled || input.length === 0) {
    return input;
  }

  const openCodes: string[] = [];
  const closeCodes: string[] = [];
  let body = input;

  if (styleOptions.foreground !== undefined) {
    const code = encodeColorCode(styleOptions.foreground, false);
    openCodes.push(code);
    closeCodes.push("39");
    body = restoreInnerClose(body, "39", code, false);
  }
  if (styleOptions.background !== undefined) {
    const code = encodeColorCode(styleOptions.background, true);
    openCodes.push(code);
    closeCodes.push("49");
    body = restoreInnerClose(body, "49", code, false);
  }

  // Bold (1) and dim (2) share SGR close code 22 and do not cancel each other.
  // Deduplicate 22 and reset intensity before re-opening when restoring nested resets.
  const intensityCodes: string[] = [];
  if (styleOptions.isBold === true) {
    intensityCodes.push("1");
  }
  if (styleOptions.isDim === true) {
    intensityCodes.push("2");
  }
  if (intensityCodes.length > 0) {
    const joinedIntensity = intensityCodes.join(";");
    openCodes.push(joinedIntensity);
    closeCodes.push("22");
    body = restoreInnerClose(body, "22", joinedIntensity, true);
  }

  for (const [optionKey, openCode, closeCode] of BOOLEAN_SGR_FLAGS) {
    if (styleOptions[optionKey] === true) {
      openCodes.push(openCode);
      closeCodes.push(closeCode);
      body = restoreInnerClose(body, closeCode, openCode, false);
    }
  }

  if (openCodes.length === 0) {
    return input;
  }

  let closeSequence = "";
  for (let index = closeCodes.length - 1; index >= 0; index -= 1) {
    closeSequence += `\u001B[${closeCodes[index]}m`;
  }
  return `\u001B[${openCodes.join(";")}m${body}${closeSequence}`;
}

function applyHyperlink(enabled: boolean, text: string, url: URL | string): string {
  const input = text;
  if (!enabled || input.length === 0) {
    return input;
  }
  const rawHref = typeof url === "string" ? url : url.href;
  const sanitizedHref = rawHref.replaceAll(CONTROL_CHARACTER_PATTERN, "");
  return `\u001B]8;;${sanitizedHref}\u0007${input}\u001B]8;;\u0007`;
}

function detectColorSupport(): boolean {
  try {
    const noColor = get("NO_COLOR");
    if (noColor !== undefined && noColor.length > 0) {
      return false;
    }
    const forceColor = get("FORCE_COLOR");
    if (forceColor !== undefined && forceColor.length > 0 && forceColor !== "0") {
      return true;
    }
    if (get("TERM") === "dumb") {
      return false;
    }
    return isTTY("stdout");
  } catch {
    return false;
  }
}

let cachedDefaultEnabled: boolean | null = null;

function getDefaultEnabled(): boolean {
  cachedDefaultEnabled ??= detectColorSupport();
  return cachedDefaultEnabled;
}

const TEXT_STYLE_FLAGS: readonly (readonly [keyof Styler, ANSIStyleOptions])[] = [
  ["bold", { isBold: true }],
  ["dim", { isDim: true }],
  ["italic", { isItalic: true }],
  ["underline", { isUnderline: true }],
  ["inverse", { isInverse: true }],
  ["strikethrough", { isStrikethrough: true }],
];

/**
 * Creates a `Styler` handle whose methods apply ANSI escape sequences when `enabled` is `true`
 * or return plain text unchanged when `enabled` is `false`.
 *
 * @param options Optional `{ enabled }` override. Defaults to automatic TTY and `NO_COLOR` detection.
 * @returns `Styler` instance.
 *
 * @example
 * ```ts
 * import { createStyler } from "ttunlov:text/ansi";
 *
 * const styler = createStyler({ enabled: true });
 * console.log(styler.bold(styler.green("OK")));
 * ```
 */
export function createStyler(options?: StylerOptions): Styler {
  const enabled = options?.enabled ?? detectColorSupport();
  const styler: Record<string, unknown> = {
    enabled,
    style: (text: string, styleOptions: ANSIStyleOptions): string =>
      applyStyle(enabled, text, styleOptions),
    hyperlink: (text: string, url: URL | string): string => applyHyperlink(enabled, text, url),
    rgb: (text: string, color: RGBColor): string =>
      applyStyle(enabled, text, { foreground: color }),
    bgRGB: (text: string, color: RGBColor): string =>
      applyStyle(enabled, text, { background: color }),
    color256: (text: string, index: number): string =>
      applyStyle(enabled, text, { foreground: index }),
    bgColor256: (text: string, index: number): string =>
      applyStyle(enabled, text, { background: index }),
  };

  for (const [methodName, styleOptions] of TEXT_STYLE_FLAGS) {
    styler[methodName] = (text: string): string => applyStyle(enabled, text, styleOptions);
  }
  const colorNames: readonly ANSIColor[] = [
    "black",
    "red",
    "green",
    "yellow",
    "blue",
    "magenta",
    "cyan",
    "white",
    "brightBlack",
    "brightRed",
    "brightGreen",
    "brightYellow",
    "brightBlue",
    "brightMagenta",
    "brightCyan",
    "brightWhite",
  ];
  for (const colorName of colorNames) {
    styler[colorName] = (text: string): string =>
      applyStyle(enabled, text, { foreground: colorName });
    const backgroundMethodName = `bg${colorName.charAt(0).toUpperCase()}${colorName.slice(1)}`;
    styler[backgroundMethodName] = (text: string): string =>
      applyStyle(enabled, text, { background: colorName });
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Populated dynamically with every Styler flag, foreground color, and background color method
  return styler as unknown as Styler;
}

/**
 * Strips all ANSI escape sequences and OSC-8 hyperlinks from `text`.
 *
 * @param text Input string potentially containing ANSI escape sequences.
 * @returns Plain text with all ANSI escape sequences removed.
 *
 * @example
 * ```ts
 * import { createStyler, strip } from "ttunlov:text/ansi";
 *
 * const styled = createStyler({ enabled: true }).red("error");
 * console.log(strip(styled)); // "error"
 * ```
 */
export function strip(text: string): string {
  return text.replaceAll(ANSI_STRIP_PATTERN, "");
}

/**
 * Returns `true` if `text` contains any ANSI escape sequence or OSC-8 hyperlink.
 *
 * @param text Input string to inspect.
 * @returns `true` if ANSI escape sequences are present, otherwise `false`.
 *
 * @example
 * ```ts
 * import { createStyler, hasANSI } from "ttunlov:text/ansi";
 *
 * const colored = createStyler({ enabled: true }).green("ok");
 * console.log(hasANSI(colored)); // true
 * ```
 */
export function hasANSI(text: string): boolean {
  return ANSI_TEST_PATTERN.test(text);
}

/**
 * Applies combined ANSI SGR styling using the default TTY and `NO_COLOR`-aware styler.
 *
 * @param text Input string to style.
 * @param options ANSI styling options to apply.
 * @returns Styled string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { style } from "ttunlov:text/ansi";
 *
 * console.log(style("warning", { foreground: "yellow", isBold: true }));
 * ```
 */
export function style(text: string, options: ANSIStyleOptions): string {
  return applyStyle(getDefaultEnabled(), text, options);
}

/**
 * Wraps `text` in an OSC-8 hyperlink using the default TTY and `NO_COLOR`-aware styler.
 *
 * @param text Display text for the hyperlink.
 * @param url Target URL for the hyperlink.
 * @returns Hyperlinked string (or plain `text` when ANSI output is disabled).
 *
 * @example
 * ```ts
 * import { hyperlink } from "ttunlov:text/ansi";
 *
 * console.log(hyperlink("Docs", "https://example.com/docs"));
 * ```
 */
export function hyperlink(text: string, url: URL | string): string {
  return applyHyperlink(getDefaultEnabled(), text, url);
}
