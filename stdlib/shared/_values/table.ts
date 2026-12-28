/**
 * Aligned text table rendering helpers for `ttunlov:shared/values`.
 *
 * @module
 * @internal
 */
import { prettyPrint } from "ttunlov:shared/_values/pretty-print";
import { strip } from "ttunlov:text/ansi";
import { formatAlignedRows } from "ttunlov:text/format";

/**
 * Available border glyph presets for `formatTable()`.
 *
 * @example
 * ```ts
 * import { formatTable, TABLE_BORDER_STYLE } from "ttunlov:shared/values";
 *
 * const table = formatTable([{ name: "alpha" }], { border: TABLE_BORDER_STYLE.ascii });
 * console.log(table);
 * ```
 */
export const TABLE_BORDER_STYLE: {
  readonly ascii: "ascii";
  readonly box: "box";
  readonly none: "none";
  readonly rounded: "rounded";
} = {
  rounded: "rounded",
  box: "box",
  ascii: "ascii",
  none: "none",
} as const;

/**
 * Border style union accepted by `FormatTableOptions.border`.
 *
 * @example
 * ```ts
 * import type { TableBorderStyle } from "ttunlov:shared/values";
 * import { formatTable } from "ttunlov:shared/values";
 *
 * const border: TableBorderStyle = "rounded";
 * console.log(formatTable([{ name: "alpha" }], { border }));
 * ```
 */
export type TableBorderStyle = (typeof TABLE_BORDER_STYLE)[keyof typeof TABLE_BORDER_STYLE];

/**
 * Options for `formatTable()`.
 *
 * @example
 * ```ts
 * import type { FormatTableOptions } from "ttunlov:shared/values";
 * import { formatTable, TABLE_BORDER_STYLE } from "ttunlov:shared/values";
 *
 * const options: FormatTableOptions = {
 *   columns: ["name"],
 *   border: TABLE_BORDER_STYLE.box,
 *   showIndex: true,
 * };
 * console.log(formatTable([{ name: "alpha", extra: 1 }], options));
 * ```
 */
export interface FormatTableOptions {
  /** Border glyph preset (`default: "rounded"`). */
  readonly border?: TableBorderStyle;
  /** Explicit column names and order to project from row objects. */
  readonly columns?: readonly string[];
  /** Prepends an `(index)` column showing array indices or record keys (`default: false`). */
  readonly showIndex?: boolean;
}

interface BorderGlyphs {
  readonly bottomJoin: string;
  readonly bottomLeft: string;
  readonly bottomRight: string;
  readonly horizontal: string;
  readonly middleJoin: string;
  readonly middleLeft: string;
  readonly middleRight: string;
  readonly topJoin: string;
  readonly topLeft: string;
  readonly topRight: string;
  readonly vertical: string;
}

const TABLE_CELL_INSPECT_DEPTH = 1;

const BORDER_GLYPHS_BY_STYLE: Readonly<Record<Exclude<TableBorderStyle, "none">, BorderGlyphs>> = {
  rounded: {
    horizontal: "─",
    vertical: "│",
    topLeft: "╭",
    topJoin: "┬",
    topRight: "╮",
    middleLeft: "├",
    middleJoin: "┼",
    middleRight: "┤",
    bottomLeft: "╰",
    bottomJoin: "┴",
    bottomRight: "╯",
  },
  box: {
    horizontal: "─",
    vertical: "│",
    topLeft: "┌",
    topJoin: "┬",
    topRight: "┐",
    middleLeft: "├",
    middleJoin: "┼",
    middleRight: "┤",
    bottomLeft: "└",
    bottomJoin: "┴",
    bottomRight: "┘",
  },
  ascii: {
    horizontal: "-",
    vertical: "|",
    topLeft: "+",
    topJoin: "+",
    topRight: "+",
    middleLeft: "+",
    middleJoin: "+",
    middleRight: "+",
    bottomLeft: "+",
    bottomJoin: "+",
    bottomRight: "+",
  },
};

/**
 * Renders an array of objects/primitives or a plain record as an aligned text table.
 *
 * Column widths are measured using `strip()` from `ttunlov:text/ansi` so cells containing ANSI
 * escape sequences remain aligned.
 *
 * @param tabularData Array or plain object containing rows to render.
 * @param options Optional column projection, border preset, and index column settings.
 * @returns Formatted table string, or an empty string when there are no renderable rows or columns.
 *
 * @example
 * ```ts
 * import { formatTable, TABLE_BORDER_STYLE } from "ttunlov:shared/values";
 *
 * const output = formatTable(
 *   [
 *     { name: "alpha", count: 12 },
 *     { name: "beta", count: 7 },
 *   ],
 *   { border: TABLE_BORDER_STYLE.box },
 * );
 * console.log(output);
 * ```
 */
