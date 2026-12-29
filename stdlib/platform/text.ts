/**
 * `ttunlov:platform/text`: Host line-ending constants (`EOL`, `LINE_ENDING`), detection, and
 * normalization utilities.
 */
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";

/**
 * Standard line-ending sequences (`LF` and `CRLF`).
 *
 * @example
 * ```ts
 * import { LINE_ENDING, normalizeLineEndings } from "ttunlov:platform/text";
 *
 * console.log(normalizeLineEndings("a\rb\n", LINE_ENDING.CRLF));
 * ```
 */
export const LINE_ENDING = {
  CRLF: "\r\n",
  LF: "\n",
} as const;

/**
 * Line-ending string union (`"\n" | "\r\n"`).
 *
 * @example
 * ```ts
 * import type { LineEnding } from "ttunlov:platform/text";
 * import { LINE_ENDING } from "ttunlov:platform/text";
 *
 * const ending: LineEnding = LINE_ENDING.LF;
 * console.log(ending === "\n");
 * ```
 */
export type LineEnding = (typeof LINE_ENDING)[keyof typeof LINE_ENDING];

/**
 * Host operating system end-of-line sequence (`"\r\n"` on Windows, `"\n"` on Unix platforms).
 *
 * @example
 * ```ts
 * import { EOL } from "ttunlov:platform/text";
 *
 * const document = ["line 1", "line 2"].join(EOL);
 * console.log(document);
 * ```
 */
export const EOL: LineEnding =
  getOperatingSystem() === OPERATING_SYSTEM.windows ? LINE_ENDING.CRLF : LINE_ENDING.LF;

/**
 * Detects the first line-ending sequence present in `text`, returning `null` if none is found.
 *
 * @param text Input string to inspect.
 * @returns `"\r\n"`, `"\n"`, or `null` when `text` contains no line breaks.
 *
 * @example
 * ```ts
 * import { detectLineEnding } from "ttunlov:platform/text";
 *
 * console.log(detectLineEnding("a\r\nb")); // "\r\n"
 * console.log(detectLineEnding("single line")); // null
 * ```
 */
export function detectLineEnding(text: string): LineEnding | null {
  const index = text.indexOf("\n");
  if (index === -1) {
    return null;
  }
  return index > 0 && text[index - 1] === "\r" ? LINE_ENDING.CRLF : LINE_ENDING.LF;
}

/**
 * Normalizes all line endings (`\r\n`, `\r`, and `\n`) in `text` to `lineEnding`, defaulting to
 * the host `EOL`.
 *
 * @param text Input string to normalize.
 * @param lineEnding Target line-ending sequence. Defaults to `EOL`.
 * @returns String with normalized line endings.
 *
 * @example
 * ```ts
 * import { LINE_ENDING, normalizeLineEndings } from "ttunlov:platform/text";
 *
 * const unix = normalizeLineEndings("a\r\nb\rc\n", LINE_ENDING.LF);
 * console.log(unix); // "a\nb\nc\n"
 * ```
 */
export function normalizeLineEndings(text: string, lineEnding: LineEnding = EOL): string {
  return text.replaceAll(/\r\n|\r|\n/gu, lineEnding);
}
