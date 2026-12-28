/**
 * `ttunlov:text/_jinja2/filters`: Built-in Jinja2 template filters. Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */

import type { BuiltinFilterHandler, RenderState, SafeString } from "ttunlov:text/_jinja2/types";
import {
  compareValues,
  defineOwnProperty,
  escapeHTML,
  getOption,
  isPlainRecord,
  isSafeString,
  isTruthy,
  markSafe,
  replaceOccurrences,
  resolveAttributePath,
  stringifyValue,
  toCapitalized,
  toIterableArray,
  toTitleCase,
  trimWithChars,
  unwrapSafe,
  valuesEqual,
} from "ttunlov:text/_jinja2/types";

function filterDefault(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): unknown {
  const defaultValue = getOption(positional, keywords, 0, "default_value") ?? "";
  const useBoolean = isTruthy(getOption(positional, keywords, 1, "boolean"));
  if (useBoolean) {
    return isTruthy(value) ? value : defaultValue;
  }
  return value === undefined ? defaultValue : value;
}

function filterEscape(value: unknown): SafeString {
  if (isSafeString(value)) {
    return value;
  }
  return markSafe(escapeHTML(stringifyValue(value)));
}

function filterSort(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): unknown[] {
  const reverse = isTruthy(getOption(positional, keywords, 0, "reverse"));
  const caseSensitive = isTruthy(getOption(positional, keywords, 1, "case_sensitive"));
  const attribute = getOption(positional, keywords, 2, "attribute");
  const attributePath =
    attribute !== undefined && attribute !== null ? String(unwrapSafe(attribute)) : undefined;

  const items = [...toIterableArray(value)];
  items.sort((left, right) => {
    let leftKey = attributePath !== undefined ? resolveAttributePath(left, attributePath) : left;
    let rightKey = attributePath !== undefined ? resolveAttributePath(right, attributePath) : right;
    if (!caseSensitive) {
      const unwrappedLeft = unwrapSafe(leftKey);
      const unwrappedRight = unwrapSafe(rightKey);
      if (typeof unwrappedLeft === "string" && typeof unwrappedRight === "string") {
        leftKey = unwrappedLeft.toLowerCase();
        rightKey = unwrappedRight.toLowerCase();
      }
    }
    const ordering = compareValues(leftKey, rightKey);
    return reverse ? -ordering : ordering;
  });
  return items;
}

function filterRound(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): number {
  const numeric = Number(unwrapSafe(value));
  const precisionRaw = getOption(positional, keywords, 0, "precision");
  const precision = precisionRaw === undefined ? 0 : Math.trunc(Number(unwrapSafe(precisionRaw)));
  const methodRaw = getOption(positional, keywords, 1, "method");
  const method = methodRaw === undefined ? "common" : String(unwrapSafe(methodRaw));
  const factor = 10 ** precision;
  const scaled = numeric * factor;
  let rounded: number;
  if (method === "ceil") {
    rounded = Math.ceil(scaled);
  } else if (method === "floor") {
    rounded = Math.floor(scaled);
  } else {
    rounded = Math.round(scaled);
  }
  return rounded / factor;
}

function filterIndent(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): string {
  const text = stringifyValue(value);
  const widthRaw = getOption(positional, keywords, 0, "width");
  const prefix =
    typeof unwrapSafe(widthRaw) === "string"
      ? String(unwrapSafe(widthRaw))
      : " ".repeat(
          widthRaw === undefined ? 4 : Math.max(0, Math.trunc(Number(unwrapSafe(widthRaw)))),
        );
  const indentFirst = isTruthy(getOption(positional, keywords, 1, "first"));
  const indentBlank = isTruthy(getOption(positional, keywords, 2, "blank"));

  const lines = text.split("\n");
  return lines
    .map((lineText, lineIndex) => {
      if (lineIndex === 0 && !indentFirst) {
        return lineText;
      }
      if (lineText.length === 0 && !indentBlank) {
        return lineText;
      }
      return prefix + lineText;
    })
    .join("\n");
}

