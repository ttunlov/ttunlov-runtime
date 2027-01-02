/**
 * Pure value-tree reviver and non-finite float
 * restoration utilities shared across `ttunlov:serialize/*` formats.
 *
 * @module ttunlov:serialize/values
 */
import type { Reviver } from "ttunlov:serialize/types";
import { defineOwnProperty } from "ttunlov:shared/values";

function walkReviverEntry(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates revived holder properties in place to avoid cloning the parsed value tree
  holder: object,
  key: string,
  reviver: Reviver,
  shouldSkip?: (value: object) => boolean,
): unknown {
  const currentValue: unknown = Reflect.get(holder, key);
  if (
    typeof currentValue === "object" &&
    currentValue !== null &&
    (shouldSkip === undefined || !shouldSkip(currentValue))
  ) {
    if (Array.isArray(currentValue)) {
      for (let index = 0; index < currentValue.length; index += 1) {
        const keyName = String(index);
        const transformed = walkReviverEntry(currentValue, keyName, reviver, shouldSkip);
        if (transformed === undefined) {
          Reflect.deleteProperty(currentValue, keyName);
        } else {
          Object.defineProperty(currentValue, keyName, {
            value: transformed,
            writable: true,
            enumerable: true,
            configurable: true,
          });
        }
      }
    } else {
      const keys = Object.keys(currentValue);
      for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
        const propertyKey = keys[keyIndex];
        if (propertyKey === undefined) {
          continue;
        }
        const transformed = walkReviverEntry(currentValue, propertyKey, reviver, shouldSkip);
        if (transformed === undefined) {
          Reflect.deleteProperty(currentValue, propertyKey);
        } else {
          Object.defineProperty(currentValue, propertyKey, {
            value: transformed,
            writable: true,
            enumerable: true,
            configurable: true,
          });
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

function decodeNonFiniteMarker(record: object, markerKey: string): number | undefined {
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== markerKey) {
    return undefined;
  }
  const markerText: unknown = Reflect.get(record, markerKey);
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
  const markerNumber = decodeNonFiniteMarker(inputValue, markerKey);
  if (markerNumber !== undefined) {
    return markerNumber;
  }
  const revivedObject: Record<string, unknown> = {};
  const keys = Object.keys(inputValue);
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
    const propertyKey = keys[keyIndex];
    if (propertyKey === undefined) {
      continue;
    }
    defineOwnProperty(
      revivedObject,
      propertyKey,
      reviveNonFiniteFloats(Reflect.get(inputValue, propertyKey), markerKey),
    );
  }
  return revivedObject;
}
