/**
 * Formats text layouts and aligns columns with ANSI-aware widths.
 *
 * @module ttunlov:text/format
 */
import { strip } from "ttunlov:text/ansi";

const DEFAULT_INDENT = 0;
const DEFAULT_GAP = 2;

/**
 * Returns the visible character width of `text` after stripping ANSI escape
 * sequences.
 *
 * @param text Input string that may contain ANSI escape codes.
 * @returns Visible length without ANSI escape sequences.
 *
 * @example
 * ```ts
 * import { measureVisibleWidth } from "ttunlov:text/format";
 *
 * console.log(measureVisibleWidth("\u001b[1mhello\u001b[22m")); // 5
 * ```
 */
export function measureVisibleWidth(text: string): number {
  return strip(text).length;
}

/**
 * Right-pads `text` with spaces to reach `targetWidth` visible columns,
 * ignoring ANSI escape sequences when measuring width.
 *
 * @param text Input string that may contain ANSI escape codes.
 * @param targetWidth Minimum visible column width.
 * @returns Padded string preserving any ANSI escape codes.
 *
 * @example
 * ```ts
 * import { padVisible } from "ttunlov:text/format";
 *
 * console.log(padVisible("hi", 5)); // "hi   "
 * ```
 */
export function padVisible(text: string, targetWidth: number): string {
  const paddingLength = Math.max(0, targetWidth - measureVisibleWidth(text));
  return text + " ".repeat(paddingLength);
}

/**
 * Options controlling indentation and inter-column spacing in `formatAlignedRows()`.
 *
 * @example
 * ```ts
 * import type { AlignedRowsOptions } from "ttunlov:text/format";
 *
 * const options: AlignedRowsOptions = { indent: 2, gap: 4 };
 * ```
 */
export interface AlignedRowsOptions {
  /**
   * Number of spaces inserted between adjacent columns.
   *
   * @default `2`
   */
  readonly gap?: number;
  /**
   * Number of leading spaces prepended to each formatted line.
   *
   * @default `0`
   */
  readonly indent?: number;
}

/**
 * Formats two-column or N-column rows into aligned text lines using ANSI-stripped visible widths.
 *
 * Leading indentation defaults to `0` spaces and column gap defaults to `2` spaces. Trailing
 * whitespace on each output line is trimmed, and lines are joined with `"\n"`.
 *
 * @param rows Table rows containing cell strings (may include ANSI escape sequences).
 * @param options Optional indentation and column-gap overrides.
 * @returns Aligned multi-line string, or `""` when `rows` is empty.
 *
 * @example
 * ```ts
 * import { formatAlignedRows } from "ttunlov:text/format";
 *
 * const table = formatAlignedRows(
 *   [
 *     ["--help", "Print help"],
 *     ["--version", "Print version"],
 *   ],
 *   { indent: 2, gap: 2 },
 * );
 * console.log(table);
 * ```
 */
export function formatAlignedRows(
  rows: readonly (readonly string[])[],
  options?: AlignedRowsOptions,
): string {
  if (rows.length === 0) {
    return "";
  }

  const leadingIndent = " ".repeat(Math.max(0, options?.indent ?? DEFAULT_INDENT));
  const columnGap = " ".repeat(Math.max(0, options?.gap ?? DEFAULT_GAP));
  const columnWidths: number[] = [];

  for (const row of rows) {
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const visibleWidth = measureVisibleWidth(row[columnIndex] ?? "");
      if (visibleWidth > (columnWidths[columnIndex] ?? 0)) {
        columnWidths[columnIndex] = visibleWidth;
      }
    }
  }

  return rows
    .map((row) => {
      if (row.length === 0) {
        return "";
      }
      const cells = row.map((cell, columnIndex) =>
        columnIndex < row.length - 1 ? padVisible(cell, columnWidths[columnIndex] ?? 0) : cell,
      );
      return `${leadingIndent}${cells.join(columnGap)}`.trimEnd();
    })
    .join("\n");
}
