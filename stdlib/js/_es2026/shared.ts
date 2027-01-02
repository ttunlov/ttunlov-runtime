/** Shared types and helpers for JavaScript built-in polyfill installers.
 *
 * @module ttunlov:js/_es2026/shared
 * @internal
 */

export interface AnyIterator {
  next(): IteratorResult<unknown, unknown>;
  return?: () => IteratorResult<unknown, unknown>;
}

export interface IteratorPrototypePatch extends Readonly<Record<string, unknown>> {
  readonly drop?: (this: Readonly<AnyIterator>, limit: unknown) => AnyIterator;
  readonly every?: (
    this: Readonly<AnyIterator>,
    predicate: (value: unknown, index: number) => unknown,
  ) => boolean;
  readonly filter?: (
    this: Readonly<AnyIterator>,
    predicate: (value: unknown, index: number) => unknown,
  ) => AnyIterator;
  readonly find?: (
    this: Readonly<AnyIterator>,
    predicate: (value: unknown, index: number) => unknown,
  ) => unknown;
  readonly flatMap?: (
    this: Readonly<AnyIterator>,
    mapper: (value: unknown, index: number) => unknown,
  ) => AnyIterator;
  readonly forEach?: (
    this: Readonly<AnyIterator>,
    callback: (value: unknown, index: number) => unknown,
  ) => void;
  readonly isPrototypeOf: (candidate: object) => boolean;
  readonly map?: (
    this: Readonly<AnyIterator>,
    mapper: (value: unknown, index: number) => unknown,
  ) => AnyIterator;
  readonly reduce?: (
    this: Readonly<AnyIterator>,
    reducer: (accumulator: unknown, value: unknown, index: number) => unknown,
    initialValue?: unknown,
  ) => unknown;
  readonly some?: (
    this: Readonly<AnyIterator>,
    predicate: (value: unknown, index: number) => unknown,
  ) => boolean;
  readonly take?: (this: Readonly<AnyIterator>, limit: unknown) => AnyIterator;
  readonly toArray?: (this: Readonly<AnyIterator>) => unknown[];
}

export interface Float16ArrayConstructorLike {
  readonly BYTES_PER_ELEMENT: number;
  new (first?: unknown, byteOffset?: number, length?: number): Uint16Array;
  (first?: unknown, byteOffset?: number, length?: number): Uint16Array;
  readonly from: (
    source: ArrayLike<number> | Readonly<Iterable<number>>,
    mapFunction?: (element: number, index: number) => number,
    thisArgument?: unknown,
  ) => Uint16Array;
  readonly of: (...items: readonly number[]) => Uint16Array;
}

export interface IteratorConstructorLike {
  readonly prototype: IteratorPrototypePatch;
  new (): unknown;
  (): void;
  readonly concat?: (...items: readonly unknown[]) => AnyIterator;
  readonly from?: (source: unknown) => AnyIterator;
}

export interface ES2026Global {
  readonly Float16Array?: Float16ArrayConstructorLike;
  readonly Iterator?: IteratorConstructorLike;
}

/**
 * Installs each entry onto target when the property is not already a function.
 */
export function installMissing(target: object, entries: Readonly<Record<string, unknown>>): void {
  for (const propertyName of Object.keys(entries)) {
    const existing: unknown = Reflect.get(target, propertyName);
    if (typeof existing !== "function") {
      Reflect.set(target, propertyName, entries[propertyName]);
    }
  }
}

/**
 * Closes an iterator via its return method while ignoring close errors.
 */
export function closeIterator(iterator: Readonly<AnyIterator> | null | undefined): void {
  if (iterator && typeof iterator.return === "function") {
    try {
      iterator.return();
    } catch {
      // Ignore close errors.
    }
  }
}
