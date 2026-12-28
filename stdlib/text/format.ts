/**
 * `ttunlov:text/format`: Pure-TypeScript text layout and ANSI-aware column alignment utilities.
 */
import { strip } from "ttunlov:text/ansi";

const DEFAULT_INDENT = 0;
const DEFAULT_GAP = 2;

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
  /** Number of spaces inserted between adjacent columns (defaults to `2`). */
  readonly gap?: number;
  /** Number of leading spaces prepended to each formatted line (defaults to `0`). */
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

  const indent = Math.max(0, options?.indent ?? DEFAULT_INDENT);
  const gap = Math.max(0, options?.gap ?? DEFAULT_GAP);
  const leadingIndent = " ".repeat(indent);
  const columnGap = " ".repeat(gap);

  const columnWidths: number[] = [];
  const visibleWidthsByRow: (readonly number[])[] = [];

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (row === undefined) {
      visibleWidthsByRow.push([]);
      continue;
    }

    const rowVisibleWidths: number[] = [];
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const cell = row[columnIndex] ?? "";
      const visibleWidth = strip(cell).length;
      rowVisibleWidths.push(visibleWidth);

      const currentMaximum = columnWidths[columnIndex] ?? 0;
      if (visibleWidth > currentMaximum) {
        columnWidths[columnIndex] = visibleWidth;
      }
    }
    visibleWidthsByRow.push(rowVisibleWidths);
  }

  const formattedLines: string[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (row === undefined || row.length === 0) {
      formattedLines.push("");
      continue;
    }

    const rowVisibleWidths = visibleWidthsByRow[rowIndex] ?? [];
    let line = leadingIndent;
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      if (columnIndex > 0) {
        line += columnGap;
      }
      const cell = row[columnIndex] ?? "";
      line += cell;

      if (columnIndex < row.length - 1) {
        const visibleWidth = rowVisibleWidths[columnIndex] ?? 0;
        const columnWidth = columnWidths[columnIndex] ?? visibleWidth;
        line += " ".repeat(columnWidth - visibleWidth);
      }
    }

    formattedLines.push(line.trimEnd());
  }

  return formattedLines.join("\n");
}
