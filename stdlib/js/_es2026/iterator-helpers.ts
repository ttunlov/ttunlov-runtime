/** Installs Iterator constructor, static factories, and iterator prototype helper methods.
 *
 * @module
 * @internal
 */
import type {
  AnyIterator,
  ES2026Global,
  IteratorConstructorLike,
  IteratorPrototypePatch,
} from "./shared.ts";
import { closeIterator, installMissing } from "./shared.ts";

interface ConcatIterableEntry {
  readonly iterable: unknown;
  readonly getIterator: (this: unknown) => AnyIterator;
}

const ITERATOR_PROTOTYPE = Object.getPrototypeOf(
  Object.getPrototypeOf([][Symbol.iterator]()),
) as IteratorPrototypePatch;

function doneResult(): IteratorResult<unknown, unknown> {
  return { value: undefined, done: true };
}

function createHelperIterator(
  nextCallback: () => IteratorResult<unknown, unknown>,
  returnCallback?: () => IteratorResult<unknown, unknown>,
): AnyIterator {
  const iterator = Object.create(ITERATOR_PROTOTYPE) as AnyIterator;
  iterator.next = nextCallback;
  iterator.return = returnCallback || doneResult;
  return iterator;
}

function wrapIterator(
  source: AnyIterator,
  nextCallback: () => IteratorResult<unknown, unknown>,
  onReturn?: () => void,
): AnyIterator {
  return createHelperIterator(nextCallback, function (): IteratorResult<unknown, unknown> {
    if (onReturn !== undefined) {
      onReturn();
    }
    closeIterator(source);
    return doneResult();
  });
}

function iteratorFrom(source: unknown): AnyIterator {
  if (source === null || (typeof source !== "object" && typeof source !== "string")) {
    throw new TypeError("Iterator.from requires an object or string");
  }
  const sourceRecord = source as Record<PropertyKey, unknown>;
  let rawIterator: AnyIterator;
  if (typeof sourceRecord[Symbol.iterator] === "function") {
    rawIterator = (sourceRecord[Symbol.iterator] as (this: unknown) => AnyIterator).call(source);
  } else if (typeof sourceRecord["next"] === "function") {
    rawIterator = source as AnyIterator;
  } else {
    throw new TypeError("Object is not iterable or an iterator");
  }
  if (Object.prototype.isPrototypeOf.call(ITERATOR_PROTOTYPE, rawIterator as object)) {
    return rawIterator;
  }
  return wrapIterator(rawIterator, function (): IteratorResult<unknown, unknown> {
    return rawIterator.next();
  });
}

function resolveConcatIterable(iterable: unknown): ConcatIterableEntry {
  if (iterable === null || (typeof iterable !== "object" && typeof iterable !== "string")) {
    throw new TypeError("Iterator.concat arguments must be iterable");
  }
  const getIterator = (iterable as Record<symbol, unknown>)[Symbol.iterator];
  if (typeof getIterator !== "function") {
    throw new TypeError("Iterator.concat argument is not iterable");
  }
  return {
    iterable,
    getIterator: getIterator as (this: unknown) => AnyIterator,
  };
}

function iteratorConcat(...items: unknown[]): AnyIterator {
  const iterables = items.map((iterable) => resolveConcatIterable(iterable));
  let iterableIndex = 0;
  let currentIterator: AnyIterator | null = null;
  return createHelperIterator(
    function next(): IteratorResult<unknown, unknown> {
      while (true) {
        if (currentIterator === null) {
          if (iterableIndex >= iterables.length) {
            return doneResult();
          }
          const entry = iterables[iterableIndex];
          iterableIndex += 1;
          if (entry === undefined) {
            continue;
          }
          currentIterator = entry.getIterator.call(entry.iterable);
        }
        const step = currentIterator.next();
        if (!step.done) {
          return { value: step.value, done: false };
        }
        currentIterator = null;
      }
    },
    function (): IteratorResult<unknown, unknown> {
      closeIterator(currentIterator);
      currentIterator = null;
      iterableIndex = iterables.length;
      return doneResult();
    },
  );
}

