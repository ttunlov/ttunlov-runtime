/**
 * `ttunlov:serialize/csv`: Parses and serializes CSV documents.
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { JSONReplacerFunction, Replacer, Reviver } from "ttunlov:serialize/types";
import { walkReviver } from "ttunlov:serialize/values";
import { defineOwnProperty } from "ttunlov:shared/values";

const DEFAULT_DELIMITER = ",";
const DOUBLE_QUOTE = '"';
const CARRIAGE_RETURN = "\r";
const LINE_FEED = "\n";
const CODE_UNIT_LINE_FEED = 0x0a;
const CODE_UNIT_CARRIAGE_RETURN = 0x0d;
const CODE_UNIT_DOUBLE_QUOTE = 0x22;
const MAXIMUM_ASCII_CODE_POINT = 0x7f;

/**
 * Options controlling CSV parsing in `parse()`.
 *
 * @example
 * ```ts
 * import type { CSVParseOptions } from "ttunlov:serialize/csv";
 * import { parse } from "ttunlov:serialize/csv";
 *
 * const options: CSVParseOptions = { delimiter: "\t", hasHeaders: true };
 * const rows = parse("host\tport\n127.0.0.1\t8080\n", undefined, options);
 * console.log(rows);
 * ```
 */
export interface CSVParseOptions {
  /** Single ASCII field delimiter character. Defaults to `","`. */
  readonly delimiter?: string;
  /** Whether the first row contains column headers. Defaults to `true`. */
  readonly hasHeaders?: boolean;
}

/**
 * Options controlling CSV serialization in `stringify()`.
 *
 * @example
 * ```ts
 * import type { CSVStringifyOptions } from "ttunlov:serialize/csv";
 * import { stringify } from "ttunlov:serialize/csv";
 *
 * const options: CSVStringifyOptions = { delimiter: ";", headers: ["host", "port"] };
 * console.log(stringify([{ host: "127.0.0.1", port: 8080 }], null, options));
 * ```
 */
export interface CSVStringifyOptions {
  /** Single ASCII field delimiter character. Defaults to `","`. */
  readonly delimiter?: string;
  /** Explicit column header list, or `false` to omit the header row. Defaults to `true`. */
  readonly headers?: readonly string[] | boolean;
}

function consumeNewline(text: string, characterIndex: number): number {
  if (
    text.charCodeAt(characterIndex) === CODE_UNIT_CARRIAGE_RETURN &&
    text.charCodeAt(characterIndex + 1) === CODE_UNIT_LINE_FEED
  ) {
    return characterIndex + 2;
  }
  return characterIndex + 1;
}

function resolveDelimiter(rawDelimiter: string | undefined): string {
  if (rawDelimiter === undefined) {
    return DEFAULT_DELIMITER;
  }
  if (rawDelimiter.length === 1 && rawDelimiter.charCodeAt(0) <= MAXIMUM_ASCII_CODE_POINT) {
    return rawDelimiter;
  }
  throw new TypeError("CSV delimiter must be a single ASCII character");
}

function joinCSVCellParts(cellParts: readonly string[]): string {
  if (cellParts.length === 0) {
    return "";
  }
  if (cellParts.length === 1) {
    return cellParts[0] ?? "";
  }
  return cellParts.join("");
}