function filterBatch(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): unknown[][] {
  const items = toIterableArray(value);
  const lineCount = Math.max(
    1,
    Math.trunc(Number(unwrapSafe(getOption(positional, keywords, 0, "linecount") ?? 1))),
  );
  const hasFill =
    (keywords !== undefined && Object.hasOwn(keywords, "fill_with")) || positional.length >= 2;
  const fillWith = getOption(positional, keywords, 1, "fill_with");
  const batches: unknown[][] = [];

  for (let index = 0; index < items.length; index += lineCount) {
    const chunk = items.slice(index, index + lineCount);
    if (hasFill && chunk.length < lineCount) {
      while (chunk.length < lineCount) {
        chunk.push(fillWith);
      }
    }
    batches.push(chunk);
  }
  return batches;
}

function filterSlice(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): unknown[][] {
  const items = toIterableArray(value);
  const sliceCount = Math.max(
    1,
    Math.trunc(Number(unwrapSafe(getOption(positional, keywords, 0, "slices") ?? 1))),
  );
  const hasFill =
    (keywords !== undefined && Object.hasOwn(keywords, "fill_with")) || positional.length >= 2;
  const fillWith = getOption(positional, keywords, 1, "fill_with");
  const baseSize = Math.floor(items.length / sliceCount);
  const remainder = items.length % sliceCount;
  const result: unknown[][] = [];
  let offset = 0;

  for (let sliceIndex = 0; sliceIndex < sliceCount; sliceIndex += 1) {
    const chunkSize = baseSize + (sliceIndex < remainder ? 1 : 0);
    const chunk = items.slice(offset, offset + chunkSize);
    offset += chunkSize;
    if (hasFill && remainder > 0 && sliceIndex >= remainder) {
      chunk.push(fillWith);
    }
    result.push(chunk);
  }
  return result;
}

function filterUnique(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): unknown[] {
  const caseSensitive = isTruthy(getOption(positional, keywords, 0, "case_sensitive"));
  const attribute = getOption(positional, keywords, 1, "attribute");
  const attributePath =
    attribute !== undefined && attribute !== null ? String(unwrapSafe(attribute)) : undefined;

  const items = toIterableArray(value);
  const result: unknown[] = [];
  const seenKeys: unknown[] = [];

  for (const item of items) {
    let key = attributePath !== undefined ? resolveAttributePath(item, attributePath) : item;
    if (!caseSensitive) {
      const unwrapped = unwrapSafe(key);
      if (typeof unwrapped === "string") {
        key = unwrapped.toLowerCase();
      }
    }
    let alreadySeen = false;
    for (const seenKey of seenKeys) {
      if (valuesEqual(seenKey, key)) {
        alreadySeen = true;
        break;
      }
    }
    if (!alreadySeen) {
      seenKeys.push(key);
      result.push(item);
    }
  }
  return result;
}

function filterMap(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
  state: RenderState,
): unknown[] {
  const items = toIterableArray(value);
  if (keywords !== undefined && Object.hasOwn(keywords, "attribute")) {
    const attributePath = String(unwrapSafe(keywords["attribute"]));
    const hasDefault = Object.hasOwn(keywords, "default");
    const defaultValue = keywords["default"];
    return items.map((item) => {
      const resolved = resolveAttributePath(item, attributePath);
      return resolved === undefined && hasDefault ? defaultValue : resolved;
    });
  }
  const filterName = String(unwrapSafe(positional[0] ?? ""));
  const extraArgs = positional.slice(1);
  return items.map((item) => state.invokeFilter(filterName, item, extraArgs, keywords, state));
}

