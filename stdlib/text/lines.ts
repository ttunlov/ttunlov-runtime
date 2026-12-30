/**
 * `ttunlov:text/lines`: Zero-capability line-ending detection, normalization,
 * BOM stripping, splitting, line/column lookup, streaming line splitters,
 * and indentation utilities.
 *
 * @module
 */

const LINE_BREAK_PATTERN = /\r\n|\r|\n/gu;
const LEADING_WHITESPACE_PATTERN = /^[ \t]+/u;
const UTF8_BYTE_ORDER_MARK = "\uFEFF";

/**
 * Standard line-ending sequences (`LF` and `CRLF`).
 *
 * @example
 * ```ts
 * import { LINE_ENDING, normalizeLineEndings } from "ttunlov:text/lines";
 *
 * console.log(normalizeLineEndings("a\r\nb\rc", LINE_ENDING.LF));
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
 * import type { LineEnding } from "ttunlov:text/lines";
 * import { LINE_ENDING } from "ttunlov:text/lines";
 *
 * const ending: LineEnding = LINE_ENDING.LF;
 * ```
 */
export type LineEnding = (typeof LINE_ENDING)[keyof typeof LINE_ENDING];

/**
 * 1-based line and column position within a text string.
 *
 * @example
 * ```ts
 * import type { LineColumn } from "ttunlov:text/lines";
 *
 * const position: LineColumn = { line: 1, column: 5 };
 * ```
 */
export interface LineColumn {
  /** 1-based line number. */
  readonly line: number;
  /** 1-based UTF-16 column number within the line. */
  readonly column: number;
}

/**
 * Options for `splitLines()`.
 *
 * @example
 * ```ts
 * import type { SplitLinesOptions } from "ttunlov:text/lines";
 *
 * const options: SplitLinesOptions = { preserveLineEndings: true };
 * ```
 */
export interface SplitLinesOptions {
  /**
   * Preserve the original line-ending sequence (`\r\n`, `\n`, or `\r`) on each emitted line.
   *
   * @default `false`
   */
  readonly preserveLineEndings?: boolean | undefined;
}

/**
 * Push-based chunk-boundary-safe line splitter returned by `createLineSplitter()`.
 *
 * @example
 * ```ts
 * import type { LineSplitter } from "ttunlov:text/lines";
 * import { createLineSplitter } from "ttunlov:text/lines";
 *
 * const splitter: LineSplitter = createLineSplitter((line) => console.log(line));
 * splitter.push("alpha\nbeta");
 * splitter.finish();
 * ```
 */
export interface LineSplitter {
  /**
   * Feeds a text chunk, invoking the callback for each complete line.
   *
   * @param chunk Text chunk to process.
   */
  push(chunk: string): void;
  /** Emits any remaining buffered trailing line and resets state. */
  finish(): void;
  /** Clears buffered state without emitting. */
  reset(): void;
}

/**
 * Options for `indentLines()`.
 *
 * @example
 * ```ts
 * import type { IndentLinesOptions } from "ttunlov:text/lines";
 *
 * const options: IndentLinesOptions = { indentFirstLine: false, indentBlankLines: false };
 * ```
 */
export interface IndentLinesOptions {
  /**
   * Indent the first line as well.
   *
   * @default `true`
   */
  readonly indentFirstLine?: boolean | undefined;
  /**
   * Indent empty and blank lines as well.
   *
   * @default `false`
   */
  readonly indentBlankLines?: boolean | undefined;
}

/**
 * Options for `dedentLines()`.
 *
 * @example
 * ```ts
 * import type { DedentLinesOptions } from "ttunlov:text/lines";
 *
 * const options: DedentLinesOptions = { indentation: "  " };
 * ```
 */
export interface DedentLinesOptions {
  /**
   * Explicit indentation prefix to strip from each line. When omitted, removes
   * the smallest common leading whitespace prefix across non-empty lines.
   *
   * @default smallest common leading whitespace prefix
   */
  readonly indentation?: string | undefined;
}

