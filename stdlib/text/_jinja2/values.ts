/**
 * `ttunlov:text/_jinja2/values`: Runtime value guards, coercion, comparison,
 * member/index resolution, and string helpers for `stdlib/text/_jinja2/*`.
 * Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { InternalCallable, SafeString, TaggedCallable } from "ttunlov:text/_jinja2/types";
import { coerceToString } from "ttunlov:shared/_values/guards";
import { isPlainRecord as isSharedPlainRecord } from "ttunlov:shared/values";
import { toCapitalized, toTitleCase } from "ttunlov:text/case";
import { trimCharacters, trimEndCharacters, trimStartCharacters } from "ttunlov:text/strings";
import { BLOCKED_PROPERTY_NAMES, CALLABLE_TAG, SAFE_STRING_TAG } from "ttunlov:text/_jinja2/types";

/** Wraps `text` as an HTML-safe string that bypasses auto-escaping. */
export function markSafe(text: string): SafeString {
  return { [SAFE_STRING_TAG]: true, value: text };
}

/** Returns `true` when `candidate` is a {@link SafeString} wrapper. */
export function isSafeString(candidate: unknown): candidate is SafeString {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    (candidate as Partial<SafeString>)[SAFE_STRING_TAG] === true
  );
}

/** Unwraps a {@link SafeString} to its underlying string, returning other values unchanged. */
export function unwrapSafe(candidate: unknown): unknown {
  return isSafeString(candidate) ? candidate.value : candidate;
}

/** Returns `true` when `candidate` is an internal {@link TaggedCallable}. */
export function isTaggedCallable(candidate: unknown): candidate is TaggedCallable {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof (candidate as Partial<TaggedCallable>)[CALLABLE_TAG] === "function"
  );
}

/** Wraps an {@link InternalCallable} in a tagged callable object. */
export function createTaggedCallable(handler: InternalCallable): TaggedCallable {
  return { [CALLABLE_TAG]: handler };
}

/** Returns `true` for plain objects (`Object.prototype` or `null` prototype), excluding internal wrappers. */
export function isPlainRecord(candidate: unknown): candidate is Record<string, unknown> {
  return isSharedPlainRecord(candidate) && !isSafeString(candidate) && !isTaggedCallable(candidate);
}

