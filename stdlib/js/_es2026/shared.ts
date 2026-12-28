/** Shared types and helpers for JavaScript built-in polyfill installers.
 *
 * @module
 * @internal
 */

export interface AnyIterator {
  next(): IteratorResult<unknown, unknown>;
  return?: () => IteratorResult<unknown, unknown>;
}

export interface IteratorPrototypePatch extends Record<string, unknown> {
  drop?: (this: AnyIterator, limit: unknown) => AnyIterator;
  every?: (this: AnyIterator, predicate: (value: unknown, index: number) => unknown) => boolean;
  filter?: (
    this: AnyIterator,
    predicate: (value: unknown, index: number) => unknown,
  ) => AnyIterator;
  find?: (this: AnyIterator, predicate: (value: unknown, index: number) => unknown) => unknown;
  flatMap?: (this: AnyIterator, mapper: (value: unknown, index: number) => unknown) => AnyIterator;
  forEach?: (this: AnyIterator, callback: (value: unknown, index: number) => unknown) => void;
  isPrototypeOf(candidate: object): boolean;
  map?: (this: AnyIterator, mapper: (value: unknown, index: number) => unknown) => AnyIterator;
  reduce?: (
    this: AnyIterator,
    reducer: (accumulator: unknown, value: unknown, index: number) => unknown,
    initialValue?: unknown,
  ) => unknown;
  some?: (this: AnyIterator, predicate: (value: unknown, index: number) => unknown) => boolean;
  take?: (this: AnyIterator, limit: unknown) => AnyIterator;
  toArray?: (this: AnyIterator) => unknown[];
}

export interface Float16ArrayConstructorLike {
  BYTES_PER_ELEMENT: number;
  new (first?: unknown, byteOffset?: number, length?: number): Uint16Array;
  (first?: unknown, byteOffset?: number, length?: number): Uint16Array;
  from: (
    source: ArrayLike<number> | Iterable<number>,
    mapFunction?: ((element: number, index: number) => number) | undefined,
    thisArgument?: unknown,
  ) => Uint16Array;
  of: (...items: number[]) => Uint16Array;
}

export interface IteratorConstructorLike {
  prototype: IteratorPrototypePatch;
  new (): unknown;
  (): void;
  concat?: (...items: unknown[]) => AnyIterator;
  from?: (source: unknown) => AnyIterator;
}

export interface ES2026Global {
  Float16Array?: Float16ArrayConstructorLike;
  Iterator?: IteratorConstructorLike;
}

/**
 * Installs each entry onto target when the property is not already a function.
 */
export function installMissing(target: object, entries: Record<string, unknown>): void {
  const targetRecord = target as Record<string, unknown>;
  for (const propertyName of Object.keys(entries)) {
    if (typeof targetRecord[propertyName] !== "function") {
      targetRecord[propertyName] = entries[propertyName];
    }
  }
}

/**
 * Closes an iterator via its return method while ignoring close errors.
 */
export function closeIterator(iterator: AnyIterator | null | undefined): void {
  if (iterator && typeof iterator.return === "function") {
    try {
      iterator.return();
    } catch {
      // Ignore close errors.
    }
  }
}
