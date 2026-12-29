/**
 * YAML serialization and value formatting helpers.
 *
 * @module
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { StringifyContext } from "ttunlov:serialize/_yaml/types";
import type { Replacer } from "ttunlov:serialize/types";
import { buildAllowedKeySet, formatDoubleQuotedString } from "ttunlov:serialize/_internal";
import { resolvePlainScalar } from "ttunlov:serialize/_yaml/resolver";
import { INDENT_WIDTH, UNSAFE_START_CHARS } from "ttunlov:serialize/_yaml/types";
import { defineOwnProperty } from "ttunlov:shared/values";

/**
 * Serializes a JavaScript value into a YAML string.
 *
 * Objects implementing `toJSON()` are converted via that method first.
 *
 * @param value Value to serialize.
 * @param replacer Optional filter function `(key, value) => unknown`, property allowlist array, or `null`.
 * @returns Serialized YAML string.
 * @throws `TypeError` When `value` is `undefined`, contains circular references, or contains unsupported values such as `BigInt` without `toJSON()`.
 *
 * @example
 * ```ts
 * import * as YAML from "ttunlov:serialize/yaml";
 *
 * const record = {
 *   host: "127.0.0.1",
 *   port: 8080,
 *   secretToken: "omit-me",
 * };
 *
 * const serialized = YAML.stringify(record, ["host", "port"]);
 * console.log(serialized);
 * ```
 */
export function stringify(value: unknown, replacer?: Replacer): string {
  return stringifyYaml(value, replacer);
}

export function stringifyYaml(value: unknown, replacer: Replacer | undefined): string {
  const context = createStringifyContext(replacer);
  const rootHolder: Record<string, unknown> = {};
  defineOwnProperty(rootHolder, "", value);

  const normalizedRoot = normalizeValueForStringify(rootHolder, "", value, context);
  if (normalizedRoot === undefined) {
    throw new TypeError("Cannot serialize undefined value as YAML");
  }

  return `${renderYamlValue(normalizedRoot, 0, context)}\n`;
}

function createStringifyContext(replacer: Replacer | undefined): StringifyContext {
  return {
    activeAncestors: new Set<object>(),
    propertyAllowlist: buildAllowedKeySet(replacer),
    replacerFunction: typeof replacer === "function" ? replacer : undefined,
  };
}

function normalizeValueForStringify(
  holder: unknown,
  key: string,
  rawValue: unknown,
  context: StringifyContext,
): unknown {
  let currentValue = rawValue;

  if (currentValue !== null && typeof currentValue === "object") {
    const toJsonMethod = (currentValue as { readonly toJSON?: unknown }).toJSON;
    if (typeof toJsonMethod === "function") {
      currentValue = toJsonMethod.call(currentValue, key);
    }
  } else if (typeof currentValue === "bigint") {
    const bigintToJson = (currentValue as unknown as { readonly toJSON?: unknown }).toJSON;
    if (typeof bigintToJson === "function") {
      currentValue = bigintToJson.call(currentValue, key);
    }
  }

  if (context.replacerFunction !== undefined) {
    currentValue = context.replacerFunction.call(holder, key, currentValue);
  }

  if (typeof currentValue === "bigint") {
    throw new TypeError("Do not know how to serialize a BigInt");
  }

  if (
    currentValue === undefined ||
    typeof currentValue === "function" ||
    typeof currentValue === "symbol"
  ) {
    return undefined;
  }

  return currentValue;
}

function renderYamlValue(currentValue: unknown, depth: number, context: StringifyContext): string {
  if (currentValue === null) {
    return "null";
  }
  if (typeof currentValue === "boolean") {
    return currentValue ? "true" : "false";
  }
  if (typeof currentValue === "number") {
    return formatYamlNumber(currentValue);
  }
  if (typeof currentValue === "string") {
    return formatYamlString(currentValue);
  }

  const targetObject = currentValue as object;
  if (context.activeAncestors.has(targetObject)) {
    throw new TypeError("Converting circular structure to YAML");
  }

  context.activeAncestors.add(targetObject);
  try {
    return Array.isArray(targetObject)
      ? renderYamlSequence(targetObject, depth, context)
      : renderYamlMapping(targetObject as Readonly<Record<string, unknown>>, depth, context);
  } finally {
    context.activeAncestors.delete(targetObject);
  }
}