function parseCSVRecords(text: string, delimiter: string): string[][] {
  if (text.length === 0) {
    return [];
  }

  const delimiterCodeUnit = delimiter.charCodeAt(0);
  const records: string[][] = [];
  let currentRow: string[] = [];
  const cellParts: string[] = [];
  let chunkStart = 0;
  let isInQuotes = false;
  let hasStartedCell = false;
  let isAfterClosingQuote = false;
  let characterIndex = 0;

  const flushCellChunk = (endIndex: number): void => {
    if (endIndex > chunkStart) {
      cellParts.push(text.slice(chunkStart, endIndex));
    }
  };

  const commitCell = (endIndex: number): void => {
    flushCellChunk(endIndex);
    currentRow.push(joinCSVCellParts(cellParts));
    cellParts.length = 0;
    hasStartedCell = false;
    isAfterClosingQuote = false;
  };

  const commitRow = (endIndex: number): void => {
    commitCell(endIndex);
    records.push(currentRow);
    currentRow = [];
  };

  while (characterIndex < text.length) {
    const codeUnit = text.charCodeAt(characterIndex);

    if (isInQuotes) {
      if (codeUnit === CODE_UNIT_DOUBLE_QUOTE) {
        if (text.charCodeAt(characterIndex + 1) === CODE_UNIT_DOUBLE_QUOTE) {
          flushCellChunk(characterIndex + 1);
          characterIndex += 2;
          chunkStart = characterIndex;
          continue;
        }
        flushCellChunk(characterIndex);
        isInQuotes = false;
        isAfterClosingQuote = true;
        characterIndex += 1;
        chunkStart = characterIndex;
        continue;
      }
      characterIndex += 1;
      continue;
    }

    if (isAfterClosingQuote) {
      if (codeUnit === delimiterCodeUnit) {
        commitCell(characterIndex);
        characterIndex += 1;
        chunkStart = characterIndex;
        continue;
      }
      if (codeUnit === CODE_UNIT_CARRIAGE_RETURN || codeUnit === CODE_UNIT_LINE_FEED) {
        commitRow(characterIndex);
        characterIndex = consumeNewline(text, characterIndex);
        chunkStart = characterIndex;
        continue;
      }
      throw new SyntaxError(
        `Unexpected character '${text.charAt(characterIndex)}' after closing quote at offset ${characterIndex}`,
      );
    }

    if (codeUnit === CODE_UNIT_DOUBLE_QUOTE) {
      if (hasStartedCell) {
        throw new SyntaxError(`Unexpected quote inside unquoted field at offset ${characterIndex}`);
      }
      isInQuotes = true;
      hasStartedCell = true;
      characterIndex += 1;
      chunkStart = characterIndex;
      continue;
    }

    if (codeUnit === delimiterCodeUnit) {
      commitCell(characterIndex);
      characterIndex += 1;
      chunkStart = characterIndex;
      continue;
    }

    if (codeUnit === CODE_UNIT_CARRIAGE_RETURN || codeUnit === CODE_UNIT_LINE_FEED) {
      commitRow(characterIndex);
      characterIndex = consumeNewline(text, characterIndex);
      chunkStart = characterIndex;
      continue;
    }

    hasStartedCell = true;
    characterIndex += 1;
  }

  if (isInQuotes) {
    throw new SyntaxError("Unclosed quoted field in CSV input");
  }

  if (hasStartedCell || isAfterClosingQuote || currentRow.length > 0) {
    commitRow(characterIndex);
  }

  return records;
}

function parseCSVDocument(text: string, delimiter: string, hasHeaders: boolean): unknown[] {
  const records = parseCSVRecords(text, delimiter);
  if (!hasHeaders) {
    return records;
  }

  const headerRow = records[0];
  if (headerRow === undefined) {
    return [];
  }

  const rows: Record<string, string>[] = [];
  for (let rowIndex = 1; rowIndex < records.length; rowIndex += 1) {
    const record = records[rowIndex];
    if (record === undefined) {
      continue;
    }
    const rowObject: Record<string, string> = {};
    for (let columnIndex = 0; columnIndex < headerRow.length; columnIndex += 1) {
      const header = headerRow[columnIndex];
      if (header === undefined) {
        continue;
      }
      defineOwnProperty(rowObject, header, record[columnIndex] ?? "");
    }
    rows.push(rowObject);
  }
  return rows;
}

function isPlainRecord(entry: unknown): entry is Readonly<Record<string, unknown>> {
  return typeof entry === "object" && entry !== null && !Array.isArray(entry);
}

function resolveObjectColumns(
  rows: readonly Readonly<Record<string, unknown>>[],
  explicitHeaders: readonly string[] | undefined,
): readonly string[] {
  if (explicitHeaders !== undefined) {
    return [...explicitHeaders];
  }

  const seenColumns = new Set<string>();
  const columns: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seenColumns.has(key)) {
        seenColumns.add(key);
        columns.push(key);
      }
    }
  }
  return columns;
}

function stringifyCellValue(cellValue: unknown): string {
  if (cellValue === undefined || cellValue === null) {
    return "";
  }
  if (typeof cellValue === "string") {
    return cellValue;
  }
  if (typeof cellValue === "boolean") {
    return cellValue ? "true" : "false";
  }
  if (typeof cellValue === "number") {
    return String(cellValue);
  }
  return JSON.stringify(cellValue) ?? "";
}

function formatCSVCell(cellText: string, delimiter: string): string {
  const needsQuoting =
    cellText.includes(delimiter) ||
    cellText.includes(DOUBLE_QUOTE) ||
    cellText.includes(CARRIAGE_RETURN) ||
    cellText.includes(LINE_FEED);

  if (!needsQuoting) {
    return cellText;
  }
  return `${DOUBLE_QUOTE}${cellText.replaceAll(DOUBLE_QUOTE, `${DOUBLE_QUOTE}${DOUBLE_QUOTE}`)}${DOUBLE_QUOTE}`;
}

function formatCSVRow(cells: readonly string[], delimiter: string): string {
  return `${cells.map((cell) => formatCSVCell(cell, delimiter)).join(delimiter)}${LINE_FEED}`;
}

