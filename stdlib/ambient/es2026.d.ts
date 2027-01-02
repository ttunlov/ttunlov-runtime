/**
 * `Iterator.concat()` extensions on the global `Iterator` constructor.
 *
 * @module globalThis/es2026
 * @category Globals
 */

/**
 * Static extensions on the global `Iterator` constructor.
 */
interface IteratorConstructor {
  /**
   * Creates a lazy iterator that yields all elements from each provided iterable in sequence.
   *
   * @param iterables Zero or more iterables to concatenate lazily.
   * @returns A lazy `IteratorObject<T>`.
   * @throws `TypeError` if any argument is not iterable.
   * @example
   * ```ts
   * const merged = Iterator.concat([1, 2], new Set([3, 4])).toArray();
   * console.log(merged); // [1, 2, 3, 4]
   * ```
   */
  concat<T>(...iterables: readonly Iterable<T>[]): IteratorObject<T, undefined, unknown>;
}
