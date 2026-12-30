/**
 * `ttunlov:platform/text`: Host line-ending constants (`EOL`, `LINE_ENDING`), detection, and
 * normalization utilities.
 */
import type { LineEnding } from "ttunlov:text/lines";
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import {
  detectLineEnding,
  LINE_ENDING,
  normalizeLineEndings as normalizePureLineEndings,
} from "ttunlov:text/lines";

export { detectLineEnding, LINE_ENDING };
export type { LineEnding };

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
  /* #__PURE__ */ getOperatingSystem() === OPERATING_SYSTEM.windows
    ? LINE_ENDING.CRLF
    : LINE_ENDING.LF;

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
  return normalizePureLineEndings(text, lineEnding);
}
