/**
 * Shuffles, samples, takes, and pops elements
 * from arrays, iterables, sets, and maps using any {@link RandomEngine}.
 *
 * @module ttunlov:random/collections
 */

import type { RandomEngine } from "ttunlov:random/types";
import type { UniformRandom } from "ttunlov:random/uniform";
import { DEFAULT_CHACHA12_ENGINE } from "ttunlov:random/_internal/defaults";
import { createUniformRandom } from "ttunlov:random/uniform";

/**
 * Optional multiplicity and weighting parameters for
 * {@link CollectionRandom.sample}.
 *
 * @example
 * ```ts
 * import type { SampleOptions } from "ttunlov:random/collections";
 *
 * const options: SampleOptions = { weights: [1, 3, 6] };
 * ```
 */
export interface SampleOptions {
  /**
   * Non-negative integer multiplicity per element.
   *
   * @default `undefined`
   */
  readonly counts?: Readonly<Iterable<number>>;
  /**
   * Non-negative weight per element.
   *
   * @default `undefined`
   */
  readonly weights?: Readonly<Iterable<number>>;
}

/**
 * Options for {@link CollectionRandom.take}.
 *
 * @example
 * ```ts
 * import type { TakeOptions } from "ttunlov:random/collections";
 *
 * const options: TakeOptions = { replace: true, weights: [1, 2] };
 * ```
 */
export interface TakeOptions extends SampleOptions {
  /**
   * When `true`, allows selecting the same element multiple times.
   *
   * @default `false`
   */
  readonly replace?: boolean;
}

/**
 * Collection randomization utilities bound to a {@link RandomEngine}.
 *
 * @example
 * ```ts
 * import type { CollectionRandom } from "ttunlov:random/collections";
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createCollectionRandom } from "ttunlov:random/collections";
 *
 * const collections: CollectionRandom = createCollectionRandom(createChaCha12Engine({ seed: 1 }));
 * const deck = collections.toShuffled([1, 2, 3, 4]);
 * ```
 */
