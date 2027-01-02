/**
 * TOML serialization and value formatting helpers.
 *
 * @module ttunlov:serialize/_toml/stringify
 * @internal
 */
import type { TomlRecord } from "ttunlov:serialize/_toml/types";
import type { JSONReplacerFunction, Replacer } from "ttunlov:serialize/types";
import { buildAllowedKeySet, formatDoubleQuotedString } from "ttunlov:serialize/_internal/text";
import { BARE_KEY_PATTERN, MAXIMUM_INDENT_LENGTH } from "ttunlov:serialize/_toml/types";
import { defineOwnProperty, isPlainRecord } from "ttunlov:shared/values";

/**
 * Serializes a plain JavaScript object into a TOML string.
 *
 * Objects implementing `toJSON()` are converted via that method first. Passing
 * a positive `space` number or non-empty `space` string enables multi-line
 * pretty-printed output.
 *
 * @param value Plain object to serialize as the root TOML table.
 * @param replacer Optional filter function `(key, value) => unknown`, property allowlist array, or `null`.
 * @param space Optional formatting hint. Any positive number or non-empty string enables pretty-printed output.
 * @returns Serialized TOML string.
 * @throws `TypeError` When `value` is not a plain object, contains `null`, contains circular references, or contains unsupported values such as `BigInt` without `toJSON()`.
 *
 * @example
 * ```ts
 * import * as TOML from "ttunlov:serialize/toml";
 *
 * const record = {
 *   host: "127.0.0.1",
 *   port: 8080,
 *   secretToken: "omit-me",
 * };
 *
 * const serialized = TOML.stringify(record, ["host", "port"], 2);
 * console.log(serialized);
 * ```
 */
export function stringify(value: unknown, replacer?: Replacer, space?: string | number): string {
  return stringifyToml(value, replacer, space);
}

function resolveToJsonAndReplacer(
  holder: object,
  key: string,
  rawValue: unknown,
  replacerFunction: JSONReplacerFunction | undefined,
): unknown {
  let currentValue = rawValue;

  if (currentValue !== null && typeof currentValue === "object") {
    const toJSONMethod: unknown = Reflect.get(currentValue, "toJSON");
    if (typeof toJSONMethod === "function") {
      currentValue = Reflect.apply(toJSONMethod, currentValue, [key]);
    }
  }

  if (replacerFunction !== undefined) {
    currentValue = replacerFunction.call(holder, key, currentValue);
  }

  if (
    currentValue === undefined ||
    typeof currentValue === "function" ||
    typeof currentValue === "symbol"
  ) {
    return undefined;
  }
  if (currentValue === null) {
    throw new TypeError("TOML does not support null values");
  }
  if (typeof currentValue === "bigint") {
    throw new TypeError("TOML does not support BigInt values");
  }
  return currentValue;
}

function collectTableKeyGroups(table: Readonly<TomlRecord>): {
  readonly directKeys: readonly string[];
  readonly childTableKeys: readonly string[];
  readonly arrayTableKeys: readonly string[];
} {
  const directKeys: string[] = [];
  const childTableKeys: string[] = [];
  const arrayTableKeys: string[] = [];

  for (const key of Object.keys(table)) {
    const entry = table[key];
    if (isPlainRecord(entry)) {
      if (Object.keys(entry).length === 0) {
        directKeys.push(key);
      } else {
        childTableKeys.push(key);
      }
    } else if (isArrayOfTables(entry)) {
      arrayTableKeys.push(key);
    } else {
      directKeys.push(key);
    }
  }

  return { directKeys, childTableKeys, arrayTableKeys };
}

