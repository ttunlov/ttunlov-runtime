/**
 * `ttunlov:text/_jinja2/tests`: Built-in Jinja2 `is` test predicates and
 * dispatcher. Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { BuiltinTestHandler } from "ttunlov:text/_jinja2/types";
import {
  compareValues,
  isPlainRecord,
  isSafeString,
  isTruthy,
  isValueIn,
  unwrapSafe,
  valuesEqual,
} from "ttunlov:text/_jinja2/types";

/** Registry of built-in Jinja2 test predicates keyed by test name. */
export const BUILTIN_TESTS: ReadonlyMap<string, BuiltinTestHandler> = new Map<
  string,
  BuiltinTestHandler
>([
  ["defined", (value) => value !== undefined],
  ["undefined", (value) => value === undefined],
  ["none", (value) => value === null],
  ["boolean", (value) => typeof value === "boolean"],
  ["number", (value) => typeof value === "number" && !Number.isNaN(value)],
  ["integer", (value) => typeof value === "number" && Number.isInteger(value)],
  [
    "float",
    (value) => typeof value === "number" && !Number.isNaN(value) && !Number.isInteger(value),
  ],
  ["string", (value) => typeof value === "string" || isSafeString(value)],
  ["sequence", (value) => Array.isArray(value) || typeof value === "string" || isSafeString(value)],
  ["mapping", (value) => isPlainRecord(value)],
  [
    "iterable",
    (value) =>
      Array.isArray(value) ||
      typeof value === "string" ||
      isSafeString(value) ||
      isPlainRecord(value) ||
      value instanceof Set ||
      value instanceof Map,
  ],
  ["even", (value) => typeof value === "number" && Number.isInteger(value) && value % 2 === 0],
  [
    "odd",
    (value) => typeof value === "number" && Number.isInteger(value) && Math.abs(value % 2) === 1,
  ],
  [
    "divisibleby",
    (value, positional) => {
      const divisor = Number(unwrapSafe(positional[0]));
      return typeof value === "number" && divisor !== 0 && value % divisor === 0;
    },
  ],
  ["in", (value, positional) => isValueIn(value, positional[0])],
  ["eq", (value, positional) => valuesEqual(value, positional[0])],
  ["equalto", (value, positional) => valuesEqual(value, positional[0])],
  ["==", (value, positional) => valuesEqual(value, positional[0])],
  ["ne", (value, positional) => !valuesEqual(value, positional[0])],
  ["!=", (value, positional) => !valuesEqual(value, positional[0])],
  ["lt", (value, positional) => compareValues(value, positional[0]) < 0],
  ["lessthan", (value, positional) => compareValues(value, positional[0]) < 0],
  ["<", (value, positional) => compareValues(value, positional[0]) < 0],
  ["le", (value, positional) => compareValues(value, positional[0]) <= 0],
  ["<=", (value, positional) => compareValues(value, positional[0]) <= 0],
  ["gt", (value, positional) => compareValues(value, positional[0]) > 0],
  ["greaterthan", (value, positional) => compareValues(value, positional[0]) > 0],
  [">", (value, positional) => compareValues(value, positional[0]) > 0],
  ["ge", (value, positional) => compareValues(value, positional[0]) >= 0],
  [">=", (value, positional) => compareValues(value, positional[0]) >= 0],
  ["truthy", (value) => isTruthy(value)],
  ["falsy", (value) => !isTruthy(value)],
  ["true", (value) => value === true],
  ["false", (value) => value === false],
  [
    "startingwith",
    (value, positional) => {
      const unwrapped = unwrapSafe(value);
      return (
        typeof unwrapped === "string" &&
        unwrapped.startsWith(String(unwrapSafe(positional[0] ?? "")))
      );
    },
  ],
  [
    "endingwith",
    (value, positional) => {
      const unwrapped = unwrapSafe(value);
      return (
        typeof unwrapped === "string" && unwrapped.endsWith(String(unwrapSafe(positional[0] ?? "")))
      );
    },
  ],
  [
    "lower",
    (value) => {
      const unwrapped = unwrapSafe(value);
      return (
        typeof unwrapped === "string" &&
        unwrapped.length > 0 &&
        unwrapped === unwrapped.toLowerCase() &&
        unwrapped !== unwrapped.toUpperCase()
      );
    },
  ],
  [
    "upper",
    (value) => {
      const unwrapped = unwrapSafe(value);
      return (
        typeof unwrapped === "string" &&
        unwrapped.length > 0 &&
        unwrapped === unwrapped.toUpperCase() &&
        unwrapped !== unwrapped.toLowerCase()
      );
    },
  ],
]);

/** Evaluates a built-in Jinja2 test predicate by name. */
export function runBuiltinTest(
  testName: string,
  value: unknown,
  positional: readonly unknown[],
  keywords: Readonly<Record<string, unknown>> | undefined,
): boolean {
  const testHandler = BUILTIN_TESTS.get(testName);
  if (testHandler === undefined) {
    throw new Error(`Unknown Jinja2 test '${testName}'`);
  }
  return testHandler(value, positional, keywords);
}
