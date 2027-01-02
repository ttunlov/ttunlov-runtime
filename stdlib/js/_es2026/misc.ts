/** Installs miscellaneous global static built-in helpers for Object, Map, Promise, RegExp, Error, and Math.
 *
 * @module ttunlov:js/_es2026/misc
 * @internal
 */
import { installMissing } from "./shared.ts";

type SumState = "MINUS_ZERO" | "FINITE" | "PLUS_INF" | "MINUS_INF" | "NOT_A_NUMBER";

type PromiseExecutorConstructor = new (
  executor: (resolve: (value: unknown) => void, reject: (reason?: unknown) => void) => void,
) => Promise<unknown>;

function groupIterable<GroupContainer>(
  items: Readonly<Iterable<unknown>>,
  callbackfn: (item: unknown, index: number) => unknown,
  methodName: string,
  container: GroupContainer,
  append: (container: GroupContainer, key: unknown, element: unknown) => void,
): GroupContainer {
  if (typeof callbackfn !== "function") {
    throw new TypeError(`${methodName} callback must be a function`);
  }
  let elementIndex = 0;
  for (const element of items) {
    const key = callbackfn(element, elementIndex);
    elementIndex += 1;
    append(container, key, element);
  }
  return container;
}

function objectGroupBy(
  items: Readonly<Iterable<unknown>>,
  callbackfn: (item: unknown, index: number) => unknown,
): Record<PropertyKey, unknown[]> {
  return groupIterable(
    items,
    callbackfn,
    "Object.groupBy",
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.create(null) is typed as any in TypeScript lib.es5.d.ts
    Object.create(null) as Record<PropertyKey, unknown[]>,
    (grouped, key, element) => {
      const propertyKey: PropertyKey = typeof key === "symbol" ? key : String(key);
      const existingGroup = grouped[propertyKey];
      if (existingGroup === undefined) {
        grouped[propertyKey] = [element];
      } else {
        existingGroup.push(element);
      }
    },
  );
}

function mapGroupBy(
  items: Readonly<Iterable<unknown>>,
  callbackfn: (item: unknown, index: number) => unknown,
): Map<unknown, unknown[]> {
  return groupIterable(
    items,
    callbackfn,
    "Map.groupBy",
    new Map<unknown, unknown[]>(),
    (grouped, key, element) => {
      const normalizedKey = Object.is(key, -0) ? 0 : key;
      const existingGroup = grouped.get(normalizedKey);
      if (existingGroup === undefined) {
        grouped.set(normalizedKey, [element]);
      } else {
        existingGroup.push(element);
      }
    },
  );
}