export function formatTable(tabularData: unknown, options?: FormatTableOptions): string {
  if (tabularData === null || tabularData === undefined || typeof tabularData !== "object") {
    return "";
  }
  const rowEntries = collectTableRowEntries(tabularData);
  if (rowEntries.length === 0) {
    return "";
  }
  const columnNames = discoverTableColumns(rowEntries, options?.columns);
  const shouldShowIndex = options?.showIndex ?? false;
  if (columnNames.length === 0 && !shouldShowIndex) {
    return "";
  }
  const headerCells = shouldShowIndex ? ["(index)", ...columnNames] : [...columnNames];
  const renderedRows = buildTableRows(rowEntries, columnNames, shouldShowIndex);
  const borderStyle = options?.border ?? TABLE_BORDER_STYLE.rounded;
  if (borderStyle === TABLE_BORDER_STYLE.none) {
    return formatAlignedRows([headerCells, ...renderedRows]);
  }
  const columnWidths = measureColumnWidths(headerCells, renderedRows);
  return renderBorderedTable(headerCells, renderedRows, columnWidths, borderStyle);
}

function collectTableRowEntries(tabularData: object): readonly (readonly [string, unknown])[] {
  if (Array.isArray(tabularData)) {
    return tabularData.map((rowElement: unknown, rowIndex: number): readonly [string, unknown] => [
      String(rowIndex),
      rowElement,
    ]);
  }
  const record = tabularData as Readonly<Record<string, unknown>>;
  return Object.keys(record).map((rowKey: string): readonly [string, unknown] => [
    rowKey,
    record[rowKey],
  ]);
}

function discoverTableColumns(
  rowEntries: readonly (readonly [string, unknown])[],
  requestedColumns: readonly string[] | undefined,
): readonly string[] {
  if (Array.isArray(requestedColumns)) {
    return requestedColumns.map(String);
  }
  const discoveredColumns = new Set<string>();
  let hasPrimitiveRow = false;
  for (const [, rowPayload] of rowEntries) {
    if (rowPayload !== null && typeof rowPayload === "object") {
      for (const propertyKey of Object.keys(rowPayload as Readonly<Record<string, unknown>>)) {
        discoveredColumns.add(propertyKey);
      }
    } else {
      hasPrimitiveRow = true;
    }
  }
  const columnNames = Array.from(discoveredColumns);
  if (hasPrimitiveRow) {
    columnNames.push("Values");
  }
  return columnNames;
}

function buildTableRows(
  rowEntries: readonly (readonly [string, unknown])[],
  columnNames: readonly string[],
  shouldShowIndex: boolean,
): readonly (readonly string[])[] {
  return rowEntries.map(([rowLabel, rowPayload]: readonly [string, unknown]): readonly string[] => {
    const cells: string[] = shouldShowIndex ? [rowLabel] : [];
    for (const columnName of columnNames) {
      if (rowPayload !== null && typeof rowPayload === "object") {
        const rowRecord = rowPayload as Readonly<Record<string, unknown>>;
        cells.push(
          Object.hasOwn(rowRecord, columnName) ? formatTableCell(rowRecord[columnName]) : "",
        );
      } else if (columnName === "Values") {
        cells.push(formatTableCell(rowPayload));
      } else {
        cells.push("");
      }
    }
    return cells;
  });
}

function formatTableCell(cellEntry: unknown): string {
  if (cellEntry === undefined) {
    return "";
  }
  if (typeof cellEntry === "string") {
    return cellEntry;
  }
  return prettyPrint(cellEntry, {
    depth: TABLE_CELL_INSPECT_DEPTH,
    compact: true,
    useColor: false,
  });
}

function measureColumnWidths(
  headerCells: readonly string[],
  renderedRows: readonly (readonly string[])[],
): readonly number[] {
  return headerCells.map((headerLabel: string, columnIndex: number): number => {
    let maximumWidth = strip(headerLabel).length;
    for (const row of renderedRows) {
      const cellText = row[columnIndex] ?? "";
      const visibleWidth = strip(cellText).length;
      if (visibleWidth > maximumWidth) {
        maximumWidth = visibleWidth;
      }
    }
    return maximumWidth;
  });
}

function padVisibleCell(cellText: string, targetWidth: number): string {
  const paddingLength = Math.max(0, targetWidth - strip(cellText).length);
  return cellText + " ".repeat(paddingLength);
}

function renderBorderedTable(
  headerCells: readonly string[],
  renderedRows: readonly (readonly string[])[],
  columnWidths: readonly number[],
  borderStyle: Exclude<TableBorderStyle, "none">,
): string {
  const glyphs = BORDER_GLYPHS_BY_STYLE[borderStyle];
  const buildRule = (left: string, join: string, right: string): string =>
    left +
    columnWidths
      .map((columnWidth: number): string => glyphs.horizontal.repeat(columnWidth + 2))
      .join(join) +
    right;
  const formatLine = (cells: readonly string[]): string =>
    `${glyphs.vertical} ` +
    cells
      .map((cellText: string, columnIndex: number): string =>
        padVisibleCell(cellText, columnWidths[columnIndex] ?? 0),
      )
      .join(` ${glyphs.vertical} `) +
    ` ${glyphs.vertical}`;

  const lines: string[] = [
    buildRule(glyphs.topLeft, glyphs.topJoin, glyphs.topRight),
    formatLine(headerCells),
    buildRule(glyphs.middleLeft, glyphs.middleJoin, glyphs.middleRight),
  ];
  for (const row of renderedRows) {
    lines.push(formatLine(row));
  }
  lines.push(buildRule(glyphs.bottomLeft, glyphs.bottomJoin, glyphs.bottomRight));
  return lines.join("\n");
}