/**
 * Detects the first line-ending sequence present in `text`, returning `null`
 * when no line break is found.
 *
 * @param text Input string to inspect.
 * @returns `"\r\n"`, `"\n"`, or `null`.
 *
 * @example
 * ```ts
 * import { detectLineEnding } from "ttunlov:text/lines";
 *
 * console.log(detectLineEnding("a\r\nb")); // "\r\n"
 * console.log(detectLineEnding("single")); // null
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
 * Normalizes all line endings (`\r\n`, `\r`, and `\n`) in `text` to
 * `lineEnding` (defaulting to `LINE_ENDING.LF`).
 *
 * @param text Input string to normalize.
 * @param lineEnding Target line-ending sequence (default: `"\n"`).
 * @returns String with normalized line endings.
 *
 * @example
 * ```ts
 * import { LINE_ENDING, normalizeLineEndings } from "ttunlov:text/lines";
 *
 * console.log(normalizeLineEndings("a\r\nb\rc", LINE_ENDING.LF)); // "a\nb\nc"
 * ```
 */
export function normalizeLineEndings(
  text: string,
  lineEnding: LineEnding = LINE_ENDING.LF,
): string {
  return text.replaceAll(LINE_BREAK_PATTERN, lineEnding);
}

/**
 * Strips a single leading UTF-8 Byte Order Mark (`\uFEFF`) from `text` when present.
 *
 * @param text Input string.
 * @returns String without a leading BOM.
 *
 * @example
 * ```ts
 * import { stripByteOrderMark } from "ttunlov:text/lines";
 *
 * console.log(stripByteOrderMark("\uFEFFhello")); // "hello"
 * ```
 */
export function stripByteOrderMark(text: string): string {
  if (text.startsWith(UTF8_BYTE_ORDER_MARK)) {
    return text.slice(1);
  }
  return text;
}

/**
 * Splits `text` into lines across `\r\n`, `\n`, and `\r` boundaries.
 *
 * @param text Input string to split.
 * @param options Optional `preserveLineEndings` flag.
 * @returns Array of lines.
 *
 * @example
 * ```ts
 * import { splitLines } from "ttunlov:text/lines";
 *
 * console.log(splitLines("a\r\nb\nc")); // ["a", "b", "c"]
 * ```
 */
export function splitLines(text: string, options?: SplitLinesOptions | undefined): string[] {
  if (text.length === 0) {
    return [];
  }
  const preserveLineEndings = options?.preserveLineEndings ?? false;
  const lines: string[] = [];
  let cursor = 0;

  for (const match of text.matchAll(LINE_BREAK_PATTERN)) {
    const breakIndex = match.index;
    const breakLength = match[0].length;
    const sliceEnd = preserveLineEndings ? breakIndex + breakLength : breakIndex;
    lines.push(text.slice(cursor, sliceEnd));
    cursor = breakIndex + breakLength;
  }

  if (cursor < text.length) {
    lines.push(text.slice(cursor));
  }
  return lines;
}

/**
 * Resolves a 0-based UTF-16 character `offset` in `text` into a 1-based
 * `{ line, column }` position (recognizing `\r\n`, `\n`, and `\r`).
 *
 * @param text Source text.
 * @param offset 0-based character offset (clamped to `[0, text.length]`).
 * @returns 1-based `{ line, column }` location.
 *
 * @example
 * ```ts
 * import { resolveLineColumn } from "ttunlov:text/lines";
 *
 * console.log(resolveLineColumn("ab\ncd", 4)); // { line: 2, column: 2 }
 * ```
 */
export function resolveLineColumn(text: string, offset: number): LineColumn {
  const clampedOffset = Math.max(0, Math.min(text.length, Math.trunc(offset)));
  let line = 1;
  let lineStartOffset = 0;

  for (let index = 0; index < clampedOffset; index += 1) {
    const character = text[index];
    if (character === "\n") {
      line += 1;
      lineStartOffset = index + 1;
    } else if (character === "\r") {
      if (index + 1 < clampedOffset && text[index + 1] === "\n") {
        index += 1;
      }
      line += 1;
      lineStartOffset = index + 1;
    }
  }

  return {
    line,
    column: clampedOffset - lineStartOffset + 1,
  };
}