function requireIteratorCallback(callback: unknown, methodName: string): void {
  if (typeof callback !== "function") {
    throw new TypeError(`Iterator.prototype.${methodName} requires a function`);
  }
}

function parseNonNegativeLimit(limit: unknown, methodName: string): number {
  const numericLimit = Number(limit);
  if (Number.isNaN(numericLimit) || numericLimit < 0) {
    throw new RangeError(`Iterator.prototype.${methodName} limit must be non-negative`);
  }
  return Math.trunc(numericLimit);
}

function createMappedIterator(
  source: AnyIterator,
  mapper: (value: unknown, index: number) => unknown,
): AnyIterator {
  requireIteratorCallback(mapper, "map");
  let counter = 0;
  return wrapIterator(source, function next(): IteratorResult<unknown, unknown> {
    const step = source.next();
    if (step.done) return doneResult();
    const elementIndex = counter;
    counter += 1;
    return { value: mapper(step.value, elementIndex), done: false };
  });
}

function createFilteredIterator(
  source: AnyIterator,
  predicate: (value: unknown, index: number) => unknown,
): AnyIterator {
  requireIteratorCallback(predicate, "filter");
  let counter = 0;
  return wrapIterator(source, function next(): IteratorResult<unknown, unknown> {
    while (true) {
      const step = source.next();
      if (step.done) return doneResult();
      const elementIndex = counter;
      counter += 1;
      if (predicate(step.value, elementIndex)) {
        return { value: step.value, done: false };
      }
    }
  });
}

function createTakenIterator(source: AnyIterator, limit: unknown): AnyIterator {
  let remainingCount = parseNonNegativeLimit(limit, "take");
  return wrapIterator(
    source,
    function next(): IteratorResult<unknown, unknown> {
      if (remainingCount <= 0) {
        closeIterator(source);
        return doneResult();
      }
      remainingCount -= 1;
      const step = source.next();
      return step.done ? doneResult() : { value: step.value, done: false };
    },
    function (): void {
      remainingCount = 0;
    },
  );
}

function createDroppedIterator(source: AnyIterator, limit: unknown): AnyIterator {
  let remainingCount = parseNonNegativeLimit(limit, "drop");
  return wrapIterator(source, function next(): IteratorResult<unknown, unknown> {
    while (remainingCount > 0) {
      remainingCount -= 1;
      if (source.next().done) return doneResult();
    }
    const step = source.next();
    return step.done ? doneResult() : { value: step.value, done: false };
  });
}

function createFlatMappedIterator(
  source: AnyIterator,
  mapper: (value: unknown, index: number) => unknown,
): AnyIterator {
  requireIteratorCallback(mapper, "flatMap");
  let counter = 0;
  let innerIterator: AnyIterator | null = null;
  return wrapIterator(
    source,
    function next(): IteratorResult<unknown, unknown> {
      while (true) {
        if (innerIterator !== null) {
          const innerStep = innerIterator.next();
          if (!innerStep.done) {
            return { value: innerStep.value, done: false };
          }
          innerIterator = null;
        }
        const step = source.next();
        if (step.done) return doneResult();
        const elementIndex = counter;
        counter += 1;
        const mapped = mapper(step.value, elementIndex);
        if (mapped !== null && typeof mapped === "object") {
          const getIterator = (mapped as Record<symbol, unknown>)[Symbol.iterator];
          innerIterator =
            typeof getIterator === "function"
              ? (getIterator as (this: unknown) => AnyIterator).call(mapped)
              : (mapped as AnyIterator);
        } else {
          throw new TypeError("flatMap callback must return an iterable");
        }
      }
    },
    function (): void {
      closeIterator(innerIterator);
      innerIterator = null;
    },
  );
}

function iteratorToArray(this: AnyIterator): unknown[] {
  const collected: unknown[] = [];
  while (true) {
    const step = this.next();
    if (step.done) return collected;
    collected.push(step.value);
  }
}