function filterSelectOrReject(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
  isReject: boolean,
  attributePath: string | undefined,
  state: RenderState,
): unknown[] {
  const items = toIterableArray(value);
  const testNameRaw = positional[0];
  const testName = testNameRaw !== undefined ? String(unwrapSafe(testNameRaw)) : undefined;
  const extraArgs = positional.slice(1);

  const result: unknown[] = [];
  for (const item of items) {
    const candidate =
      attributePath !== undefined ? resolveAttributePath(item, attributePath) : item;
    const passed =
      testName === undefined
        ? isTruthy(candidate)
        : state.runTest(testName, candidate, extraArgs, keywords);
    if (isReject ? !passed : passed) {
      result.push(item);
    }
  }
  return result;
}

function filterMinOrMax(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
  isMax: boolean,
): unknown {
  const items = toIterableArray(value);
  if (items.length === 0) {
    return undefined;
  }
  const caseSensitive = isTruthy(getOption(positional, keywords, 0, "case_sensitive"));
  const attribute = getOption(positional, keywords, 1, "attribute");
  const attributePath =
    attribute !== undefined && attribute !== null ? String(unwrapSafe(attribute)) : undefined;

  let bestItem = items[0];
  let bestKey = extractComparisonKey(bestItem, attributePath, caseSensitive);

  for (let index = 1; index < items.length; index += 1) {
    const currentItem = items[index];
    const currentKey = extractComparisonKey(currentItem, attributePath, caseSensitive);
    const ordering = compareValues(currentKey, bestKey);
    if (isMax ? ordering > 0 : ordering < 0) {
      bestItem = currentItem;
      bestKey = currentKey;
    }
  }
  return bestItem;
}

function extractComparisonKey(
  item: unknown,
  attributePath: string | undefined,
  caseSensitive: boolean,
): unknown {
  const key = attributePath !== undefined ? resolveAttributePath(item, attributePath) : item;
  const unwrapped = unwrapSafe(key);
  if (!caseSensitive && typeof unwrapped === "string") {
    return unwrapped.toLowerCase();
  }
  return unwrapped;
}

function filterToJSON(
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): SafeString {
  const indentRaw = getOption(positional, keywords, 0, "indent");
  const indent =
    indentRaw === undefined || indentRaw === null
      ? undefined
      : Math.max(0, Math.trunc(Number(unwrapSafe(indentRaw))));
  const serialized = JSON.stringify(unwrapDeep(value), undefined, indent);
  return markSafe(serialized ?? "null");
}

function unwrapDeep(value: unknown): unknown {
  const unwrapped = unwrapSafe(value);
  if (Array.isArray(unwrapped)) {
    return unwrapped.map((entry) => unwrapDeep(entry));
  }
  if (isPlainRecord(unwrapped)) {
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(unwrapped)) {
      defineOwnProperty(result, key, unwrapDeep(unwrapped[key]));
    }
    return result;
  }
  return unwrapped;
}

function filterURLEncode(value: unknown): string {
  const unwrapped = unwrapSafe(value);
  if (typeof unwrapped === "string") {
    return encodeURIComponent(unwrapped);
  }
  if (isPlainRecord(unwrapped)) {
    return Object.entries(unwrapped)
      .map(
        ([entryKey, entryValue]) =>
          `${encodeURIComponent(entryKey)}=${encodeURIComponent(stringifyValue(entryValue))}`,
      )
      .join("&");
  }
  if (Array.isArray(unwrapped)) {
    return unwrapped
      .map((entry) => {
        if (Array.isArray(entry) && entry.length >= 2) {
          return `${encodeURIComponent(stringifyValue(entry[0]))}=${encodeURIComponent(stringifyValue(entry[1]))}`;
        }
        return encodeURIComponent(stringifyValue(entry));
      })
      .join("&");
  }
  return encodeURIComponent(stringifyValue(unwrapped));
}

/** Registry of built-in Jinja2 filters keyed by filter name. */
export const BUILTIN_FILTERS: ReadonlyMap<string, BuiltinFilterHandler> = new Map<
  string,
  BuiltinFilterHandler
