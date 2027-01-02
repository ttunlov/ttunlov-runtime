/** Installs Iterator constructor, static factories, and iterator prototype helper methods.
 *
 * @module ttunlov:js/_es2026/iterator-helpers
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

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.getPrototypeOf returns any; reads the realm %Iterator.prototype%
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.create returns any; initializes a new Iterator helper instance
  const iterator = Object.create(ITERATOR_PROTOTYPE) as AnyIterator;
  iterator.next = nextCallback;
  iterator.return = returnCallback ?? doneResult;
  return iterator;
}

function wrapIterator(
  source: Readonly<AnyIterator>,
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ES Iterator.from inspects symbol and string keys on an object or string receiver
  const sourceRecord = source as Record<PropertyKey, unknown>;
  let rawIterator: AnyIterator;
  if (typeof sourceRecord[Symbol.iterator] === "function") {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated [Symbol.iterator] method invoked with original receiver
    rawIterator = (sourceRecord[Symbol.iterator] as (this: unknown) => AnyIterator).call(source);
  } else if (typeof sourceRecord["next"] === "function") {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated iterator-like object exposes next()
    rawIterator = source as AnyIterator;
  } else {
    throw new TypeError("Object is not iterable or an iterator");
  }
  if (Object.prototype.isPrototypeOf.call(ITERATOR_PROTOTYPE, rawIterator)) {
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
  const getIterator: unknown =
    typeof iterable === "string"
      ? iterable[Symbol.iterator]
      : Reflect.get(iterable, Symbol.iterator);
  if (typeof getIterator !== "function") {
    throw new TypeError("Iterator.concat argument is not iterable");
  }
  return {
    iterable,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated [Symbol.iterator] method invoked with original iterable receiver
    getIterator: getIterator as (this: unknown) => AnyIterator,
  };
}

function iteratorConcat(...items: readonly unknown[]): AnyIterator {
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
        if (step.done !== true) {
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
  source: Readonly<AnyIterator>,
  mapper: (value: unknown, index: number) => unknown,
): AnyIterator {
  requireIteratorCallback(mapper, "map");
  let counter = 0;
  return wrapIterator(source, function next(): IteratorResult<unknown, unknown> {
    const step = source.next();
    if (step.done === true) return doneResult();
    const elementIndex = counter;
    counter += 1;
    return { value: mapper(step.value, elementIndex), done: false };
  });
}

function createFilteredIterator(
  source: Readonly<AnyIterator>,
  predicate: (value: unknown, index: number) => unknown,
): AnyIterator {
  requireIteratorCallback(predicate, "filter");
  let counter = 0;
  return wrapIterator(source, function next(): IteratorResult<unknown, unknown> {
    while (true) {
      const step = source.next();
      if (step.done === true) return doneResult();
      const elementIndex = counter;
      counter += 1;
      const matches = Boolean(predicate(step.value, elementIndex));
      if (matches) {
        return { value: step.value, done: false };
      }
    }
  });
}

function createTakenIterator(source: Readonly<AnyIterator>, limit: unknown): AnyIterator {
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
      return step.done === true ? doneResult() : { value: step.value, done: false };
    },
    function (): void {
      remainingCount = 0;
    },
  );
}

function createDroppedIterator(source: Readonly<AnyIterator>, limit: unknown): AnyIterator {
  let remainingCount = parseNonNegativeLimit(limit, "drop");
  return wrapIterator(source, function next(): IteratorResult<unknown, unknown> {
    while (remainingCount > 0) {
      remainingCount -= 1;
      if (source.next().done === true) return doneResult();
    }
    const step = source.next();
    return step.done === true ? doneResult() : { value: step.value, done: false };
  });
}

function createFlatMappedIterator(
  source: Readonly<AnyIterator>,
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
          if (innerStep.done !== true) {
            return { value: innerStep.value, done: false };
          }
          innerIterator = null;
        }
        const step = source.next();
        if (step.done === true) return doneResult();
        const elementIndex = counter;
        counter += 1;
        const mapped = mapper(step.value, elementIndex);
        if (mapped !== null && typeof mapped === "object") {
          const getIterator: unknown = Reflect.get(mapped, Symbol.iterator);
          innerIterator =
            typeof getIterator === "function"
              ? // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated [Symbol.iterator] method invoked with mapped object receiver
                (getIterator as (this: unknown) => AnyIterator).call(mapped)
              : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ES flatMap falls back to treating non-iterable object as iterator
                (mapped as AnyIterator);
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

function iteratorToArray(this: Readonly<AnyIterator>): unknown[] {
  const collected: unknown[] = [];
  while (true) {
    const step = this.next();
    if (step.done === true) return collected;
    collected.push(step.value);
  }
}

function iteratorForEach(
  this: Readonly<AnyIterator>,
  callback: (value: unknown, index: number) => unknown,
): void {
  requireIteratorCallback(callback, "forEach");
  let counter = 0;
  while (true) {
    const step = this.next();
    if (step.done === true) return;
    callback(step.value, counter);
    counter += 1;
  }
}

function iteratorReduce(
  this: Readonly<AnyIterator>,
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
    if (firstStep.done === true) {
      throw new TypeError("Reduce of empty iterator with no initial value");
    }
    accumulator = firstStep.value;
    counter = 1;
  }
  while (true) {
    const step = this.next();
    if (step.done === true) return accumulator;
    accumulator = reducer(accumulator, step.value, counter);
    counter += 1;
  }
}

function findIteratorMatch(
  iterator: Readonly<AnyIterator>,
  predicate: (value: unknown, index: number) => unknown,
  methodName: "some" | "every" | "find",
  mode: "some" | "every" | "find",
): unknown {
  requireIteratorCallback(predicate, methodName);
  let counter = 0;
  while (true) {
    const step = iterator.next();
    if (step.done === true) {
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
  this: Readonly<AnyIterator>,
  predicate: (value: unknown, index: number) => unknown,
): boolean {
  return findIteratorMatch(this, predicate, "some", "some") === true;
}

function iteratorEvery(
  this: Readonly<AnyIterator>,
  predicate: (value: unknown, index: number) => unknown,
): boolean {
  return findIteratorMatch(this, predicate, "every", "every") === true;
}

function iteratorFind(
  this: Readonly<AnyIterator>,
  predicate: (value: unknown, index: number) => unknown,
): unknown {
  return findIteratorMatch(this, predicate, "find", "find");
}

/**
 * Installs missing Iterator static methods and Iterator.prototype helpers.
 */