function iteratorForEach(
  this: AnyIterator,
  callback: (value: unknown, index: number) => unknown,
): void {
  requireIteratorCallback(callback, "forEach");
  let counter = 0;
  while (true) {
    const step = this.next();
    if (step.done) return;
    callback(step.value, counter);
    counter += 1;
  }
}

function iteratorReduce(
  this: AnyIterator,
  reducer: (accumulator: unknown, value: unknown, index: number) => unknown,
  initialValue?: unknown,
): unknown {
  requireIteratorCallback(reducer, "reduce");
  let accumulator: unknown;
  let counter = 0;
  if (arguments.length >= 2) {
    accumulator = initialValue;
  } else {
    const firstStep = this.next();
    if (firstStep.done) {
      throw new TypeError("Reduce of empty iterator with no initial value");
    }
    accumulator = firstStep.value;
    counter = 1;
  }
  while (true) {
    const step = this.next();
    if (step.done) return accumulator;
    accumulator = reducer(accumulator, step.value, counter);
    counter += 1;
  }
}

function findIteratorMatch(
  iterator: AnyIterator,
  predicate: (value: unknown, index: number) => unknown,
  methodName: "some" | "every" | "find",
  mode: "some" | "every" | "find",
): unknown {
  requireIteratorCallback(predicate, methodName);
  let counter = 0;
  while (true) {
    const step = iterator.next();
    if (step.done) {
      if (mode === "every") return true;
      return mode === "some" ? false : undefined;
    }
    const isMatch = Boolean(predicate(step.value, counter));
    if (mode === "every" ? !isMatch : isMatch) {
      closeIterator(iterator);
      if (mode === "find") return step.value;
      return mode === "some";
    }
    counter += 1;
  }
}

function iteratorSome(
  this: AnyIterator,
  predicate: (value: unknown, index: number) => unknown,
): boolean {
  return findIteratorMatch(this, predicate, "some", "some") as boolean;
}

function iteratorEvery(
  this: AnyIterator,
  predicate: (value: unknown, index: number) => unknown,
): boolean {
  return findIteratorMatch(this, predicate, "every", "every") as boolean;
}

function iteratorFind(
  this: AnyIterator,
  predicate: (value: unknown, index: number) => unknown,
): unknown {
  return findIteratorMatch(this, predicate, "find", "find");
}

/**
 * Installs missing Iterator static methods and Iterator.prototype helpers.
 */
export function installIteratorHelpers(globalObject: ES2026Global): void {
  if (typeof globalObject.Iterator !== "function") {
    const IteratorConstructor = function Iterator(this: unknown): void {
      if (new.target === IteratorConstructor) {
        throw new TypeError("Abstract class Iterator not directly constructable");
      }
    } as unknown as IteratorConstructorLike;
    IteratorConstructor.prototype = ITERATOR_PROTOTYPE;
    globalObject.Iterator = IteratorConstructor;
  }

  installMissing(globalObject.Iterator, {
    from: iteratorFrom,
    concat: iteratorConcat,
  });
  installMissing(ITERATOR_PROTOTYPE, {
    map(this: AnyIterator, mapper: (value: unknown, index: number) => unknown): AnyIterator {
      return createMappedIterator(this, mapper);
    },
    filter(this: AnyIterator, predicate: (value: unknown, index: number) => unknown): AnyIterator {
      return createFilteredIterator(this, predicate);
    },
    take(this: AnyIterator, limit: unknown): AnyIterator {
      return createTakenIterator(this, limit);
    },
    drop(this: AnyIterator, limit: unknown): AnyIterator {
      return createDroppedIterator(this, limit);
    },
    flatMap(this: AnyIterator, mapper: (value: unknown, index: number) => unknown): AnyIterator {
      return createFlatMappedIterator(this, mapper);
    },
    toArray: iteratorToArray,
    forEach: iteratorForEach,
    reduce: iteratorReduce,
    some: iteratorSome,
    every: iteratorEvery,
    find: iteratorFind,
  });
}