function stringifyCSVDocument(
  rootValue: unknown,
  delimiter: string,
  explicitHeaders: readonly string[] | undefined,
  includeHeaders: boolean,
): string {
  if (!Array.isArray(rootValue)) {
    throw new TypeError("CSV root value must be an array of objects or row arrays");
  }

  if (rootValue.length === 0) {
    if (includeHeaders && explicitHeaders !== undefined && explicitHeaders.length > 0) {
      return formatCSVRow(explicitHeaders, delimiter);
    }
    return "";
  }

  const isObjectRows = rootValue.every((entry) => isPlainRecord(entry));
  const isArrayRows = rootValue.every((entry): entry is unknown[] => Array.isArray(entry));
  if (!isObjectRows && !isArrayRows) {
    throw new TypeError("CSV rows must all be plain objects or all be arrays");
  }

  const outputRows: string[] = [];
  if (isObjectRows) {
    const objectRows = rootValue as readonly Readonly<Record<string, unknown>>[];
    const columns = resolveObjectColumns(objectRows, explicitHeaders);
    if (includeHeaders && columns.length > 0) {
      outputRows.push(formatCSVRow(columns, delimiter));
    }
    for (const row of objectRows) {
      const cells = columns.map((column) =>
        stringifyCellValue(Object.hasOwn(row, column) ? row[column] : undefined),
      );
      outputRows.push(formatCSVRow(cells, delimiter));
    }
    return outputRows.join("");
  }

  const arrayRows = rootValue as readonly (readonly unknown[])[];
  if (includeHeaders && explicitHeaders !== undefined && explicitHeaders.length > 0) {
    outputRows.push(formatCSVRow(explicitHeaders, delimiter));
  }
  for (const row of arrayRows) {
    const cells = row.map((cell) => stringifyCellValue(cell));
    outputRows.push(formatCSVRow(cells, delimiter));
  }
  return outputRows.join("");
}

/**
 * Parses a CSV string into an array of keyed row objects (when
 * `options.hasHeaders` is `true`, the default) or an array of string arrays
 * (when `options.hasHeaders` is `false`).
 *
 * @param text CSV document string to parse.
 * @param reviver Optional callback invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property.
 * @param options Optional delimiter and header configuration.
 * @returns Parsed array of row objects or row arrays.
 * @throws `SyntaxError` When `text` is not valid CSV.
 * @throws `TypeError` When `options.delimiter` is not a single ASCII character.
 *
 * @example
 * ```ts
 * import * as CSV from "ttunlov:serialize/csv";
 *
 * const rows = CSV.parse("name,port\napp,8080\n", (key, value) =>
 *   key === "port" ? Number(value) : value,
 * ) as readonly { readonly name: string; readonly port: number }[];
 * console.log(rows[0]?.port);
 * ```
 */
export function parse(text: string, reviver?: Reviver, options?: CSVParseOptions): unknown {
  const delimiter = resolveDelimiter(options?.delimiter);
  const hasHeaders = options?.hasHeaders ?? true;
  const parsed = parseCSVDocument(String(text), delimiter, hasHeaders);
  return typeof reviver === "function" ? walkReviver(parsed, reviver) : parsed;
}

/**
 * Serializes an array of plain objects or row arrays into a CSV string.
 *
 * Objects implementing `toJSON()` are converted via that method first. Passing
 * a string array as `replacer` selects and orders the output columns.
 *
 * @param value Array of plain row objects or row arrays.
 * @param replacer Optional filter function `(key, value) => unknown`, column allowlist array, or `null`.
 * @param options Optional delimiter and header configuration.
 * @returns Serialized CSV string.
 * @throws `TypeError` When `value` is not an array of objects or arrays, `options.delimiter` is invalid, or `value` contains circular references or `BigInt` without `toJSON()`.
 *
 * @example
 * ```ts
 * import * as CSV from "ttunlov:serialize/csv";
 *
 * const csvText = CSV.stringify(
 *   [
 *     { host: "127.0.0.1", port: 8080, secret: "omit" },
 *     { host: "0.0.0.0", port: 9000, secret: "omit" },
 *   ],
 *   ["host", "port"],
 * );
 * console.log(csvText);
 * ```
 */
export function stringify(
  value: unknown,
  replacer?: Replacer,
  options?: CSVStringifyOptions,
): string {
  const delimiter = resolveDelimiter(options?.delimiter);
  const normalizedJSON = JSON.stringify(
    value,
    (replacer ?? undefined) as JSONReplacerFunction | undefined,
  );
  if (normalizedJSON === undefined) {
    throw new TypeError("CSV root value must be an array of objects or row arrays");
  }

  const normalizedValue: unknown = JSON.parse(normalizedJSON);
  const explicitHeaders = Array.isArray(options?.headers)
    ? options.headers
    : Array.isArray(replacer)
      ? replacer.map(String)
      : undefined;
  const includeHeaders = options?.headers !== false;

  return stringifyCSVDocument(normalizedValue, delimiter, explicitHeaders, includeHeaders);
}