>([
  ["upper", (value) => stringifyValue(value).toUpperCase()],
  ["lower", (value) => stringifyValue(value).toLowerCase()],
  ["title", (value) => toTitleCase(stringifyValue(value))],
  ["capitalize", (value) => toCapitalized(stringifyValue(value))],
  ["trim", (value, positional) => trimWithChars(stringifyValue(value), positional[0])],
  [
    "replace",
    (value, positional) =>
      replaceOccurrences(
        stringifyValue(value),
        String(unwrapSafe(positional[0] ?? "")),
        String(unwrapSafe(positional[1] ?? "")),
        positional[2],
      ),
  ],
  ["default", (value, positional, keywords) => filterDefault(value, positional, keywords)],
  ["d", (value, positional, keywords) => filterDefault(value, positional, keywords)],
  [
    "length",
    (value) => {
      const unwrapped = unwrapSafe(value);
      if (typeof unwrapped === "string" || Array.isArray(unwrapped)) {
        return unwrapped.length;
      }
      if (unwrapped instanceof Map || unwrapped instanceof Set) {
        return unwrapped.size;
      }
      if (isPlainRecord(unwrapped)) {
        return Object.keys(unwrapped).length;
      }
      return 0;
    },
  ],
  [
    "count",
    (value) => {
      const unwrapped = unwrapSafe(value);
      if (typeof unwrapped === "string" || Array.isArray(unwrapped)) {
        return unwrapped.length;
      }
      if (unwrapped instanceof Map || unwrapped instanceof Set) {
        return unwrapped.size;
      }
      if (isPlainRecord(unwrapped)) {
        return Object.keys(unwrapped).length;
      }
      return 0;
    },
  ],
  [
    "first",
    (value) => {
      const unwrapped = unwrapSafe(value);
      if (typeof unwrapped === "string") {
        return unwrapped.length > 0 ? unwrapped.charAt(0) : undefined;
      }
      const items = toIterableArray(unwrapped);
      return items[0];
    },
  ],
  [
    "last",
    (value) => {
      const unwrapped = unwrapSafe(value);
      if (typeof unwrapped === "string") {
        return unwrapped.length > 0 ? unwrapped.charAt(unwrapped.length - 1) : undefined;
      }
      const items = toIterableArray(unwrapped);
      return items.length > 0 ? items[items.length - 1] : undefined;
    },
  ],
  [
    "join",
    (value, positional, keywords) => {
      const separator = String(unwrapSafe(getOption(positional, keywords, 0, "d") ?? ""));
      const attribute = getOption(positional, keywords, 1, "attribute");
      const attributePath =
        attribute !== undefined && attribute !== null ? String(unwrapSafe(attribute)) : undefined;
      return toIterableArray(value)
        .map((item) =>
          stringifyValue(
            attributePath !== undefined ? resolveAttributePath(item, attributePath) : item,
          ),
        )
        .join(separator);
    },
  ],
  [
    "reverse",
    (value) => {
      const unwrapped = unwrapSafe(value);
      if (typeof unwrapped === "string") {
        return Array.from(unwrapped).reverse().join("");
      }
      return [...toIterableArray(unwrapped)].reverse();
    },
  ],
  ["sort", (value, positional, keywords) => filterSort(value, positional, keywords)],
  ["abs", (value) => Math.abs(Number(unwrapSafe(value)))],
  ["round", (value, positional, keywords) => filterRound(value, positional, keywords)],
  [
    "int",
    (value, positional, keywords) => {
      const defaultValue = Number(unwrapSafe(getOption(positional, keywords, 0, "default") ?? 0));
      const baseRaw = getOption(positional, keywords, 1, "base");
      const base = baseRaw === undefined ? 10 : Math.trunc(Number(unwrapSafe(baseRaw)));
      const unwrapped = unwrapSafe(value);
      if (typeof unwrapped === "number") {
        return Number.isFinite(unwrapped) ? Math.trunc(unwrapped) : defaultValue;
      }
      if (typeof unwrapped === "boolean") {
        return unwrapped ? 1 : 0;
      }
      if (typeof unwrapped === "string") {
        const parsed =
          base === 10 ? Number.parseInt(unwrapped, 10) : Number.parseInt(unwrapped, base);
        return Number.isNaN(parsed) ? defaultValue : parsed;
      }
      return defaultValue;
    },
  ],
  [
    "float",
    (value, positional, keywords) => {
      const defaultValue = Number(unwrapSafe(getOption(positional, keywords, 0, "default") ?? 0.0));
      const unwrapped = unwrapSafe(value);
      if (typeof unwrapped === "number") {
        return Number.isFinite(unwrapped) ? unwrapped : defaultValue;
      }
      if (typeof unwrapped === "boolean") {
        return unwrapped ? 1.0 : 0.0;
      }
      if (typeof unwrapped === "string") {
        const parsed = Number.parseFloat(unwrapped);
        return Number.isNaN(parsed) ? defaultValue : parsed;
      }
      return defaultValue;
    },
  ],
  ["string", (value) => stringifyValue(value)],
  ["list", (value) => [...toIterableArray(value)]],
  ["safe", (value) => markSafe(stringifyValue(value))],
  ["escape", (value) => filterEscape(value)],
  ["e", (value) => filterEscape(value)],
  ["tojson", (value, positional, keywords) => filterToJSON(value, positional, keywords)],
  ["indent", (value, positional, keywords) => filterIndent(value, positional, keywords)],
  ["batch", (value, positional, keywords) => filterBatch(value, positional, keywords)],
  ["slice", (value, positional, keywords) => filterSlice(value, positional, keywords)],
  ["unique", (value, positional, keywords) => filterUnique(value, positional, keywords)],
  [
    "items",
    (value) => {
      const unwrapped = unwrapSafe(value);
      if (isPlainRecord(unwrapped)) {
        return Object.entries(unwrapped);
      }
      if (unwrapped instanceof Map) {
        return Array.from(unwrapped.entries());
      }
      return [];
    },
  ],
  ["map", (value, positional, keywords, state) => filterMap(value, positional, keywords, state)],
  [
    "select",
    (value, positional, keywords, state) =>
      filterSelectOrReject(value, positional, keywords, false, undefined, state),
  ],
  [
    "reject",
    (value, positional, keywords, state) =>
      filterSelectOrReject(value, positional, keywords, true, undefined, state),
  ],
  [
    "selectattr",
    (value, positional, keywords, state) =>
      filterSelectOrReject(
        value,
        positional.slice(1),
        keywords,
        false,
        String(unwrapSafe(positional[0] ?? "")),
        state,
      ),
  ],
  [
    "rejectattr",
    (value, positional, keywords, state) =>
      filterSelectOrReject(
        value,
        positional.slice(1),
        keywords,
        true,
        String(unwrapSafe(positional[0] ?? "")),
        state,
      ),
  ],
  ["min", (value, positional, keywords) => filterMinOrMax(value, positional, keywords, false)],
  ["max", (value, positional, keywords) => filterMinOrMax(value, positional, keywords, true)],
  [
    "sum",
    (value, positional, keywords) => {
      const attribute = getOption(positional, keywords, 0, "attribute");
      const attributePath =
        attribute !== undefined && attribute !== null ? String(unwrapSafe(attribute)) : undefined;
      const startRaw = getOption(positional, keywords, 1, "start");
      let total = startRaw === undefined ? 0 : Number(unwrapSafe(startRaw));
      for (const item of toIterableArray(value)) {
        const entry =
          attributePath !== undefined ? resolveAttributePath(item, attributePath) : item;
        total += Number(unwrapSafe(entry));
      }
      return total;
    },
  ],
  ["urlencode", (value) => filterURLEncode(value)],
]);