export function stringifyToml(
  value: unknown,
  replacer: Replacer | undefined,
  space: string | number | undefined,
): string {
  const replacerFunction = typeof replacer === "function" ? replacer : undefined;
  const allowedKeys = buildAllowedKeySet(replacer);
  const ancestors = new Set<object>();

  function normalizeValue(holder: object, key: string, rawValue: unknown): unknown {
    const currentValue = resolveToJsonAndReplacer(holder, key, rawValue, replacerFunction);
    if (currentValue === undefined || typeof currentValue !== "object" || currentValue === null) {
      return currentValue;
    }

    if (ancestors.has(currentValue)) {
      throw new TypeError("Converting circular structure to TOML");
    }

    ancestors.add(currentValue);
    try {
      if (Array.isArray(currentValue)) {
        const normalizedArray: unknown[] = [];
        for (let index = 0; index < currentValue.length; index += 1) {
          const elementKey = String(index);
          const normalizedElement = normalizeValue(currentValue, elementKey, currentValue[index]);
          if (normalizedElement === undefined) {
            throw new TypeError("TOML arrays cannot contain undefined, function, or symbol values");
          }
          normalizedArray.push(normalizedElement);
        }
        return normalizedArray;
      }

      const normalizedRecord: TomlRecord = {};
      for (const propertyKey of Object.keys(currentValue)) {
        if (allowedKeys !== undefined && !allowedKeys.has(propertyKey)) {
          continue;
        }
        const normalizedProperty = normalizeValue(
          currentValue,
          propertyKey,
          Reflect.get(currentValue, propertyKey),
        );
        if (normalizedProperty !== undefined) {
          defineOwnProperty(normalizedRecord, propertyKey, normalizedProperty);
        }
      }
      return normalizedRecord;
    } finally {
      ancestors.delete(currentValue);
    }
  }

  const rootHolder: TomlRecord = {};
  defineOwnProperty(rootHolder, "", value);
  const normalizedRoot = normalizeValue(rootHolder, "", value);
  if (!isPlainRecord(normalizedRoot)) {
    throw new TypeError("TOML root value must be a plain object");
  }

  const indentUnit = resolveIndentUnit(space);
  const lines: string[] = [];

  function emitTableBody(tablePath: readonly string[], table: Readonly<TomlRecord>): void {
    const { directKeys, childTableKeys, arrayTableKeys } = collectTableKeyGroups(table);

    for (const key of directKeys) {
      lines.push(`${formatKey(key)} = ${formatInlineValue(table[key], indentUnit, 0)}`);
    }

    for (const key of childTableKeys) {
      const childTable = table[key];
      if (!isPlainRecord(childTable)) {
        continue;
      }
      const childPath = [...tablePath, key];
      if (lines.length > 0) {
        lines.push("");
      }
      lines.push(`[${childPath.map((segment) => formatKey(segment)).join(".")}]`);
      emitTableBody(childPath, childTable);
    }

    for (const key of arrayTableKeys) {
      const rawEntries = table[key];
      if (!isArrayOfTables(rawEntries)) {
        continue;
      }
      const childPath = [...tablePath, key];
      const header = `[[${childPath.map((segment) => formatKey(segment)).join(".")}]]`;
      for (const entry of rawEntries) {
        if (lines.length > 0) {
          lines.push("");
        }
        lines.push(header);
        emitTableBody(childPath, entry);
      }
    }
  }

  emitTableBody([], normalizedRoot);
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

function resolveIndentUnit(space: string | number | undefined): string {
  if (typeof space === "number" && space > 0) {
    return " ".repeat(Math.min(MAXIMUM_INDENT_LENGTH, Math.floor(space)));
  }
  if (typeof space === "string" && space.length > 0) {
    return space.slice(0, MAXIMUM_INDENT_LENGTH);
  }
  return "";
}

function isArrayOfTables(value: unknown): value is readonly Readonly<TomlRecord>[] {
  if (!Array.isArray(value) || value.length === 0) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    if (!isPlainRecord(value[index])) {
      return false;
    }
  }
  return true;
}

function formatKey(key: string): string {
  return BARE_KEY_PATTERN.test(key) ? key : formatBasicString(key);
}

function formatInlineValue(value: unknown, indentUnit: string, depth: number): string {
  if (typeof value === "string") {
    return formatBasicString(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    if (Number.isNaN(value)) {
      return "nan";
    }
    if (value === Number.POSITIVE_INFINITY) {
      return "inf";
    }
    if (value === Number.NEGATIVE_INFINITY) {
      return "-inf";
    }
    if (Object.is(value, -0)) {
      return "-0";
    }
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }
    if (indentUnit.length > 0) {
      const innerIndent = indentUnit.repeat(depth + 1);
      const outerIndent = indentUnit.repeat(depth);
      const formattedElements = value.map(
        (element: unknown): string =>
          `${innerIndent}${formatInlineValue(element, indentUnit, depth + 1)},`,
      );
      return `[\n${formattedElements.join("\n")}\n${outerIndent}]`;
    }
    const formattedElements = value.map((element: unknown): string =>
      formatInlineValue(element, "", depth + 1),
    );
    return `[${formattedElements.join(", ")}]`;
  }
  if (isPlainRecord(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      return "{}";
    }
    const pairs = keys.map(
      (key: string): string =>
        `${formatKey(key)} = ${formatInlineValue(value[key], "", depth + 1)}`,
    );
    return `{ ${pairs.join(", ")} }`;
  }
  throw new TypeError(`Unsupported TOML value of type ${typeof value}`);
}

function formatBasicString(value: string): string {
  return formatDoubleQuotedString(value, false);
}