function promiseWithResolvers(this: PromiseExecutorConstructor): {
  promise: Promise<unknown>;
  reject: (reason?: unknown) => void;
  resolve: (value: unknown) => void;
} {
  let resolve!: (value: unknown) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new this(function (
    resolvePromise: (value: unknown) => void,
    rejectPromise: (reason?: unknown) => void,
  ): void {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function promiseTry(
  this: PromiseExecutorConstructor,
  callback: (...callbackArguments: readonly unknown[]) => unknown,
  ...callbackArguments: readonly unknown[]
): Promise<unknown> {
  return new this(function (resolve: (value: unknown) => void): void {
    resolve(callback(...callbackArguments));
  });
}

const REGEXP_SYNTAX_CHARACTERS = "^$\\.*+?()[]{}|/";
const REGEXP_OTHER_PUNCTUATORS = ",-=<>#&!%:;@~'`\"";

function escapeRegExpCodePoint(
  codePoint: number,
  character: string,
  isFirstCharacter: boolean,
): string {
  if (
    isFirstCharacter &&
    ((codePoint >= 0x30 && codePoint <= 0x39) ||
      (codePoint >= 0x41 && codePoint <= 0x5a) ||
      (codePoint >= 0x61 && codePoint <= 0x7a))
  ) {
    return "\\x" + codePoint.toString(16).padStart(2, "0");
  }
  if (REGEXP_SYNTAX_CHARACTERS.includes(character)) {
    return "\\" + character;
  }
  if (codePoint === 0x09) return "\\t";
  if (codePoint === 0x0a) return "\\n";
  if (codePoint === 0x0b) return "\\v";
  if (codePoint === 0x0c) return "\\f";
  if (codePoint === 0x0d) return "\\r";
  if (
    REGEXP_OTHER_PUNCTUATORS.includes(character) ||
    codePoint === 0x20 ||
    codePoint === 0xa0 ||
    codePoint === 0x2028 ||
    codePoint === 0x2029 ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return codePoint <= 0xff
      ? "\\x" + codePoint.toString(16).padStart(2, "0")
      : "\\u" + codePoint.toString(16).padStart(4, "0");
  }
  return character;
}

function regExpEscape(input: unknown): string {
  if (typeof input !== "string") {
    throw new TypeError("RegExp.escape requires a string");
  }
  let escaped = "";
  let isFirstCharacter = true;
  for (let characterIndex = 0; characterIndex < input.length; characterIndex += 1) {
    const codePoint = input.codePointAt(characterIndex);
    if (codePoint === undefined) {
      continue;
    }
    const character = String.fromCodePoint(codePoint);
    if (codePoint > 0xffff) {
      characterIndex += 1;
    }
    escaped += escapeRegExpCodePoint(codePoint, character, isFirstCharacter);
    isFirstCharacter = false;
  }
  return escaped;
}

function errorIsError(candidate: unknown): boolean {
  if (candidate === null || typeof candidate !== "object") {
    return false;
  }
  if (candidate instanceof Error) {
    return (
      Object.prototype.toString.call(candidate) === "[object Error]" ||
      typeof candidate.stack === "string"
    );
  }
  return Object.prototype.toString.call(candidate) === "[object Error]";
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates Shewchuk floating-point expansion partials array in place without per-summand allocation
function addToShewchukPartials(partials: number[], summand: number): void {
  let x = summand;
  let writeIndex = 0;
  for (let partialIndex = 0; partialIndex < partials.length; partialIndex += 1) {
    let y = partials[partialIndex] ?? 0;
    if (Math.abs(x) < Math.abs(y)) {
      const swapped = x;
      x = y;
      y = swapped;
    }
    const highSum = x + y;
    const lowError = y - (highSum - x);
    if (lowError !== 0) {
      partials[writeIndex] = lowError;
      writeIndex += 1;
    }
    x = highSum;
  }
  partials.length = writeIndex;
  if (x !== 0) {
    partials.push(x);
  }
}

// Exact Shewchuk floating-point expansion summation (TwoSum).
function mathSumPrecise(items: Readonly<Iterable<unknown>>): number {
  const partials: number[] = [];
  let state: SumState = "MINUS_ZERO";
  for (const summand of items) {
    if (typeof summand !== "number") {
      throw new TypeError("Math.sumPrecise items must be numbers");
    }
    if (state === "NOT_A_NUMBER") continue;
    if (Number.isNaN(summand)) {
      state = "NOT_A_NUMBER";
      continue;
    }
    if (summand === Infinity) {
      state = state === "MINUS_INF" ? "NOT_A_NUMBER" : "PLUS_INF";
      continue;
    }
    if (summand === -Infinity) {
      state = state === "PLUS_INF" ? "NOT_A_NUMBER" : "MINUS_INF";
      continue;
    }
    if (state === "PLUS_INF" || state === "MINUS_INF" || Object.is(summand, -0)) continue;
    state = "FINITE";
    addToShewchukPartials(partials, summand);
  }
  if (state === "NOT_A_NUMBER") return NaN;
  if (state === "PLUS_INF") return Infinity;
  if (state === "MINUS_INF") return -Infinity;
  if (state === "MINUS_ZERO") return -0;

  let total = 0;
  for (let partialIndex = 0; partialIndex < partials.length; partialIndex += 1) {
    total += partials[partialIndex] ?? 0;
  }
  return total;
}

/**
 * Installs missing Object.groupBy, Map.groupBy, Promise, RegExp, Error, and Math helpers.
 */
export function installMiscES2026Builtins(): void {
  installMissing(Object, { groupBy: objectGroupBy });
  installMissing(Map, { groupBy: mapGroupBy });
  installMissing(Promise, {
    withResolvers: promiseWithResolvers,
    try: promiseTry,
  });
  installMissing(RegExp, { escape: regExpEscape });
  installMissing(Error, { isError: errorIsError });
  installMissing(Math, { sumPrecise: mathSumPrecise });
}