/**
 * Creates a chunk-boundary-safe line splitter that invokes `onLine` for each
 * complete line across `\r\n`, `\n`, and `\r` delimiters.
 *
 * @param onLine Callback invoked for each complete line (without its line ending).
 * @returns A `LineSplitter` push handle.
 *
 * @example
 * ```ts
 * import { createLineSplitter } from "ttunlov:text/lines";
 *
 * const received: string[] = [];
 * const splitter = createLineSplitter((line) => {
 *   received.push(line);
 * });
 * splitter.push("line 1\r");
 * splitter.push("\nline 2");
 * splitter.finish();
 * console.log(received); // ["line 1", "line 2"]
 * ```
 */
export function createLineSplitter(onLine: (line: string) => void): LineSplitter {
  let buffer = "";

  return {
    push(chunk: string): void {
      if (chunk.length === 0) {
        return;
      }
      buffer += chunk;
      let cursor = 0;
      for (const match of buffer.matchAll(LINE_BREAK_PATTERN)) {
        if (match[0] === "\r" && match.index + 1 === buffer.length) {
          break;
        }
        onLine(buffer.slice(cursor, match.index));
        cursor = match.index + match[0].length;
      }
      if (cursor > 0) {
        buffer = buffer.slice(cursor);
      }
    },
    finish(): void {
      if (buffer.length === 0) {
        return;
      }
      const remaining = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
      buffer = "";
      onLine(remaining);
    },
    reset(): void {
      buffer = "";
    },
  };
}

/**
 * Creates a Web `TransformStream<string, string>` that splits streamed text
 * chunks into individual lines across `\r\n`, `\n`, and `\r` boundaries.
 *
 * @returns A `TransformStream` emitting one string per line.
 *
 * @example
 * ```ts
 * import { createLineStream } from "ttunlov:text/lines";
 *
 * const stream = new ReadableStream<string>({
 *   start(controller) {
 *     controller.enqueue("a\r");
 *     controller.enqueue("\nb");
 *     controller.close();
 *   },
 * }).pipeThrough(createLineStream());
 * for await (const line of stream) {
 *   console.log(line);
 * }
 * ```
 */
export function createLineStream(): TransformStream<string, string> {
  let splitter: LineSplitter | undefined;

  return new TransformStream<string, string>({
    start(controller): void {
      splitter = createLineSplitter((line) => {
        controller.enqueue(line);
      });
    },
    transform(chunk): void {
      splitter?.push(chunk);
    },
    flush(): void {
      splitter?.finish();
    },
  });
}

function leadingWhitespacePrefix(line: string): string {
  const leadingMatch = LEADING_WHITESPACE_PATTERN.exec(line);
  return leadingMatch === null ? "" : leadingMatch[0];
}

function splitLineEnding(rawLine: string): readonly [string, string] {
  if (rawLine.endsWith("\r\n")) {
    return [rawLine.slice(0, -2), "\r\n"];
  }
  if (rawLine.endsWith("\n") || rawLine.endsWith("\r")) {
    return [rawLine.slice(0, -1), rawLine.slice(-1)];
  }
  return [rawLine, ""];
}

/**
 * Detects the dominant indentation unit (`"\t"` or `" ".repeat(width)`) used
 * across indented lines in `text`, returning `null` when no lines are indented.
 *
 * @param text Input text to inspect.
 * @returns Detected indentation string (e.g. `"  "`, `"    "`, `"\t"`), or `null`.
 *
 * @example
 * ```ts
 * import { detectIndentation } from "ttunlov:text/lines";
 *
 * console.log(detectIndentation("fn main() {\n  return 1;\n}")); // "  "
 * console.log(detectIndentation("a\n\tb\n\t\tc")); // "\t"
 * ```
 */