export function installIteratorHelpers(globalObject: Readonly<ES2026Global>): void {
  if (typeof globalObject.Iterator !== "function") {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- ES polyfill defines abstract Iterator constructor with shared %Iterator.prototype%
    const IteratorConstructor = function Iterator(this: unknown): void {
      if (new.target === IteratorConstructor) {
        throw new TypeError("Abstract class Iterator not directly constructable");
      }
    } as unknown as {
      prototype: IteratorPrototypePatch;
      new (): unknown;
      (): void;
    };
    IteratorConstructor.prototype = ITERATOR_PROTOTYPE;
    Reflect.set(globalObject, "Iterator", IteratorConstructor as IteratorConstructorLike);
  }

  if (typeof globalObject.Iterator === "function") {
    installMissing(globalObject.Iterator, {
      from: iteratorFrom,
      concat: iteratorConcat,
    });
  }
  installMissing(ITERATOR_PROTOTYPE, {
    map(
      this: Readonly<AnyIterator>,
      mapper: (value: unknown, index: number) => unknown,
    ): AnyIterator {
      return createMappedIterator(this, mapper);
    },
    filter(
      this: Readonly<AnyIterator>,
      predicate: (value: unknown, index: number) => unknown,
    ): AnyIterator {
      return createFilteredIterator(this, predicate);
    },
    take(this: Readonly<AnyIterator>, limit: unknown): AnyIterator {
      return createTakenIterator(this, limit);
    },
    drop(this: Readonly<AnyIterator>, limit: unknown): AnyIterator {
      return createDroppedIterator(this, limit);
    },
    flatMap(
      this: Readonly<AnyIterator>,
      mapper: (value: unknown, index: number) => unknown,
    ): AnyIterator {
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