function renderYamlSequence(
  items: readonly unknown[],
  depth: number,
  context: StringifyContext,
): string {
  if (items.length === 0) {
    return "[]";
  }
  const indentation = " ".repeat(depth * INDENT_WIDTH);
  const lines: string[] = [];

  for (let index = 0; index < items.length; index += 1) {
    const normalizedItem = normalizeValueForStringify(items, String(index), items[index], context);
    const effectiveItem = normalizedItem === undefined ? null : normalizedItem;

    if (isNonEmptyCollection(effectiveItem, context)) {
      const renderedNested = renderYamlValue(effectiveItem, depth + 1, context);
      if (Array.isArray(effectiveItem)) {
        lines.push(`${indentation}-`, renderedNested);
      } else {
        const nestedLines = renderedNested.split("\n");
        const firstLine = nestedLines[0] ?? "";
        const innerPrefix = " ".repeat((depth + 1) * INDENT_WIDTH);
        lines.push(`${indentation}- ${firstLine.slice(innerPrefix.length)}`);
        for (let lineIndex = 1; lineIndex < nestedLines.length; lineIndex += 1) {
          lines.push(nestedLines[lineIndex] ?? "");
        }
      }
    } else {
      lines.push(`${indentation}- ${renderYamlValue(effectiveItem, depth + 1, context)}`);
    }
  }

  return lines.join("\n");
}

function renderYamlMapping(
  record: Readonly<Record<string, unknown>>,
  depth: number,
  context: StringifyContext,
): string {
  const candidateKeys = context.propertyAllowlist ?? Object.keys(record);
  const indentation = " ".repeat(depth * INDENT_WIDTH);
  const lines: string[] = [];

  for (const propertyKey of candidateKeys) {
    if (context.propertyAllowlist !== undefined && !Object.hasOwn(record, propertyKey)) {
      continue;
    }
    const normalizedProperty = normalizeValueForStringify(
      record,
      propertyKey,
      record[propertyKey],
      context,
    );
    if (normalizedProperty === undefined) {
      continue;
    }

    const formattedKey = formatYamlString(propertyKey);
    if (isNonEmptyCollection(normalizedProperty, context)) {
      lines.push(
        `${indentation}${formattedKey}:`,
        renderYamlValue(normalizedProperty, depth + 1, context),
      );
    } else {
      lines.push(
        `${indentation}${formattedKey}: ${renderYamlValue(normalizedProperty, depth + 1, context)}`,
      );
    }
  }

  if (lines.length === 0) {
    return "{}";
  }

  return lines.join("\n");
}

function isNonEmptyCollection(candidate: unknown, context: StringifyContext): boolean {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  if (Array.isArray(candidate)) {
    return candidate.length > 0;
  }
  const record = candidate as Readonly<Record<string, unknown>>;
  if (context.propertyAllowlist === undefined) {
    for (const key in record) {
      if (Object.hasOwn(record, key)) {
        return true;
      }
    }
    return false;
  }
  for (const allowedKey of context.propertyAllowlist) {
    if (Object.hasOwn(record, allowedKey)) {
      return true;
    }
  }
  return false;
}

function formatYamlNumber(numericValue: number): string {
  if (Number.isNaN(numericValue)) {
    return ".nan";
  }
  if (numericValue === Number.POSITIVE_INFINITY) {
    return ".inf";
  }
  if (numericValue === Number.NEGATIVE_INFINITY) {
    return "-.inf";
  }
  if (Object.is(numericValue, -0)) {
    return "-0";
  }
  return String(numericValue);
}

function formatYamlString(text: string): string {
  if (canEmitPlainYamlString(text)) {
    return text;
  }
  return formatDoubleQuotedYamlString(text);
}

function canEmitPlainYamlString(text: string): boolean {
  const textLength = text.length;
  if (textLength === 0) {
    return false;
  }
  const firstCodeUnit = text.charCodeAt(0);
  const lastCodeUnit = text.charCodeAt(textLength - 1);
  if (
    firstCodeUnit <= 0x20 ||
    lastCodeUnit <= 0x20 ||
    lastCodeUnit === 0x3a /* : */ ||
    UNSAFE_START_CHARS.has(text.charAt(0))
  ) {
    return false;
  }
  for (let index = 0; index < textLength; index += 1) {
    const codeUnit = text.charCodeAt(index);
    if (
      codeUnit < 0x20 ||
      codeUnit === 0x7f ||
      codeUnit === 0x5b /* [ */ ||
      codeUnit === 0x5d /* ] */ ||
      codeUnit === 0x7b /* { */ ||
      codeUnit === 0x7d /* } */ ||
      codeUnit === 0x2c /* , */
    ) {
      return false;
    }
    if (codeUnit === 0x3a /* : */ && text.charCodeAt(index + 1) === 0x20) {
      return false;
    }
    if (codeUnit === 0x23 /* # */ && index > 0 && text.charCodeAt(index - 1) === 0x20) {
      return false;
    }
  }
  if (text.trim() !== text) {
    return false;
  }
  return typeof resolvePlainScalar(text) === "string";
}

function formatDoubleQuotedYamlString(text: string): string {
  return formatDoubleQuotedString(text, true);
}