/** Converts a template runtime value to its display string representation. */
export function stringifyValue(value: unknown): string {
  if (value === undefined) {
    return "";
  }
  if (value === null) {
    return "none";
  }
  if (isSafeString(value)) {
    return value.value;
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return Object.is(value, -0) ? "0" : String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => formatRepr(entry)).join(", ")}]`;
  }
  if (isPlainRecord(value)) {
    const entries = Object.keys(value).map(
      (key) => `${JSON.stringify(key)}: ${formatRepr(value[key])}`,
    );
    return `{${entries.join(", ")}}`;
  }
  return coerceToString(value);
}

/** Formats a nested value for list and dict string representations. */
export function formatRepr(value: unknown): string {
  const unwrapped = unwrapSafe(value);
  if (typeof unwrapped === "string") {
    return JSON.stringify(unwrapped);
  }
  return stringifyValue(unwrapped);
}

/** Evaluates Jinja2 truthiness for a runtime value. */
export function isTruthy(value: unknown): boolean {
  const unwrapped = unwrapSafe(value);
  if (unwrapped === undefined || unwrapped === null || unwrapped === false) {
    return false;
  }
  if (unwrapped === true) {
    return true;
  }
  if (typeof unwrapped === "number") {
    return unwrapped !== 0 && !Number.isNaN(unwrapped);
  }
  if (typeof unwrapped === "string") {
    return unwrapped.length > 0;
  }
  if (Array.isArray(unwrapped)) {
    return unwrapped.length > 0;
  }
  if (unwrapped instanceof Map || unwrapped instanceof Set) {
    return unwrapped.size > 0;
  }
  if (isPlainRecord(unwrapped)) {
    return Object.keys(unwrapped).length > 0;
  }
  return true;
}

/** Compares two runtime values for deep structural equality. */
export function valuesEqual(leftRaw: unknown, rightRaw: unknown): boolean {
  const left = unwrapSafe(leftRaw);
  const right = unwrapSafe(rightRaw);
  if (left === right) {
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!valuesEqual(left[index], right[index])) {
        return false;
      }
    }
    return true;
  }
  if (isPlainRecord(left) && isPlainRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) {
      return false;
    }
    for (const key of leftKeys) {
      if (!Object.hasOwn(right, key) || !valuesEqual(left[key], right[key])) {
        return false;
      }
    }
    return true;
  }
  return false;
}

/** Compares two runtime values and returns `-1`, `0`, or `1` ordering. */
export function compareValues(leftRaw: unknown, rightRaw: unknown): number {
  const left = unwrapSafe(leftRaw);
  const right = unwrapSafe(rightRaw);
  if (typeof left === "number" && typeof right === "number") {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (typeof left === "string" && typeof right === "string") {
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    const limit = Math.min(left.length, right.length);
    for (let index = 0; index < limit; index += 1) {
      const diff = compareValues(left[index], right[index]);
      if (diff !== 0) {
        return diff;
      }
    }
    return left.length - right.length;
  }
  if (typeof left === "boolean" && typeof right === "boolean") {
    return Number(left) - Number(right);
  }
  const leftString = stringifyValue(left);
  const rightString = stringifyValue(right);
  return leftString < rightString ? -1 : leftString > rightString ? 1 : 0;
}

/** Returns `true` when `needleRaw` is contained inside `containerRaw`. */
export function isValueIn(needleRaw: unknown, containerRaw: unknown): boolean {
  const needle = unwrapSafe(needleRaw);
  const container = unwrapSafe(containerRaw);
  if (typeof container === "string") {
    return container.includes(String(needle));
  }
  if (Array.isArray(container)) {
    for (const element of container) {
      if (valuesEqual(needle, element)) {
        return true;
      }
    }
    return false;
  }
  if (container instanceof Set) {
    return container.has(needle);
  }
  if (container instanceof Map) {
    return container.has(needle);
  }
  if (isPlainRecord(container)) {
    const key = String(needle);
    return !BLOCKED_PROPERTY_NAMES.has(key) && Object.hasOwn(container, key);
  }
  return false;
}

/** Materializes a Jinja2 iterable value into a flat array. */
export function toIterableArray(valueRaw: unknown): unknown[] {
  const value = unwrapSafe(valueRaw);
  if (value === undefined || value === null) {
    return [];
  }
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === "string") {
    return Array.from(value);
  }
  if (value instanceof Set) {
    return Array.from(value);
  }
  if (value instanceof Map) {
    return Array.from(value.keys());
  }
  if (isPlainRecord(value)) {
    return Object.keys(value);
  }
  throw new Error(`Value of type '${typeof value}' is not iterable`);
}

/** Resolves a prototype-safe member access or built-in method on a runtime value. */
export function resolveMember(targetRaw: unknown, property: string): unknown {
  if (targetRaw === undefined || targetRaw === null) {
    return undefined;
  }
  if (BLOCKED_PROPERTY_NAMES.has(property)) {
    return undefined;
  }
  const target = unwrapSafe(targetRaw);

  if (Array.isArray(target)) {
    const numericIndex = Number(property);
    if (Number.isInteger(numericIndex)) {
      const normalized = numericIndex < 0 ? target.length + numericIndex : numericIndex;
      return normalized >= 0 && normalized < target.length ? target[normalized] : undefined;
    }
    return resolveArrayMethod(target, property);
  }

  if (typeof target === "string") {
    return resolveStringMethod(target, property);
  }

  if (typeof target === "object" && target !== null) {
    if (Object.hasOwn(target, property)) {
      return Reflect.get(target, property);
    }
    if (isPlainRecord(target)) {
      return resolveDictMethod(target, property);
    }
  }

  return undefined;
}

/** Resolves a prototype-safe bracket index lookup on a runtime value. */
export function resolveIndex(targetRaw: unknown, indexRaw: unknown): unknown {
  if (targetRaw === undefined || targetRaw === null) {
    return undefined;
  }
  const target = unwrapSafe(targetRaw);
  const index = unwrapSafe(indexRaw);

  if (Array.isArray(target)) {
    if (typeof index === "number" && Number.isInteger(index)) {
      const normalized = index < 0 ? target.length + index : index;
      return normalized >= 0 && normalized < target.length ? target[normalized] : undefined;
    }
    return undefined;
  }

  if (typeof target === "string") {
    if (typeof index === "number" && Number.isInteger(index)) {
      const normalized = index < 0 ? target.length + index : index;
      return normalized >= 0 && normalized < target.length ? target.charAt(normalized) : undefined;
    }
    return undefined;
  }

  if (target instanceof Map) {
    return target.get(index);
  }

  if (typeof target === "object" && target !== null) {
    const key = String(index);
    if (BLOCKED_PROPERTY_NAMES.has(key)) {
      return undefined;
    }
    return Object.hasOwn(target, key) ? Reflect.get(target, key) : undefined;
  }

  return undefined;
}

/** Resolves a dot-delimited attribute path against a runtime value. */
export function resolveAttributePath(item: unknown, attributePath: string): unknown {
  const parts = attributePath.split(".");
  let current = item;
  for (const part of parts) {
    current = resolveMember(current, part);
  }
  return current;
}

function resolveStringMethod(text: string, methodName: string): unknown {
  switch (methodName) {
    case "upper":
      return createTaggedCallable(() => text.toUpperCase());
    case "lower":
      return createTaggedCallable(() => text.toLowerCase());
    case "strip":
      return createTaggedCallable((args) => trimWithChars(text, args[0]));
    case "lstrip":
      return createTaggedCallable((args) => trimStartWithChars(text, args[0]));
    case "rstrip":
      return createTaggedCallable((args) => trimEndWithChars(text, args[0]));
    case "split":
      return createTaggedCallable((args) => {
        if (args[0] === undefined || args[0] === null) {
          const trimmed = text.trim();
          return trimmed.length === 0 ? [] : trimmed.split(/\s+/u);
        }
        return text.split(String(unwrapSafe(args[0])));
      });
    case "startswith":
      return createTaggedCallable((args) => text.startsWith(String(unwrapSafe(args[0] ?? ""))));
    case "endswith":
      return createTaggedCallable((args) => text.endsWith(String(unwrapSafe(args[0] ?? ""))));
    case "replace":
      return createTaggedCallable((args) =>
        replaceOccurrences(
          text,
          String(unwrapSafe(args[0] ?? "")),
          String(unwrapSafe(args[1] ?? "")),
          args[2],
        ),
      );
    case "join":
      return createTaggedCallable((args) =>
        toIterableArray(args[0])
          .map((item) => stringifyValue(item))
          .join(text),
      );
    case "title":
      return createTaggedCallable(() => toTitleCase(text));
    case "capitalize":
      return createTaggedCallable(() => toCapitalized(text));
    default:
      return undefined;
  }
}

function resolveDictMethod(record: Readonly<Record<string, unknown>>, methodName: string): unknown {
  switch (methodName) {
    case "keys":
      return createTaggedCallable(() => Object.keys(record));
    case "values":
      return createTaggedCallable(() => Object.values(record));
    case "items":
      return createTaggedCallable(() => Object.entries(record));
    case "get":
      return createTaggedCallable((args) => {
        const key = String(unwrapSafe(args[0] ?? ""));
        if (BLOCKED_PROPERTY_NAMES.has(key) || !Object.hasOwn(record, key)) {
          return args.length >= 2 ? args[1] : null;
        }
        return record[key];
      });
    default:
      return undefined;
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Jinja2 list.append() mutates target array in place
function resolveArrayMethod(items: unknown[], methodName: string): unknown {
  if (methodName === "append") {
    return createTaggedCallable((args) => {
      items.push(args[0]);
    });
  }
  return undefined;
}

function toOptionalChars(charsArg: unknown): string | undefined {
  const chars = unwrapSafe(charsArg);
  return chars === undefined || chars === null ? undefined : stringifyValue(chars);
}

/** Trims leading and trailing characters matching `charsArg`, or whitespace when omitted. */
export function trimWithChars(text: string, charsArg: unknown): string {
  return trimCharacters(text, toOptionalChars(charsArg));
}

function trimStartWithChars(text: string, charsArg: unknown): string {
  return trimStartCharacters(text, toOptionalChars(charsArg));
}

function trimEndWithChars(text: string, charsArg: unknown): string {
  return trimEndCharacters(text, toOptionalChars(charsArg));
}

/** Replaces up to `countRaw` occurrences of `search` with `replacement` in `text`. */
export function replaceOccurrences(
  text: string,
  search: string,
  replacement: string,
  countRaw: unknown,
): string {
  if (countRaw === undefined || countRaw === null) {
    return text.replaceAll(search, replacement);
  }
  const count = Math.trunc(Number(unwrapSafe(countRaw)));
  if (count <= 0) {
    return text;
  }
  if (search.length === 0) {
    return text;
  }
  const parts: string[] = [];
  let cursor = 0;
  let replaced = 0;
  while (replaced < count) {
    const foundIndex = text.indexOf(search, cursor);
    if (foundIndex === -1) {
      break;
    }
    parts.push(text.slice(cursor, foundIndex), replacement);
    cursor = foundIndex + search.length;
    replaced += 1;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}

/** Resolves an option from keyword arguments first, falling back to positional index. */
export function getOption(
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
  index: number,
  name: string,
): unknown {
  if (keywords !== undefined && Object.hasOwn(keywords, name)) {
    return keywords[name];
  }
  return positional[index];
}
