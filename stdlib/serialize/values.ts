/**
 * `ttunlov:serialize/values`: Pure value-tree reviver and non-finite float
 * restoration utilities shared across `ttunlov:serialize/*` formats.
 */
import type { Reviver } from "ttunlov:serialize/types";
import { defineOwnProperty } from "ttunlov:shared/values";

function walkReviverEntry(
  holder: Record<string, unknown>,
  key: string,
  reviver: Reviver,
  shouldSkip?: (value: object) => boolean,
): unknown {
  const currentValue = holder[key];
  if (
    typeof currentValue === "object" &&
    currentValue !== null &&
    (shouldSkip === undefined || !shouldSkip(currentValue))
  ) {
    if (Array.isArray(currentValue)) {
      for (let index = 0; index < currentValue.length; index += 1) {
        const keyName = String(index);
        const transformed = walkReviverEntry(
          currentValue as unknown as Record<string, unknown>,
          keyName,
          reviver,
          shouldSkip,
        );
        if (transformed === undefined) {
          delete currentValue[index];
        } else {
          defineOwnProperty(
            currentValue as unknown as Record<string, unknown>,
            keyName,
            transformed,
          );
        }
      }
    } else {
      const record = currentValue as Record<string, unknown>;
      const keys = Object.keys(record);
      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        const propertyKey = keys[keyIndex];
        if (propertyKey === undefined) {
          continue;
        }
        const transformed = walkReviverEntry(record, propertyKey, reviver, shouldSkip);
        if (transformed === undefined) {
          delete record[propertyKey];
        } else {
          defineOwnProperty(record, propertyKey, transformed);
        }
      }
    }
  }
  return reviver.call(holder, key, currentValue);
}

/**
 * Walks a parsed value tree bottom-up and applies a `JSON.parse`-style reviver
 * callback, safely handling own `"__proto__"` keys via `defineOwnProperty()`.
 * When `shouldSkip` returns `true` for an object value, its children are not
 * traversed.
 *
 * @param rootValue Root value to walk.
 * @param reviver Transformation callback invoked for each entry from leaves to root `""`.
 * @param shouldSkip Optional predicate to treat matching objects as opaque leaves.
 * @returns The revived root value.
 *
 * @example
 * ```ts
 * import { walkReviver } from "ttunlov:serialize/values";
 *
 * const doubled = walkReviver({ count: 2 }, (_key, currentValue) =>
 *   typeof currentValue === "number" ? currentValue * 2 : currentValue,
 * );
 * console.log(doubled); // { count: 4 }
 * ```
 */
export function walkReviver(
  rootValue: unknown,
  reviver: Reviver,
  shouldSkip?: (value: object) => boolean,
): unknown {
  const holder: Record<string, unknown> = {};
  defineOwnProperty(holder, "", rootValue);
  return walkReviverEntry(holder, "", reviver, shouldSkip);
}

function decodeNonFiniteMarker(
  record: Readonly<Record<string, unknown>>,
  markerKey: string,
): number | undefined {
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== markerKey) {
    return undefined;
  }
  const markerText = record[markerKey];
  if (markerText === "NaN") {
    return Number.NaN;
  }
  if (markerText === "Infinity") {
    return Number.POSITIVE_INFINITY;
  }
  if (markerText === "-Infinity") {
    return Number.NEGATIVE_INFINITY;
  }
  return undefined;
}

/**
 * Recursively replaces single-key sentinel objects (`{ [markerKey]: "NaN" | "Infinity" | "-Infinity" }`)
 * with non-finite floating-point numbers while preserving own `"__proto__"` properties safely.
 *
 * @param inputValue Parsed value tree potentially containing non-finite float sentinels.
 * @param markerKey Object key used to identify sentinel objects.
 * @returns A value tree with sentinel objects replaced by `NaN`, `Infinity`, or `-Infinity`.
 *
 * @example
 * ```ts
 * import { reviveNonFiniteFloats } from "ttunlov:serialize/values";
 *
 * const restored = reviveNonFiniteFloats({ limit: { $float: "Infinity" } }, "$float");
 * console.log(restored); // { limit: Infinity }
 * ```
 */
export function reviveNonFiniteFloats(inputValue: unknown, markerKey: string): unknown {
  if (typeof inputValue !== "object" || inputValue === null) {
    return inputValue;
  }
  if (Array.isArray(inputValue)) {
    const revivedArray: unknown[] = [];
    for (let index = 0; index < inputValue.length; index += 1) {
      revivedArray.push(reviveNonFiniteFloats(inputValue[index], markerKey));
    }
    return revivedArray;
  }
  const record = inputValue as Record<string, unknown>;
  const markerNumber = decodeNonFiniteMarker(record, markerKey);
  if (markerNumber !== undefined) {
    return markerNumber;
  }
  const revivedObject: Record<string, unknown> = {};
  const keys = Object.keys(record);
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
    const propertyKey = keys[keyIndex];
    if (propertyKey === undefined) {
      continue;
    }
    defineOwnProperty(
      revivedObject,
      propertyKey,
      reviveNonFiniteFloats(record[propertyKey], markerKey),
    );
  }
  return revivedObject;
}
