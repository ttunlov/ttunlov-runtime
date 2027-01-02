/**
 * YAML serialization and value formatting helpers.
 *
 * @module ttunlov:serialize/_yaml/stringify
 * @internal
 */
/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
import type { JSONReplacerFunction, Replacer } from "ttunlov:serialize/types";
import { buildAllowedKeySet, formatDoubleQuotedString } from "ttunlov:serialize/_internal/text";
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

function normalizeValueForStringify(
  holder: unknown,
  key: string,
  rawValue: unknown,
  replacerFunction: JSONReplacerFunction | undefined,
): unknown {
  let currentValue = rawValue;

  if (currentValue !== null && typeof currentValue === "object") {
    const toJsonMethod = (currentValue as { readonly toJSON?: unknown }).toJSON;
    if (typeof toJsonMethod === "function") {
      currentValue = toJsonMethod.call(currentValue, key);
    }
  } else if (typeof currentValue === "bigint") {
    const bigintToJson: unknown = Reflect.get(BigInt.prototype, "toJSON");
    if (typeof bigintToJson === "function") {
      currentValue = Reflect.apply(bigintToJson, currentValue, [key]);
    }
  }

  if (replacerFunction !== undefined) {
    currentValue = replacerFunction.call(holder, key, currentValue);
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

function isNonEmptyCollection(
  candidate: unknown,
  propertyAllowlist: Readonly<ReadonlySet<string>> | undefined,
): boolean {
  if (typeof candidate !== "object" || candidate === null) {
    return false;
  }
  if (Array.isArray(candidate)) {
    return candidate.length > 0;
  }
  if (propertyAllowlist === undefined) {
    for (const key in candidate) {
      if (Object.hasOwn(candidate, key)) {
        return true;
      }
    }
    return false;
  }
  for (const allowedKey of propertyAllowlist) {
    if (Object.hasOwn(candidate, allowedKey)) {
      return true;
    }
  }
  return false;
}

function formatScalarYamlValue(currentValue: unknown): string | undefined {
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
  return undefined;
}

export function stringifyYaml(value: unknown, replacer: Replacer | undefined): string {
  const activeAncestors = new Set<object>();
  const propertyAllowlist = buildAllowedKeySet(replacer);
  const replacerFunction = typeof replacer === "function" ? replacer : undefined;

  function renderYamlSequence(items: readonly unknown[], depth: number): string {
    if (items.length === 0) {
      return "[]";
    }
    const indentation = " ".repeat(depth * INDENT_WIDTH);
    const lines: string[] = [];

    for (let index = 0; index < items.length; index += 1) {
      const normalizedItem = normalizeValueForStringify(
        items,
        String(index),
        items[index],
        replacerFunction,
      );
      const effectiveItem = normalizedItem === undefined ? null : normalizedItem;

      if (isNonEmptyCollection(effectiveItem, propertyAllowlist)) {
        const renderedNested = renderYamlValue(effectiveItem, depth + 1);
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
        lines.push(`${indentation}- ${renderYamlValue(effectiveItem, depth + 1)}`);
      }
    }

    return lines.join("\n");
  }

  function renderYamlMapping(record: object, depth: number): string {
    const candidateKeys = propertyAllowlist ?? Object.keys(record);
    const indentation = " ".repeat(depth * INDENT_WIDTH);
    const lines: string[] = [];

    for (const propertyKey of candidateKeys) {
      if (propertyAllowlist !== undefined && !Object.hasOwn(record, propertyKey)) {
        continue;
      }
      const normalizedProperty = normalizeValueForStringify(
        record,
        propertyKey,
        Reflect.get(record, propertyKey),
        replacerFunction,
      );
      if (normalizedProperty === undefined) {
        continue;
      }

      const formattedKey = formatYamlString(propertyKey);
      if (isNonEmptyCollection(normalizedProperty, propertyAllowlist)) {
        lines.push(
          `${indentation}${formattedKey}:`,
          renderYamlValue(normalizedProperty, depth + 1),
        );
      } else {
        lines.push(
          `${indentation}${formattedKey}: ${renderYamlValue(normalizedProperty, depth + 1)}`,
        );
      }
    }

    if (lines.length === 0) {
      return "{}";
    }

    return lines.join("\n");
  }

  function renderYamlValue(currentValue: unknown, depth: number): string {
    const scalarText = formatScalarYamlValue(currentValue);
    if (scalarText !== undefined) {
      return scalarText;
    }

    if (typeof currentValue !== "object" || currentValue === null) {
      return String(currentValue);
    }
    const targetObject = currentValue;
    if (activeAncestors.has(targetObject)) {
      throw new TypeError("Converting circular structure to YAML");
    }

    activeAncestors.add(targetObject);
    try {
      return Array.isArray(targetObject)
        ? renderYamlSequence(targetObject, depth)
        : renderYamlMapping(targetObject, depth);
    } finally {
      activeAncestors.delete(targetObject);
    }
  }

  const rootHolder: Record<string, unknown> = {};
  defineOwnProperty(rootHolder, "", value);

  const normalizedRoot = normalizeValueForStringify(rootHolder, "", value, replacerFunction);
  if (normalizedRoot === undefined) {
    throw new TypeError("Cannot serialize undefined value as YAML");
  }

  return `${renderYamlValue(normalizedRoot, 0)}\n`;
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