export function detectIndentation(text: string): string | null {
  const lines = splitLines(text);
  let tabIndentedLines = 0;
  let spaceIndentedLines = 0;
  const spaceDeltaCounts = new Map<number, number>();
  let previousSpaceWidth = 0;

  for (const line of lines) {
    if (line.trim().length === 0) {
      continue;
    }
    const prefix = leadingWhitespacePrefix(line);
    if (prefix.length === 0) {
      previousSpaceWidth = 0;
      continue;
    }
    if (prefix.startsWith("\t")) {
      tabIndentedLines += 1;
      previousSpaceWidth = 0;
      continue;
    }
    spaceIndentedLines += 1;
    const width = prefix.length;
    const delta = Math.abs(width - previousSpaceWidth);
    if (delta > 0) {
      spaceDeltaCounts.set(delta, (spaceDeltaCounts.get(delta) ?? 0) + 1);
    }
    previousSpaceWidth = width;
  }

  if (tabIndentedLines === 0 && spaceIndentedLines === 0) {
    return null;
  }
  if (tabIndentedLines >= spaceIndentedLines) {
    return "\t";
  }

  let bestWidth = 0;
  let bestCount = -1;
  for (const [width, count] of spaceDeltaCounts) {
    if (count > bestCount || (count === bestCount && width < bestWidth)) {
      bestCount = count;
      bestWidth = width;
    }
  }
  return bestWidth > 0 ? " ".repeat(bestWidth) : null;
}

/**
 * Prepends `indentation` to lines in `text`.
 *
 * @param text Input text.
 * @param indentation Prefix string prepended to each selected line (e.g. `"  "` or `"\t"`).
 * @param options Optional `indentFirstLine` and `indentBlankLines` flags.
 * @returns Indented string.
 *
 * @example
 * ```ts
 * import { indentLines } from "ttunlov:text/lines";
 *
 * console.log(indentLines("a\nb", "  ")); // "  a\n  b"
 * ```
 */
export function indentLines(
  text: string,
  indentation: string,
  options?: IndentLinesOptions | undefined,
): string {
  const indentFirstLine = options?.indentFirstLine ?? true;
  const indentBlankLines = options?.indentBlankLines ?? false;
  const lines = splitLines(text, { preserveLineEndings: true });

  return lines
    .map((rawLine, lineIndex) => {
      const [lineBody, lineEnding] = splitLineEnding(rawLine);
      if (lineIndex === 0 && !indentFirstLine) {
        return rawLine;
      }
      if (lineBody.length === 0 && !indentBlankLines) {
        return rawLine;
      }
      return `${indentation}${lineBody}${lineEnding}`;
    })
    .join("");
}

/**
 * Removes common leading indentation from every line in `text`, or removes a
 * single leading occurrence of `options.indentation` when explicitly provided.
 *
 * @param text Input text to dedent.
 * @param options Optional explicit `indentation` string to strip from each line.
 * @returns Dedented string.
 *
 * @example
 * ```ts
 * import { dedentLines } from "ttunlov:text/lines";
 *
 * console.log(dedentLines("    a\n      b\n    c")); // "a\n  b\nc"
 * ```
 */
export function dedentLines(text: string, options?: DedentLinesOptions | undefined): string {
  const entries = splitLines(text, { preserveLineEndings: true }).map((rawLine) =>
    splitLineEnding(rawLine),
  );
  const explicitIndentation = options?.indentation;

  if (explicitIndentation !== undefined) {
    if (explicitIndentation.length === 0) {
      return text;
    }
    return entries
      .map(([lineBody, lineEnding]) =>
        lineBody.startsWith(explicitIndentation)
          ? `${lineBody.slice(explicitIndentation.length)}${lineEnding}`
          : `${lineBody}${lineEnding}`,
      )
      .join("");
  }

  let minimumIndent = Number.POSITIVE_INFINITY;
  for (const [lineBody] of entries) {
    if (lineBody.trim().length === 0) {
      continue;
    }
    const width = leadingWhitespacePrefix(lineBody).length;
    if (width < minimumIndent) {
      minimumIndent = width;
    }
  }

  if (!Number.isFinite(minimumIndent) || minimumIndent === 0) {
    return text;
  }

  return entries
    .map(([lineBody, lineEnding]) =>
      lineBody.length <= minimumIndent
        ? lineEnding
        : `${lineBody.slice(minimumIndent)}${lineEnding}`,
    )
    .join("");
}