export interface CollectionRandom {
  /** Underlying raw bit engine. */
  readonly engine: Readonly<RandomEngine>;
  /** Performs an in-place Fisher-Yates shuffle and returns `items`. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- shuffles caller-supplied array in place without allocation
  shuffle<Item>(items: Item[]): Item[];
  /** Returns a fresh shuffled array from any iterable without mutating the input. */
  toShuffled<Item>(items: Readonly<Iterable<Item>>): Item[];
  /** Selects a single random element from `items` (throws `RangeError` when empty). */
  sample<Item>(items: Readonly<Iterable<Item>>, options?: SampleOptions): Item;
  /** Selects `count` random elements from `items` (with or without replacement). */
  take<Item>(items: Readonly<Iterable<Item>>, count: number, options?: TakeOptions): Item[];
  /** Removes and returns a random entry from an `Array`, `Set`, or `Map`. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes and returns an element from caller-supplied collection in place
  pop<Item>(collection: Item[] | Set<Item>): Item;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes and returns an entry from caller-supplied Map in place
  pop<Key, Value>(collection: Map<Key, Value>): [Key, Value];
}

interface WeightedEntry<Item> {
  readonly value: Item;
  readonly weight: number;
}

function expandEntries<Item>(
  items: Readonly<Iterable<Item>>,
  options?: SampleOptions,
): WeightedEntry<Item>[] {
  const source = Array.isArray(items) ? (items as readonly Item[]) : Array.from(items);
  const counts = options?.counts === undefined ? null : Array.from(options.counts);
  const weights = options?.weights === undefined ? null : Array.from(options.weights);

  const entries: WeightedEntry<Item>[] = [];
  for (let index = 0; index < source.length; index += 1) {
    const count = counts === null ? 1 : (counts[index] ?? 0);
    if (!Number.isInteger(count) || count < 0) {
      throw new RangeError(`Expected non-negative integer count, got ${count}`);
    }
    const weight = weights === null ? 1 : (weights[index] ?? 0);
    if (!Number.isFinite(weight) || weight < 0) {
      throw new RangeError(`Expected non-negative finite weight, got ${weight}`);
    }
    if (count === 0 || weight === 0) {
      continue;
    }
    const item = source[index];
    if (item === undefined) {
      continue;
    }
    for (let copy = 0; copy < count; copy += 1) {
      entries.push({ value: item, weight });
    }
  }
  return entries;
}

function pickWeightedIndex<Item>(
  entries: readonly WeightedEntry<Item>[],
  totalWeight: number,
  randomUnit: () => number,
): number {
  let threshold = randomUnit() * totalWeight;
  for (let index = 0; index < entries.length - 1; index += 1) {
    const entry = entries[index];
    if (entry === undefined) {
      continue;
    }
    threshold -= entry.weight;
    if (threshold < 0) {
      return index;
    }
  }
  return entries.length - 1;
}

function takeFromEntries<Item>(
  uniform: Readonly<UniformRandom>,
  items: Readonly<Iterable<Item>>,
  count: number,
  options?: TakeOptions,
): Item[] {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`Expected non-negative integer count, got ${count}`);
  }
  if (count === 0) {
    return [];
  }
  const replace = options?.replace === true;
  const entries = expandEntries(items, options);
  if (entries.length === 0) {
    throw new RangeError("Cannot take from an empty collection");
  }
  if (!replace && count > entries.length) {
    throw new RangeError(
      `Cannot take ${count} items without replacement from ${entries.length} available`,
    );
  }

  const hasWeights = options?.weights !== undefined;
  if (!hasWeights) {
    if (replace) {
      const result: Item[] = [];
      for (let index = 0; index < count; index += 1) {
        const chosen = entries[uniform.randomInteger(0, entries.length - 1)];
        if (chosen === undefined) {
          throw new RangeError("Cannot take from an empty collection");
        }
        result.push(chosen.value);
      }
      return result;
    }
    const pool = entries.map((entry) => entry.value);
    for (let index = 0; index < count; index += 1) {
      const swapIndex = uniform.randomInteger(index, pool.length - 1);
      const current = pool[index];
      const swapped = pool[swapIndex];
      if (current === undefined || swapped === undefined) {
        throw new RangeError("Cannot take from an empty collection");
      }
      pool[index] = swapped;
      pool[swapIndex] = current;
    }
    return pool.slice(0, count);
  }

  let totalWeight = 0;
  for (const entry of entries) {
    totalWeight += entry.weight;
  }
  const result: Item[] = [];
  if (replace) {
    for (let index = 0; index < count; index += 1) {
      const chosen = entries[pickWeightedIndex(entries, totalWeight, () => uniform.random())];
      if (chosen === undefined) {
        throw new RangeError("Cannot take from a collection with zero selectable weight");
      }
      result.push(chosen.value);
    }
    return result;
  }

  const remaining = entries.slice();
  for (let index = 0; index < count; index += 1) {
    const chosenIndex = pickWeightedIndex(remaining, totalWeight, uniform.random);
    const chosen = remaining[chosenIndex];
    if (chosen === undefined) {
      throw new RangeError("Cannot take from a collection with zero selectable weight");
    }
    result.push(chosen.value);
    totalWeight -= chosen.weight;
    remaining.splice(chosenIndex, 1);
  }
  return result;
}

function popFromCollection(
  uniform: Readonly<UniformRandom>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes and returns an entry from caller-supplied collection in place
  collection: unknown[] | Set<unknown> | Map<unknown, unknown>,
): unknown {
  if (Array.isArray(collection)) {
    if (collection.length === 0) {
      throw new RangeError("Cannot pop from an empty array");
    }
    const chosenIndex = uniform.randomInteger(0, collection.length - 1);
    return collection.splice(chosenIndex, 1)[0];
  }
  if (collection instanceof Set) {
    if (collection.size === 0) {
      throw new RangeError("Cannot pop from an empty Set");
    }
    const targetIndex = uniform.randomInteger(0, collection.size - 1);
    let index = 0;
    for (const value of collection) {
      if (index === targetIndex) {
        collection.delete(value);
        return value;
      }
      index += 1;
    }
  }
  if (collection instanceof Map) {
    if (collection.size === 0) {
      throw new RangeError("Cannot pop from an empty Map");
    }
    const targetIndex = uniform.randomInteger(0, collection.size - 1);
    let index = 0;
    for (const entry of collection.entries()) {
      if (index === targetIndex) {
        collection.delete(entry[0]);
        return entry;
      }
      index += 1;
    }
  }
  throw new TypeError("Expected an Array, Set, or Map");
}

/**
 * Creates a {@link CollectionRandom} handle bound to `engine`.
 *
 * Defaults to a shared auto-seeded ChaCha12 engine when `engine` is omitted.
 *
 * @param engine Optional {@link RandomEngine} providing raw bits.
 * @returns A {@link CollectionRandom} handle.
 *
 * @example
 * ```ts
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createCollectionRandom } from "ttunlov:random/collections";
 *
 * const collections = createCollectionRandom(createChaCha12Engine({ seed: 42 }));
 * const winner = collections.sample(["alice", "bob", "carol"]);
 * ```
 */
export function createCollectionRandom(
  engine: Readonly<RandomEngine> = DEFAULT_CHACHA12_ENGINE,
): CollectionRandom {
  const uniform = createUniformRandom(engine);

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- shuffles caller-supplied array in place without allocation
  function shuffle<Item>(items: Item[]): Item[] {
    for (let index = items.length - 1; index > 0; index -= 1) {
      const swapIndex = uniform.randomInteger(0, index);
      const current = items[index];
      const swapped = items[swapIndex];
      if (current === undefined || swapped === undefined) {
        continue;
      }
      items[index] = swapped;
      items[swapIndex] = current;
    }
    return items;
  }

  function toShuffled<Item>(items: Readonly<Iterable<Item>>): Item[] {
    return shuffle(Array.from(items));
  }

  function sample<Item>(items: Readonly<Iterable<Item>>, options?: SampleOptions): Item {
    if (options?.counts === undefined && options?.weights === undefined) {
      const source = Array.isArray(items) ? (items as readonly Item[]) : Array.from(items);
      if (source.length === 0) {
        throw new RangeError("Cannot sample from an empty collection");
      }
      const chosen = source[uniform.randomInteger(0, source.length - 1)];
      if (chosen === undefined) {
        throw new RangeError("Cannot sample from an empty collection");
      }
      return chosen;
    }
    const entries = expandEntries(items, options);
    if (entries.length === 0) {
      throw new RangeError("Cannot sample from a collection with zero selectable weight");
    }
    let totalWeight = 0;
    for (const entry of entries) {
      totalWeight += entry.weight;
    }
    const chosen = entries[pickWeightedIndex(entries, totalWeight, () => uniform.random())];
    if (chosen === undefined) {
      throw new RangeError("Cannot sample from a collection with zero selectable weight");
    }
    return chosen.value;
  }

  function take<Item>(
    items: Readonly<Iterable<Item>>,
    count: number,
    options?: TakeOptions,
  ): Item[] {
    return takeFromEntries(uniform, items, count, options);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes and returns an element from caller-supplied collection in place
  function pop<Item>(collection: Item[] | Set<Item>): Item;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes and returns an entry from caller-supplied Map in place
  function pop<Key, Value>(collection: Map<Key, Value>): [Key, Value];
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes and returns an entry from caller-supplied collection in place
  function pop(collection: unknown[] | Set<unknown> | Map<unknown, unknown>): unknown {
    return popFromCollection(uniform, collection);
  }

  return {
    engine,
    shuffle,
    toShuffled,
    sample,
    take,
    pop,
  };
}

const defaultCollectionRandom: CollectionRandom =
  /* #__PURE__ */ createCollectionRandom(DEFAULT_CHACHA12_ENGINE);

/**
 * Shuffles `items` in-place using the default ChaCha12 engine.
 *
 * @param items Mutable array to shuffle.
 * @returns The same `items` array with elements reordered.
 *
 * @example
 * ```ts
 * import { shuffle } from "ttunlov:random/collections";
 *
 * const cards = shuffle([1, 2, 3, 4]);
 * ```
 */
export const shuffle: CollectionRandom["shuffle"] = (items) =>
  defaultCollectionRandom.shuffle(items);

/**
 * Returns a fresh shuffled array from `items` using the default ChaCha12
 * engine.
 *
 * @param items Iterable collection to copy and shuffle.
 * @returns A new array containing all elements in random order.
 *
 * @example
 * ```ts
 * import { toShuffled } from "ttunlov:random/collections";
 *
 * const shuffled = toShuffled(new Set(["a", "b", "c"]));
 * ```
 */
export const toShuffled: CollectionRandom["toShuffled"] = (items) =>
  defaultCollectionRandom.toShuffled(items);

/**
 * Selects one random element from `items` using the default ChaCha12 engine.
 *
 * @param items Iterable collection to sample from.
 * @param options Optional multiplicity counts or weights.
 * @returns A single selected element.
 *
 * @example
 * ```ts
 * import { sample } from "ttunlov:random/collections";
 *
 * const item = sample(["red", "green", "blue"]);
 * ```
 */
export const sample: CollectionRandom["sample"] = (items, options) =>
  defaultCollectionRandom.sample(items, options);

/**
 * Selects `count` random elements from `items` using the default ChaCha12
 * engine.
 *
 * @param items Iterable collection to sample from.
 * @param count Non-negative integer number of elements to select.
 * @param options Optional replacement, multiplicity counts, or weights.
 * @returns Array of `count` selected elements.
 *
 * @example
 * ```ts
 * import { take } from "ttunlov:random/collections";
 *
 * const hand = take(["a", "b", "c", "d"], 2);
 * ```
 */
export const take: CollectionRandom["take"] = (items, count, options) =>
  defaultCollectionRandom.take(items, count, options);

/**
 * Removes and returns a random entry from an `Array`, `Set`, or `Map` using
 * the default ChaCha12 engine.
 *
 * @param collection Mutable `Array`, `Set`, or `Map` to pop from.
 * @returns The removed element or `[key, value]` entry.
 *
 * @example
 * ```ts
 * import { pop } from "ttunlov:random/collections";
 *
 * const items = [1, 2, 3];
 * const removed = pop(items);
 * ```
 */
export const pop: CollectionRandom["pop"] =
  defaultCollectionRandom.pop.bind(defaultCollectionRandom);
