/**
 * ECMAScript collections (`Array`, `Map`, `WeakMap`, `Set`, `WeakSet`), regular expressions (`RegExp`), and iterators.
 *
 * @module globalThis/es-collections
 * @category Globals
 */

/**
 * Constructor and static helpers for the global `Array` collection (`globalThis.Array`).
 */
interface ArrayConstructor {
  /**
   * Prototype object shared by all `Array` instances.
   */
  readonly prototype: any[];

  /**
   * Returns the `Array` constructor itself, used by subclass methods such as `map()` and `slice()`
   * to construct derived instances.
   *
   * @example
   * ```ts
   * console.log(Array[Symbol.species] === Array); // true
   * ```
   */
  readonly [Symbol.species]: ArrayConstructor;

  /**
   * Creates an `Array`. A single numeric argument creates a sparse array of that length.
   * Callable with or without `new`.
   *
   * @param arrayLength Non-negative integer length for an empty sparse array.
   * @returns A new `any[]` instance.
   * @throws `RangeError` if `arrayLength` is negative, non-integer, or `>= 2 ** 32`.
   * @example
   * ```ts
   * const preallocated = new Array(3);
   * console.log(preallocated.length); // 3
   * ```
   */
  new (arrayLength?: number): any[];

  /**
   * Creates a typed sparse `Array` with the specified length.
   *
   * @param arrayLength Non-negative integer length for an empty sparse array.
   * @returns A new `T[]` instance.
   * @throws `RangeError` if `arrayLength` is negative, non-integer, or `>= 2 ** 32`.
   * @example
   * ```ts
   * const preallocated = new Array<number>(3);
   * console.log(preallocated.length); // 3
   * ```
   */
  new <T>(arrayLength: number): T[];

  /**
   * Creates a dense `Array` populated with the provided elements.
   *
   * @param items Elements to populate the new array.
   * @returns A new `T[]` instance.
   * @example
   * ```ts
   * const explicit = new Array<string>("alpha", "beta");
   * console.log(explicit.length); // 2
   * ```
   */
  new <T>(...items: T[]): T[];

  /**
   * Creates an `Array` without `new`. A single numeric argument creates a sparse array of that length.
   *
   * @param arrayLength Non-negative integer length for an empty sparse array.
   * @returns A new `any[]` instance.
   * @throws `RangeError` if `arrayLength` is negative, non-integer, or `>= 2 ** 32`.
   */
  (arrayLength?: number): any[];

  /**
   * Creates a typed sparse `Array` without `new`.
   *
   * @param arrayLength Non-negative integer length for an empty sparse array.
   * @returns A new `T[]` instance.
   * @throws `RangeError` if `arrayLength` is negative, non-integer, or `>= 2 ** 32`.
   */
  <T>(arrayLength: number): T[];

  /**
   * Creates a dense `Array` populated with `items` without `new`.
   *
   * @param items Elements to populate the new array.
   * @returns A new `T[]` instance.
   */
  <T>(...items: T[]): T[];

  /**
   * Creates a shallow-copied `Array` from an array-like object.
   *
   * @param arrayLike An object with a numeric `length` property and indexed elements.
   * @returns A new `T[]` instance.
   * @throws `TypeError` if `arrayLike` is `null` or `undefined`.
   */
  from<T>(arrayLike: ArrayLike<T>): T[];

  /**
   * Creates a shallow-copied `Array` from an array-like object, mapping each element with `mapfn`.
   *
   * @param arrayLike An object with a numeric `length` property and indexed elements.
   * @param mapfn Mapping function invoked on each element.
   * @param thisArg Value to use as `this` when executing `mapfn`.
   * @returns A new `U[]` instance.
   * @throws `TypeError` if `arrayLike` is `null` or `undefined`, or if `mapfn` is not callable.
   * @example
   * ```ts
   * const squares = Array.from({ length: 4 }, (_v: unknown, idx: number) => idx * idx);
   * console.log(squares); // [0, 1, 4, 9]
   * ```
   */
  from<T, U>(arrayLike: ArrayLike<T>, mapfn: (v: T, k: number) => U, thisArg?: any): U[];

  /**
   * Creates a shallow-copied `Array` from an iterable or array-like object.
   *
   * @param iterable An iterable or object with a numeric `length` property.
   * @returns A new `T[]` instance.
   * @throws `TypeError` if `iterable` is `null` or `undefined`.
   */
  from<T>(iterable: Iterable<T> | ArrayLike<T>): T[];

  /**
   * Creates a shallow-copied `Array` from an iterable or array-like object, mapping each element with `mapfn`.
   *
   * @param iterable An iterable or object with a numeric `length` property.
   * @param mapfn Mapping function invoked on each element.
   * @param thisArg Value to use as `this` when executing `mapfn`.
   * @returns A new `U[]` instance.
   * @throws `TypeError` if `iterable` is `null` or `undefined`, or if `mapfn` is not callable.
   */
  from<T, U>(
    iterable: Iterable<T> | ArrayLike<T>,
    mapfn: (v: T, k: number) => U,
    thisArg?: any,
  ): U[];

  /**
   * Determines whether `arg` is an `Array` instance.
   *
   * @param arg Value to test.
   * @returns `true` if `arg` is an `Array`, or `false` otherwise.
   * @example
   * ```ts
   * const sample: unknown = [1, 2, 3];
   * if (Array.isArray(sample)) {
   *   console.log(`Array length: ${sample.length}`);
   * }
   * ```
   */
  isArray(arg: any): arg is any[];

  /**
   * Creates an `Array` from arguments regardless of count or type (unlike `new Array(3)`).
   *
   * @param items Elements of the new array.
   * @returns A new `T[]` containing `items`.
   * @example
   * ```ts
   * const single = Array.of(3);
   * console.log(single); // [3]
   * ```
   */
  of<T>(...items: T[]): T[];
}

/**
 * Ordered, zero-indexed, dynamically resizable collection supporting functional transformations,
 * search, and non-mutating copy methods (`toReversed()`, `toSorted()`, `toSpliced()`, `with()`).
 * Under strict indexing, `arr[i]` returns `T | undefined`.
 */
interface Array<T> {
  /**
   * Unsigned 32-bit element count. Assigning a smaller value truncates the array.
   *
   * @throws `RangeError` if assigned a negative, non-integer, or `>= 2 ** 32` value.
   *
   * @example
   * ```ts
   * const items = ["a", "b", "c"];
   * items.length = 2;
   * console.log(items); // ["a", "b"]
   * ```
   */
  length: number;

  /**
   * Returns the element at `index`. Negative integers count from the end.
   *
   * @param index Zero-based index (negative values index from `length + index`).
   * @returns The element `T`, or `undefined` if out of bounds.
   * @example
   * ```ts
   * const colors = ["red", "green", "blue"];
   * const last = colors.at(-1);
   * console.log(last ?? "none"); // "blue"
   * ```
   */
  at(index: number): T | undefined;

  /**
   * Returns a new array with this array followed by `items`, without mutating the original.
   *
   * @param items Arrays to append.
   * @returns A new `T[]`.
   */
  concat(...items: ConcatArray<T>[]): T[];

  /**
   * Returns a new array with this array followed by `items`, without mutating the original.
   *
   * @param items Values and/or arrays to append.
   * @returns A new `T[]`.
   * @example
   * ```ts
   * const combined = [1, 2].concat([3, 4], 5);
   * console.log(combined); // [1, 2, 3, 4, 5]
   * ```
   */
  concat(...items: (T | ConcatArray<T>)[]): T[];

  /**
   * Shallow-copies part of the array to another location within the same array in place,
   * without modifying `length`.
   *
   * @param target Zero-based index to copy the sequence to.
   * @param start Zero-based index to start copying elements from.
   * @param end Zero-based index to stop copying (exclusive, defaults to `length`).
   * @returns The mutated array (`this`).
   * @example
   * ```ts
   * const buf = [1, 2, 3, 4, 5];
   * buf.copyWithin(0, 3, 5);
   * console.log(buf); // [4, 5, 3, 4, 5]
   * ```
   */
  copyWithin(target: number, start: number, end?: number): this;

  /**
   * Returns an iterator yielding `[index, element]` pairs for every index in the array.
   *
   * @returns An `ArrayIterator<[number, T]>`.
   * @example
   * ```ts
   * for (const [index, value] of ["x", "y"].entries()) {
   *   console.log(`${index}: ${value}`);
   * }
   * ```
   */
  entries(): ArrayIterator<[number, T]>;

  /**
   * Tests whether all elements satisfy the type-guard predicate. Short-circuits on the first falsy return.
   *
   * @param predicate Type-guard function invoked for each element.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns `true` if `predicate` returns truthy for every element (or if the array is empty), or `false` otherwise.
   * @throws `TypeError` if `predicate` is not callable. Propagates any error thrown by `predicate`.
   */
  every<S extends T>(
    predicate: (value: T, index: number, array: T[]) => value is S,
    thisArg?: any,
  ): this is S[];

  /**
   * Tests whether all elements pass the predicate function. Short-circuits on the first falsy return.
   *
   * @param predicate Test function invoked for each element.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns `true` if `predicate` returns truthy for every element (or if the array is empty), or `false` otherwise.
   * @throws `TypeError` if `predicate` is not callable. Propagates any error thrown by `predicate`.
   * @example
   * ```ts
   * const allPositive = [2, 4, 6].every((n: number) => n > 0);
   * console.log(allPositive); // true
   * ```
   */
  every(predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: any): boolean;

  /**
   * Fills elements from `start` to `end` with a static `value` in place.
   *
   * @param value Value to fill the array with.
   * @param start Start index (defaults to `0`).
   * @param end End index, exclusive (defaults to `length`).
   * @returns The mutated array (`this`).
   * @example
   * ```ts
   * const slots = [0, 0, 0, 0].fill(7, 1, 3);
   * console.log(slots); // [0, 7, 7, 0]
   * ```
   */
  fill(value: T, start?: number, end?: number): this;

  /**
   * Returns a new array containing all elements that satisfy the type-guard `predicate`.
   *
   * @param predicate Type-guard function.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns A new filtered `S[]`.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * const mixed: (string | number)[] = ["a", 1, "b", 2];
   * const onlyNumbers = mixed.filter((v): v is number => typeof v === "number");
   * console.log(onlyNumbers); // [1, 2]
   * ```
   */
  filter<S extends T>(
    predicate: (value: T, index: number, array: T[]) => value is S,
    thisArg?: any,
  ): S[];

  /**
   * Returns a new array containing all elements that pass `predicate`.
   *
   * @param predicate Predicate function.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns A new filtered `T[]`.
   * @throws `TypeError` if `predicate` is not callable.
   */
  filter(predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: any): T[];

  /**
   * Returns the first element matching the type-guard `predicate`, or `undefined` if none match.
   *
   * @param predicate Search type-guard predicate.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns The first matching element `S`, or `undefined`.
   * @throws `TypeError` if `predicate` is not callable.
   */
  find<S extends T>(
    predicate: (value: T, index: number, obj: T[]) => value is S,
    thisArg?: any,
  ): S | undefined;

  /**
   * Returns the first element matching `predicate`, or `undefined` if none match.
   *
   * @param predicate Search predicate.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns The first matching element, or `undefined`.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * const found = [10, 25, 40].find((n: number) => n > 20);
   * console.log(found ?? -1); // 25
   * ```
   */
  find(predicate: (value: T, index: number, obj: T[]) => unknown, thisArg?: any): T | undefined;

  /**
   * Returns the index of the first element matching `predicate`, or `-1` if none match.
   *
   * @param predicate Search predicate.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns Zero-based index or `-1`.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * const idx = ["a", "bb", "c"].findIndex((s: string) => s.length > 1);
   * console.log(idx); // 1
   * ```
   */
  findIndex(predicate: (value: T, index: number, obj: T[]) => unknown, thisArg?: any): number;

  /**
   * Iterates in reverse and returns the last element matching the type-guard `predicate`, or `undefined`.
   *
   * @param predicate Search type-guard predicate.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns The last matching element `S`, or `undefined`.
   * @throws `TypeError` if `predicate` is not callable.
   */
  findLast<S extends T>(
    predicate: (value: T, index: number, array: T[]) => value is S,
    thisArg?: any,
  ): S | undefined;

  /**
   * Iterates in reverse and returns the last element matching `predicate`, or `undefined`.
   *
   * @param predicate Search predicate.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns The last matching element, or `undefined`.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * const lastEven = [1, 2, 3, 4, 5].findLast((n: number) => n % 2 === 0);
   * console.log(lastEven ?? 0); // 4
   * ```
   */
  findLast(
    predicate: (value: T, index: number, array: T[]) => unknown,
    thisArg?: any,
  ): T | undefined;

  /**
   * Iterates in reverse and returns the index of the last element matching `predicate`, or `-1`.
   *
   * @param predicate Search predicate.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns Zero-based index or `-1`.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * const lastIdx = [5, 12, 8, 130, 44].findLastIndex((n: number) => n > 45);
   * console.log(lastIdx); // 3
   * ```
   */
  findLastIndex(predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: any): number;

  /**
   * Returns a new array with sub-array elements concatenated recursively up to `depth`.
   *
   * @param depth Maximum recursion depth (defaults to `1`).
   * @returns A new flattened array.
   * @example
   * ```ts
   * const nested = [1, [2, [3, 4]]];
   * console.log(nested.flat(2)); // [1, 2, 3, 4]
   * ```
   */
  flat<A, D extends number = 1>(this: A, depth?: D): FlatArray<A, D>[];

  /**
   * Maps each element using `callback` and flattens the result by one level.
   *
   * @param callback Mapping function returning a value or array.
   * @param thisArg Value to use as `this` inside `callback`.
   * @returns A new mapped and 1-level-flattened array.
   * @throws `TypeError` if `callback` is not callable.
   * @example
   * ```ts
   * const words = ["hello world", "foo"].flatMap((s: string) => s.split(" "));
   * console.log(words); // ["hello", "world", "foo"]
   * ```
   */
  flatMap<U, This = undefined>(
    callback: (this: This, value: T, index: number, array: T[]) => U | readonly U[],
    thisArg?: This,
  ): U[];

  /**
   * Executes `callbackfn` once for each assigned element in ascending index order.
   *
   * @param callbackfn Callback invoked per element.
   * @param thisArg Value to use as `this` inside `callbackfn`.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * let sum = 0;
   * [10, 20, 30].forEach((n: number) => {
   *   sum += n;
   * });
   * console.log(sum); // 60
   * ```
   */
  forEach(callbackfn: (value: T, index: number, array: T[]) => void, thisArg?: any): void;

  /**
   * Determines whether the array contains `searchElement` using `SameValueZero` equality
   * (so `NaN` matches `NaN`).
   *
   * @param searchElement Element to locate.
   * @param fromIndex Index to begin searching from (defaults to `0`).
   * @returns `true` if found, or `false` otherwise.
   * @example
   * ```ts
   * console.log([1, 2, NaN].includes(NaN)); // true
   * ```
   */
  includes(searchElement: T, fromIndex?: number): boolean;

  /**
   * Returns the first index at which `searchElement` is found using strict equality (`===`), or `-1`.
   *
   * @param searchElement Element to locate.
   * @param fromIndex Index to begin searching from.
   * @returns Zero-based index or `-1`.
   * @example
   * ```ts
   * console.log(["a", "b", "a"].indexOf("a", 1)); // 2
   * ```
   */
  indexOf(searchElement: T, fromIndex?: number): number;

  /**
   * Concatenates all elements into a string separated by `separator` (defaults to `","`).
   *
   * @param separator Delimiter string.
   * @returns Joined string.
   * @example
   * ```ts
   * console.log(["2026", "12", "18"].join("-")); // "2026-12-18"
   * ```
   */
  join(separator?: string): string;

  /**
   * Returns an iterator yielding the numeric index for every slot in the array.
   *
   * @returns An `ArrayIterator<number>`.
   * @example
   * ```ts
   * console.log(Array.from(["a", "b"].keys())); // [0, 1]
   * ```
   */
  keys(): ArrayIterator<number>;

  /**
   * Returns the last index at which `searchElement` is found using strict equality (`===`),
   * searching backwards from `fromIndex`.
   *
   * @param searchElement Element to locate.
   * @param fromIndex Index to begin searching backwards from (defaults to `length - 1`).
   * @returns Zero-based index or `-1`.
   * @example
   * ```ts
   * console.log([1, 2, 3, 2].lastIndexOf(2)); // 3
   * ```
   */
  lastIndexOf(searchElement: T, fromIndex?: number): number;

  /**
   * Returns a new array with the results of calling `callbackfn` on each element.
   *
   * @param callbackfn Transformation function.
   * @param thisArg Value to use as `this` inside `callbackfn`.
   * @returns A new `U[]`.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * const doubled = [1, 2, 3].map((n: number) => n * 2);
   * console.log(doubled); // [2, 4, 6]
   * ```
   */
  map<U>(callbackfn: (value: T, index: number, array: T[]) => U, thisArg?: any): U[];

  /**
   * Removes and returns the last element from the array, decreasing `length` by `1`.
   *
   * @returns The removed element, or `undefined` if empty.
   * @example
   * ```ts
   * const stack = ["first", "second"];
   * const top = stack.pop();
   * console.log(top ?? "empty", stack.length); // "second", 1
   * ```
   */
  pop(): T | undefined;

  /**
   * Appends one or more elements to the end of the array in place.
   *
   * @param items Elements to append.
   * @returns The new `length` of the array.
   * @throws `TypeError` if the resulting length exceeds `2 ** 53 - 1`.
   * @example
   * ```ts
   * const list = [1];
   * const nextLen = list.push(2, 3);
   * console.log(nextLen, list); // 3, [1, 2, 3]
   * ```
   */
  push(...items: T[]): number;

  /**
   * Executes a reducer callback left-to-right across the array, accumulating a single output value.
   *
   * @param callbackfn Reducer function.
   * @returns The final accumulated value.
   * @throws `TypeError` if the array is empty or if `callbackfn` is not callable.
   */
  reduce(callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: T[]) => T): T;

  /**
   * Executes a reducer callback left-to-right across the array starting from `initialValue`.
   *
   * @param callbackfn Reducer function.
   * @param initialValue Initial accumulator value.
   * @returns The final accumulated value.
   * @throws `TypeError` if `callbackfn` is not callable.
   */
  reduce(
    callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: T[]) => T,
    initialValue: T,
  ): T;

  /**
   * Executes a reducer callback left-to-right across the array, accumulating into type `U`.
   *
   * @param callbackfn Reducer function.
   * @param initialValue Initial accumulator value.
   * @returns The final accumulated value.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * const total = [1, 2, 3, 4].reduce((acc: number, n: number) => acc + n, 0);
   * console.log(total); // 10
   * ```
   */
  reduce<U>(
    callbackfn: (previousValue: U, currentValue: T, currentIndex: number, array: T[]) => U,
    initialValue: U,
  ): U;

  /**
   * Executes a reducer callback right-to-left across the array, accumulating a single output value.
   *
   * @param callbackfn Reducer function.
   * @returns The final accumulated value.
   * @throws `TypeError` if the array is empty or if `callbackfn` is not callable.
   */
  reduceRight(
    callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: T[]) => T,
  ): T;

  /**
   * Executes a reducer callback right-to-left across the array starting from `initialValue`.
   *
   * @param callbackfn Reducer function.
   * @param initialValue Initial accumulator value.
   * @returns The final accumulated value.
   * @throws `TypeError` if `callbackfn` is not callable.
   */
  reduceRight(
    callbackfn: (previousValue: T, currentValue: T, currentIndex: number, array: T[]) => T,
    initialValue: T,
  ): T;

  /**
   * Executes a reducer callback right-to-left across the array, accumulating into type `U`.
   *
   * @param callbackfn Reducer function.
   * @param initialValue Initial accumulator value.
   * @returns The final accumulated value.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * const joined = ["a", "b", "c"].reduceRight((acc: string, ch: string) => acc + ch, "");
   * console.log(joined); // "cba"
   * ```
   */
  reduceRight<U>(
    callbackfn: (previousValue: U, currentValue: T, currentIndex: number, array: T[]) => U,
    initialValue: U,
  ): U;

  /**
   * Reverses the elements of the array in place.
   *
   * @returns The mutated array (`this`).
   * @example
   * ```ts
   * const seq = [1, 2, 3];
   * seq.reverse();
   * console.log(seq); // [3, 2, 1]
   * ```
   */
  reverse(): T[];

  /**
   * Removes and returns the first element of the array, shifting remaining elements down.
   *
   * @returns The removed element, or `undefined` if empty.
   * @example
   * ```ts
   * const queue = ["job1", "job2"];
   * const next = queue.shift();
   * console.log(next ?? "none", queue); // "job1", ["job2"]
   * ```
   */
  shift(): T | undefined;

  /**
   * Returns a shallow copy of a portion of the array into a new array.
   *
   * @param start Zero-based start index (defaults to `0`).
   * @param end Zero-based end index, exclusive (defaults to `length`).
   * @returns A new `T[]` containing the extracted elements.
   * @example
   * ```ts
   * console.log([10, 20, 30, 40].slice(1, 3)); // [20, 30]
   * ```
   */
  slice(start?: number, end?: number): T[];

  /**
   * Tests whether at least one element passes `predicate`. Short-circuits on the first truthy return.
   *
   * @param predicate Test function.
   * @param thisArg Value to use as `this` inside `predicate`.
   * @returns `true` if any element passes, or `false` otherwise.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * console.log([1, 3, 4].some((n: number) => n % 2 === 0)); // true
   * ```
   */
  some(predicate: (value: T, index: number, array: T[]) => unknown, thisArg?: any): boolean;

  /**
   * Sorts the elements of the array in place (stable sort). Without `compareFn`,
   * converts elements to strings and compares UTF-16 code units.
   *
   * @param compareFn Comparator returning negative, zero, or positive.
   * @returns The mutated array (`this`).
   * @throws `TypeError` if `compareFn` is provided and neither `undefined` nor callable.
   * @example
   * ```ts
   * const nums = [10, 2, 30];
   * nums.sort((a: number, b: number) => a - b);
   * console.log(nums); // [2, 10, 30]
   * ```
   */
  sort(compareFn?: (a: T, b: T) => number): this;

  /**
   * Changes the contents of an array in place by removing existing elements.
   *
   * @param start Zero-based index at which to start changing the array.
   * @param deleteCount Number of elements to remove.
   * @returns An array containing the deleted elements.
   */
  splice(start: number, deleteCount?: number): T[];

  /**
   * Changes the contents of an array in place by removing or replacing existing elements
   * and/or adding new elements.
   *
   * @param start Zero-based index at which to start changing the array.
   * @param deleteCount Number of elements to remove.
   * @param items Elements to insert at `start`.
   * @returns An array containing the deleted elements.
   * @example
   * ```ts
   * const months = ["Jan", "March", "April"];
   * const removed = months.splice(1, 0, "Feb");
   * console.log(removed, months); // [], ["Jan", "Feb", "March", "April"]
   * ```
   */
  splice(start: number, deleteCount: number, ...items: T[]): T[];

  /**
   * Returns a locale-formatted string representing the elements of the array.
   *
   * @returns Formatted string.
   * @throws `unknown` When an element's `toLocaleString()` throws.
   * @example
   * ```ts
   * console.log([1234, 5678].toLocaleString());
   * ```
   */
  toLocaleString(): string;

  /**
   * Non-mutating counterpart to `reverse()`. Returns a new array with elements in reversed order.
   *
   * @returns A new `T[]`.
   * @example
   * ```ts
   * const orig = [1, 2, 3];
   * const rev = orig.toReversed();
   * console.log(orig, rev); // [1, 2, 3], [3, 2, 1]
   * ```
   */
  toReversed(): T[];

  /**
   * Non-mutating counterpart to `sort()`. Returns a new sorted array.
   *
   * @param compareFn Comparator returning negative, zero, or positive.
   * @returns A new sorted `T[]`.
   * @throws `TypeError` if `compareFn` is provided and not callable.
   * @example
   * ```ts
   * const orig = [3, 1, 2];
   * const sorted = orig.toSorted((a: number, b: number) => a - b);
   * console.log(orig, sorted); // [3, 1, 2], [1, 2, 3]
   * ```
   */
  toSorted(compareFn?: (a: T, b: T) => number): T[];

  /**
   * Non-mutating counterpart to `splice()`. Returns a new array with elements removed.
   *
   * @param start Zero-based index at which to start splicing.
   * @param deleteCount Number of elements to remove.
   * @returns A new `T[]`.
   */
  toSpliced(start: number, deleteCount?: number): T[];

  /**
   * Non-mutating counterpart to `splice()`. Returns a new array with elements removed and/or inserted.
   *
   * @param start Zero-based index at which to start splicing.
   * @param deleteCount Number of elements to remove.
   * @param items Elements to insert at `start`.
   * @returns A new `T[]`.
   * @example
   * ```ts
   * const orig = ["a", "b", "d"];
   * const updated = orig.toSpliced(2, 0, "c");
   * console.log(orig, updated); // ["a", "b", "d"], ["a", "b", "c", "d"]
   * ```
   */
  toSpliced(start: number, deleteCount: number, ...items: T[]): T[];

  /**
   * Returns a string representing the array and its elements, equivalent to `join(",")`.
   *
   * @returns Comma-separated string.
   * @example
   * ```ts
   * console.log([1, 2, 3].toString()); // "1,2,3"
   * ```
   */
  toString(): string;

  /**
   * Adds one or more elements to the beginning of the array in place.
   *
   * @param items Elements to prepend.
   * @returns The new `length` of the array.
   * @throws `TypeError` if the resulting length exceeds `2 ** 53 - 1`.
   * @example
   * ```ts
   * const items = [3, 4];
   * items.unshift(1, 2);
   * console.log(items); // [1, 2, 3, 4]
   * ```
   */
  unshift(...items: T[]): number;

  /**
   * Returns an iterator yielding the value of each element in the array.
   *
   * @returns An `ArrayIterator<T>`.
   * @example
   * ```ts
   * for (const val of ["one", "two"].values()) {
   *   console.log(val);
   * }
   * ```
   */
  values(): ArrayIterator<T>;

  /**
   * Non-mutating counterpart to bracket assignment (`arr[index] = value`).
   * Returns a new array with the element at `index` replaced by `value`.
   *
   * @param index Zero-based index (negative values count from the end).
   * @param value Replacement value.
   * @returns A new `T[]`.
   * @throws `RangeError` if `index` is out of bounds (`< -length` or `>= length`).
   * @example
   * ```ts
   * const orig = ["a", "b", "c"];
   * const replaced = orig.with(1, "B");
   * console.log(orig, replaced); // ["a", "b", "c"], ["a", "B", "c"]
   * ```
   */
  with(index: number, value: T): T[];

  /**
   * Returns the default array value iterator (identical to `values()`),
   * enabling `for...of` and spread syntax (`[...arr]`).
   *
   * @returns An `ArrayIterator<T>`.
   * @example
   * ```ts
   * const iter = ["x", "y"][Symbol.iterator]();
   * console.log(iter.next().value ?? "done"); // "x"
   * ```
   */
  [Symbol.iterator](): ArrayIterator<T>;
}

/**
 * Global `Array` constructor (`globalThis.Array`).
 */
declare var Array: ArrayConstructor;

/**
 * Constructor and static helpers for the global `Map` collection (`globalThis.Map`).
 */
interface MapConstructor {
  /**
   * Prototype object shared by all `Map` instances.
   */
  readonly prototype: Map<any, any>;

  /**
   * Returns the `Map` constructor.
   *
   * @example
   * ```ts
   * console.log(Map[Symbol.species] === Map); // true
   * ```
   */
  readonly [Symbol.species]: MapConstructor;

  /**
   * Creates an empty `Map`.
   *
   * @returns A new `Map<any, any>`.
   */
  new (): Map<any, any>;

  /**
   * Creates a `Map`, optionally populated from an array of `[key, value]` pairs.
   *
   * @param entries Optional array of `[key, value]` pairs (or `null`/`undefined`).
   * @returns A new `Map<K, V>`.
   * @throws `TypeError` if `entries` is non-nullish and not iterable or yields non-object entries.
   * @example
   * ```ts
   * const ports = new Map<string, number>([
   *   ["http", 80],
   *   ["https", 443],
   * ]);
   * console.log(ports.size); // 2
   * ```
   */
  new <K, V>(entries?: readonly (readonly [K, V])[] | null): Map<K, V>;

  /**
   * Creates a `Map`, optionally populated from an iterable of `[key, value]` pairs.
   *
   * @param iterable Optional iterable of `[key, value]` pairs (or `null`/`undefined`).
   * @returns A new `Map<K, V>`.
   * @throws `TypeError` if `iterable` is non-nullish and not iterable or yields non-object entries.
   */
  new <K, V>(iterable?: Iterable<readonly [K, V]> | null): Map<K, V>;

  /**
   * Groups `items` into a `Map` keyed by `keySelector(item, index)`.
   * Unlike `Object.groupBy()`, keys may be any value.
   *
   * @param items Iterable of elements to group.
   * @param keySelector Callback returning the group key for each element.
   * @returns A `Map<K, T[]>` mapping each key to an array of matching elements in original order.
   * @throws `TypeError` if `items` is not iterable or `keySelector` is not callable.
   * @example
   * ```ts
   * interface Task {
   *   readonly id: number;
   *   readonly done: boolean;
   * }
   *
   * const tasks: Task[] = [
   *   { id: 1, done: true },
   *   { id: 2, done: false },
   *   { id: 3, done: true },
   * ];
   *
   * const grouped = Map.groupBy(tasks, (task: Task) => task.done);
   * console.log(grouped.get(true)?.length ?? 0); // 2
   * ```
   */
  groupBy<K, T>(items: Iterable<T>, keySelector: (item: T, index: number) => K): Map<K, T[]>;
}

/**
 * Insertion-ordered key-value dictionary using `SameValueZero` equality for keys
 * (so `NaN` equals `NaN` and `-0` equals `+0`).
 */
interface Map<K, V> {
  /**
   * Number of entries in the `Map`.
   *
   * @example
   * ```ts
   * const m = new Map<string, number>([["a", 1]]);
   * console.log(m.size); // 1
   * ```
   */
  readonly size: number;

  /**
   * Well-known string tag `"Map"`.
   *
   * @example
   * ```ts
   * console.log(new Map()[Symbol.toStringTag]); // "Map"
   * ```
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Removes all entries from the `Map`.
   *
   * @example
   * ```ts
   * const m = new Map<string, number>([["a", 1]]);
   * m.clear();
   * console.log(m.size); // 0
   * ```
   */
  clear(): void;

  /**
   * Removes the entry for `key`.
   *
   * @param key Key to remove.
   * @returns `true` if the key existed and was removed, or `false` otherwise.
   * @example
   * ```ts
   * const m = new Map<string, number>([["k", 1]]);
   * console.log(m.delete("k"), m.delete("k")); // true, false
   * ```
   */
  delete(key: K): boolean;

  /**
   * Returns an iterator over `[key, value]` pairs in insertion order.
   *
   * @returns A `MapIterator<[K, V]>`.
   * @example
   * ```ts
   * const m = new Map<string, number>([
   *   ["x", 10],
   *   ["y", 20],
   * ]);
   * console.log([...m.entries()]); // [["x", 10], ["y", 20]]
   * ```
   */
  entries(): MapIterator<[K, V]>;

  /**
   * Invokes `callbackfn(value, key, map)` once per entry in insertion order.
   *
   * @param callbackfn Callback invoked for each entry.
   * @param thisArg Value to use as `this` binding inside `callbackfn`.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * const m = new Map<string, number>([
   *   ["a", 1],
   *   ["b", 2],
   * ]);
   * m.forEach((value: number, key: string) => {
   *   console.log(`${key}=${value}`);
   * });
   * ```
   */
  forEach(callbackfn: (value: V, key: K, map: Map<K, V>) => void, thisArg?: any): void;

  /**
   * Returns the value associated with `key`, or `undefined` if absent.
   *
   * @param key Key to look up.
   * @returns `V | undefined`.
   * @example
   * ```ts
   * const m = new Map<string, number>([["port", 8080]]);
   * console.log(m.get("port") ?? 80); // 8080
   * ```
   */
  get(key: K): V | undefined;

  /**
   * Determines whether `key` exists in the `Map`.
   *
   * @param key Key to test.
   * @returns `true` if `key` is present, or `false` otherwise.
   * @example
   * ```ts
   * const m = new Map<string, undefined>([["flag", undefined]]);
   * console.log(m.has("flag")); // true
   * ```
   */
  has(key: K): boolean;

  /**
   * Returns an iterator over keys in insertion order.
   *
   * @returns A `MapIterator<K>`.
   * @example
   * ```ts
   * const m = new Map<string, number>([
   *   ["first", 1],
   *   ["second", 2],
   * ]);
   * console.log([...m.keys()]); // ["first", "second"]
   * ```
   */
  keys(): MapIterator<K>;

  /**
   * Sets `key` to `value` and returns `this` for chaining.
   *
   * @param key Key to insert or update.
   * @param value Value to associate with `key`.
   * @returns The mutated `Map` (`this`).
   * @example
   * ```ts
   * const m = new Map<string, number>().set("a", 1).set("b", 2);
   * console.log(m.size); // 2
   * ```
   */
  set(key: K, value: V): this;

  /**
   * Returns an iterator over values in insertion order.
   *
   * @returns A `MapIterator<V>`.
   * @example
   * ```ts
   * const m = new Map<string, number>([
   *   ["a", 10],
   *   ["b", 20],
   * ]);
   * console.log([...m.values()]); // [10, 20]
   * ```
   */
  values(): MapIterator<V>;

  /**
   * Alias of `entries()` for `for...of` iteration.
   *
   * @returns A `MapIterator<[K, V]>`.
   * @example
   * ```ts
   * const m = new Map<string, number>([["k", 99]]);
   * for (const [k, v] of m) {
   *   console.log(k, v);
   * }
   * ```
   */
  [Symbol.iterator](): MapIterator<[K, V]>;
}

/**
 * Global `Map` constructor (`globalThis.Map`).
 */
declare var Map: MapConstructor;

/**
 * Constructor for the global `WeakMap` collection (`globalThis.WeakMap`).
 */
interface WeakMapConstructor {
  /**
   * Prototype object shared by all `WeakMap` instances.
   */
  readonly prototype: WeakMap<WeakKey, any>;

  /**
   * Creates a `WeakMap`, optionally populated from an array of `[key, value]` pairs.
   *
   * @param entries Optional array of `[key, value]` pairs.
   * @returns A new `WeakMap<K, V>`.
   * @throws `TypeError` if any key is not a valid `WeakKey` (object or non-registered symbol) or if `entries` is invalid.
   * @example
   * ```ts
   * const keyObj = { id: 1 };
   * const metadata = new WeakMap<object, string>([[keyObj, "cached"]]);
   * console.log(metadata.get(keyObj) ?? "missing"); // "cached"
   * ```
   */
  new <K extends WeakKey = WeakKey, V = any>(
    entries?: readonly (readonly [K, V])[] | null,
  ): WeakMap<K, V>;

  /**
   * Creates a `WeakMap`, optionally populated from an iterable of `[key, value]` pairs.
   *
   * @param iterable Optional iterable of `[key, value]` pairs.
   * @returns A new `WeakMap<K, V>`.
   * @throws `TypeError` if any key is not a valid `WeakKey` (object or non-registered symbol) or if `iterable` is invalid.
   */
  new <K extends WeakKey = WeakKey, V = any>(
    iterable?: Iterable<readonly [K, V]> | null,
  ): WeakMap<K, V>;
}

/**
 * Key-value map holding `WeakKey` keys (objects or non-registered symbols) weakly so unreferenced
 * keys can be garbage-collected. Not iterable, and has no `size` property or `clear()` method.
 */
interface WeakMap<K extends WeakKey, V> {
  /**
   * Well-known string tag `"WeakMap"`.
   *
   * @example
   * ```ts
   * console.log(new WeakMap()[Symbol.toStringTag]); // "WeakMap"
   * ```
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Removes `key` and its associated value.
   *
   * @param key `WeakKey` to remove.
   * @returns `true` if `key` was present and removed, or `false` otherwise.
   * @example
   * ```ts
   * const obj = {};
   * const wm = new WeakMap<object, number>([[obj, 1]]);
   * console.log(wm.delete(obj), wm.has(obj)); // true, false
   * ```
   */
  delete(key: K): boolean;

  /**
   * Returns the value associated with `key`, or `undefined` if absent.
   *
   * @param key `WeakKey` to look up.
   * @returns `V | undefined`.
   * @example
   * ```ts
   * const obj = {};
   * const wm = new WeakMap<object, string>();
   * wm.set(obj, "label");
   * console.log(wm.get(obj) ?? "none"); // "label"
   * ```
   */
  get(key: K): V | undefined;

  /**
   * Determines whether `key` exists in the `WeakMap`.
   *
   * @param key `WeakKey` to check.
   * @returns `true` if `key` is present, or `false` otherwise.
   * @example
   * ```ts
   * const sym = Symbol("local");
   * const wm = new WeakMap<symbol, boolean>([[sym, true]]);
   * console.log(wm.has(sym)); // true
   * ```
   */
  has(key: K): boolean;

  /**
   * Sets `key` to `value` and returns `this` for chaining.
   *
   * @param key Object or non-registered symbol key.
   * @param value Value to store.
   * @returns The mutated `WeakMap` (`this`).
   * @throws `TypeError` if `key` is not an object or non-registered symbol.
   * @example
   * ```ts
   * const target = { name: "session" };
   * const wm = new WeakMap<object, number>().set(target, 42);
   * console.log(wm.get(target) ?? 0); // 42
   * ```
   */
  set(key: K, value: V): this;
}

/**
 * Global `WeakMap` constructor (`globalThis.WeakMap`).
 */
declare var WeakMap: WeakMapConstructor;

/**
 * Structural contract for set-like objects passed to `Set` methods
 * (`union()`, `intersection()`, `difference()`, `symmetricDifference()`,
 * `isSubsetOf()`, `isSupersetOf()`, and `isDisjointFrom()`).
 */
interface ReadonlySetLike<T> {
  /**
   * Total number of elements in the set-like collection.
   */
  readonly size: number;

  /**
   * Determines whether `value` is contained in the set-like collection.
   *
   * @param value Element to check for membership.
   * @returns `true` if `value` is present, or `false` otherwise.
   */
  has(value: T): boolean;

  /**
   * Returns an iterator yielding the elements of the set-like collection.
   *
   * @returns An `Iterator<T>` over the elements.
   */
  keys(): Iterator<T>;
}

/**
 * Constructor and static helpers for the global `Set` collection (`globalThis.Set`).
 */
interface SetConstructor {
  /**
   * Prototype object shared by all `Set` instances.
   */
  readonly prototype: Set<any>;

  /**
   * Returns the `Set` constructor itself.
   */
  readonly [Symbol.species]: SetConstructor;

  /**
   * Creates a `Set`, optionally populated from an array of initial values.
   *
   * @param values Optional array of initial values (or `null`/`undefined` for an empty set).
   * @returns A new `Set<T>`.
   * @throws `TypeError` if `values` is non-nullish and not iterable, or if called without `new`.
   */
  new <T = any>(values?: readonly T[] | null): Set<T>;

  /**
   * Creates a `Set`, optionally populated from an iterable of initial values.
   *
   * @param iterable Optional iterable of initial values (or `null`/`undefined` for an empty set).
   * @returns A new `Set<T>`.
   * @throws `TypeError` if `iterable` is non-nullish and not iterable, or if called without `new`.
   */
  new <T = any>(iterable?: Iterable<T> | null): Set<T>;
}

/**
 * Ordered collection of unique values using `SameValueZero` equality (`NaN` equals `NaN`,
 * `-0` equals `+0`), with set operations (`union`, `intersection`, `difference`,
 * `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`).
 *
 * @example
 * ```ts
 * const requiredPermissions = new Set(["read", "write"]);
 * const grantedPermissions = new Set(["read", "execute"]);
 *
 * const missing = requiredPermissions.difference(grantedPermissions);
 * const shared = requiredPermissions.intersection(grantedPermissions);
 * const combined = requiredPermissions.union(grantedPermissions);
 *
 * console.log(`Missing: ${[...missing].join(", ")}`); // "write"
 * console.log(`Shared: ${[...shared].join(", ")}`); // "read"
 * console.log(`Combined count: ${combined.size}`); // 3
 * console.log(`Disjoint: ${requiredPermissions.isDisjointFrom(grantedPermissions)}`); // false
 * ```
 */
interface Set<T> {
  /**
   * Number of unique elements currently stored in the set.
   */
  readonly size: number;

  /**
   * Well-known string tag evaluating to `"Set"`.
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Appends `value` if not already present and returns `this` for chaining.
   *
   * @param value Element to insert.
   * @returns The mutated `Set` (`this`).
   */
  add(value: T): this;

  /**
   * Removes all elements from the set.
   */
  clear(): void;

  /**
   * Removes `value` from the set.
   *
   * @param value Element to remove.
   * @returns `true` if the element existed and was removed, or `false` otherwise.
   */
  delete(value: T): boolean;

  /**
   * Returns a new `Set` containing elements present in `this` set that are absent from `other`.
   *
   * @param other Set-like collection whose elements are excluded.
   * @returns A new `Set<T>`.
   */
  difference<U>(other: ReadonlySetLike<U>): Set<T>;

  /**
   * Returns an iterator yielding `[value, value]` tuples in insertion order.
   *
   * @returns A `SetIterator<[T, T]>`.
   */
  entries(): SetIterator<[T, T]>;

  /**
   * Calls `callbackfn` once for each element in insertion order.
   *
   * @param callbackfn Callback invoked per element.
   * @param thisArg Value to use as `this` inside `callbackfn`.
   */
  forEach(callbackfn: (value: T, value2: T, set: Set<T>) => void, thisArg?: any): void;

  /**
   * Determines whether `value` is a member of the set.
   *
   * @param value Element to check.
   * @returns `true` if `value` is present, or `false` otherwise.
   */
  has(value: T): boolean;

  /**
   * Returns a new `Set` containing elements present in both `this` set and `other`.
   *
   * @param other Set-like collection to intersect with.
   * @returns A new `Set<T & U>`.
   */
  intersection<U>(other: ReadonlySetLike<U>): Set<T & U>;

  /**
   * Returns `true` if `this` set and `other` have no elements in common.
   *
   * @param other Set-like collection to compare against.
   * @returns `true` if disjoint, or `false` otherwise.
   */
  isDisjointFrom(other: ReadonlySetLike<unknown>): boolean;

  /**
   * Returns `true` if every element in `this` set is also in `other`.
   *
   * @param other Set-like collection to test as a superset.
   * @returns `true` if `this` is a subset of `other`, or `false` otherwise.
   */
  isSubsetOf(other: ReadonlySetLike<unknown>): boolean;

  /**
   * Returns `true` if every element in `other` is also in `this` set.
   *
   * @param other Set-like collection to test as a subset.
   * @returns `true` if `this` is a superset of `other`, or `false` otherwise.
   */
  isSupersetOf(other: ReadonlySetLike<unknown>): boolean;

  /**
   * Returns an iterator over all elements in insertion order (identical to `values()`).
   *
   * @returns A `SetIterator<T>`.
   */
  keys(): SetIterator<T>;

  /**
   * Returns a new `Set` containing elements that are in `this` set or `other`, but not both.
   *
   * @param other Set-like collection to compute the symmetric difference with.
   * @returns A new `Set<T | U>`.
   */
  symmetricDifference<U>(other: ReadonlySetLike<U>): Set<T | U>;

  /**
   * Returns a new `Set` containing all elements from `this` set and `other`.
   *
   * @param other Set-like collection to combine with.
   * @returns A new `Set<T | U>`.
   */
  union<U>(other: ReadonlySetLike<U>): Set<T | U>;

  /**
   * Returns an iterator over all elements in insertion order.
   *
   * @returns A `SetIterator<T>`.
   */
  values(): SetIterator<T>;

  /**
   * Returns an iterator over all elements in insertion order, enabling `for...of` and spread syntax.
   *
   * @returns A `SetIterator<T>`.
   */
  [Symbol.iterator](): SetIterator<T>;
}

/**
 * Global `Set` constructor (`globalThis.Set`).
 */
declare var Set: SetConstructor;

/**
 * Constructor for the global `WeakSet` collection (`globalThis.WeakSet`).
 */
interface WeakSetConstructor {
  /**
   * Prototype object shared by all `WeakSet` instances.
   */
  readonly prototype: WeakSet<WeakKey>;

  /**
   * Creates a `WeakSet`, optionally populated from an array of weak keys.
   *
   * @param values Optional array of objects or non-registered symbols to insert initially.
   * @returns A new `WeakSet<T>`.
   * @throws `TypeError` if any initial element is not a valid weak key, or if called without `new`.
   */
  new <T extends WeakKey = WeakKey>(values?: readonly T[] | null): WeakSet<T>;

  /**
   * Creates a `WeakSet`, optionally populated from an iterable of weak keys.
   *
   * @param iterable Optional iterable of objects or non-registered symbols to insert initially.
   * @returns A new `WeakSet<T>`.
   * @throws `TypeError` if any initial element is not a valid weak key, or if called without `new`.
   */
  new <T extends WeakKey = WeakKey>(iterable?: Iterable<T> | null): WeakSet<T>;
}

/**
 * Holds weak references to unique objects or non-registered symbols so membership does not
 * prevent garbage collection of the stored values.
 *
 * @example
 * ```ts
 * const visitedNodes = new WeakSet<object>();
 * const rootNode = { id: "root" };
 *
 * visitedNodes.add(rootNode);
 * console.log(visitedNodes.has(rootNode)); // true
 * visitedNodes.delete(rootNode);
 * console.log(visitedNodes.has(rootNode)); // false
 * ```
 */
interface WeakSet<T extends WeakKey> {
  /**
   * Well-known string tag evaluating to `"WeakSet"`.
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Adds `value` to the `WeakSet` and returns `this` for chaining.
   *
   * @param value Object or non-registered symbol to add.
   * @returns The mutated `WeakSet` (`this`).
   * @throws `TypeError` if `value` is not a valid weak key.
   */
  add(value: T): this;

  /**
   * Removes `value` from the `WeakSet`.
   *
   * @param value Object or non-registered symbol to remove.
   * @returns `true` if `value` was present, or `false` otherwise.
   */
  delete(value: T): boolean;

  /**
   * Determines whether `value` is present in the `WeakSet`.
   *
   * @param value Object or non-registered symbol to test.
   * @returns `true` if `value` is present, or `false` otherwise.
   */
  has(value: T): boolean;
}

/**
 * Global `WeakSet` constructor (`globalThis.WeakSet`).
 */
declare var WeakSet: WeakSetConstructor;

/**
 * Array of `[start, end]` tuples (or `undefined` for unmatched optional groups) representing
 * character index ranges for the full match and each capture group when the `d` (`hasIndices`)
 * flag is set.
 */
interface RegExpIndicesArray extends Array<[number, number] | undefined> {
  /**
   * Map of named capture group names to their `[start, end]` character index ranges.
   */
  groups?: { [key: string]: [number, number] };
}

/**
 * Match result array returned by `RegExp.prototype.exec()`, containing matched text,
 * capture groups, match `index`, original `input`, and optional `groups` / `indices`.
 */
interface RegExpExecArray extends Array<string> {
  /**
   * Object mapping named capture group names to matched substrings (when named groups are present).
   */
  groups?: { [key: string]: string };

  /**
   * Zero-based character index of the match in `input`.
   */
  index: number;

  /**
   * Start and end index pairs for the full match and each capture group when the `d` flag is enabled.
   */
  indices?: RegExpIndicesArray;

  /**
   * Original input string passed to `exec()`.
   */
  input: string;
}

/**
 * Compiled ECMAScript regular expression supporting flags `d`, `g`, `i`, `m`, `s`, `u`, `v`, and `y`,
 * named capture groups, lookbehind assertions, match indices, Unicode sets, and Unicode property
 * escapes (`\p{...}`, `\P{...}`).
 *
 * @example
 * ```ts
 * const lineRegex = /^(?<level>INFO|WARN|ERROR):\s+(?<message>.+)$/d;
 * const match = lineRegex.exec("ERROR: Connection refused");
 *
 * if (match !== null) {
 *   console.log(`Level: ${match.groups?.["level"] ?? "unknown"}`);
 *   console.log(`Message: ${match.groups?.["message"] ?? ""}`);
 *   console.log(`Message span: ${match.indices?.groups?.["message"]?.join("-") ?? "none"}`);
 * }
 * ```
 */
interface RegExp {
  /**
   * `true` if the `s` flag is enabled, allowing `.` to match line terminators.
   */
  readonly dotAll: boolean;

  /**
   * Canonical alphabetically sorted string of active flags (e.g., `"gim"`).
   */
  readonly flags: string;

  /**
   * `true` if the `g` flag is enabled.
   */
  readonly global: boolean;

  /**
   * `true` if the `d` flag is enabled, populating `.indices` on match results.
   */
  readonly hasIndices: boolean;

  /**
   * `true` if the `i` flag is enabled.
   */
  readonly ignoreCase: boolean;

  /**
   * Mutable index at which the next `exec()` or `test()` begins when `global` or `sticky` is `true`.
   */
  lastIndex: number;

  /**
   * `true` if the `m` flag is enabled (`^` and `$` match line boundaries).
   */
  readonly multiline: boolean;

  /**
   * Escaped pattern source string without delimiters or flags.
   */
  readonly source: string;

  /**
   * `true` if the `y` flag is enabled (matches only at `lastIndex`).
   */
  readonly sticky: boolean;

  /**
   * `true` if the `u` flag is enabled.
   */
  readonly unicode: boolean;

  /**
   * `true` if the `v` flag is enabled (Unicode sets mode).
   */
  readonly unicodeSets: boolean;

  /**
   * Searches `string` for a match.
   *
   * @param string Input string to search.
   * @returns A `RegExpExecArray` containing matched text, capture groups, `index`, `input`, and optional `groups`/`indices`, or `null` if no match is found.
   */
  exec(string: string): RegExpExecArray | null;

  /**
   * Tests whether the regular expression matches `string`.
   * Advances `lastIndex` when `global` or `sticky` is `true`.
   *
   * @param string Input string to test.
   * @returns `true` if a match exists, or `false` otherwise.
   */
  test(string: string): boolean;

  /**
   * Implements `String.prototype.match()`.
   *
   * @param string Input string to match against.
   * @returns A `RegExpMatchArray`, or `null` if no match is found.
   */
  [Symbol.match](string: string): RegExpMatchArray | null;

  /**
   * Implements `String.prototype.matchAll()`.
   *
   * @param string Input string to match against.
   * @returns An iterator of `RegExpExecArray` match results.
   * @throws `TypeError` if the `g` flag is not set.
   */
  [Symbol.matchAll](string: string): RegExpStringIterator<RegExpExecArray>;

  /**
   * Implements `String.prototype.replace()` with a replacement string.
   *
   * @param string Input string.
   * @param replaceValue Replacement string template.
   * @returns Resulting string after replacement.
   */
  [Symbol.replace](string: string, replaceValue: string): string;

  /**
   * Implements `String.prototype.replace()` with a replacer callback.
   *
   * @param string Input string.
   * @param replacer Function invoked to produce each replacement substring.
   * @returns Resulting string after replacement.
   */
  [Symbol.replace](string: string, replacer: (substring: string, ...args: any[]) => string): string;

  /**
   * Implements `String.prototype.search()`.
   *
   * @param string Input string to search.
   * @returns Zero-based index of the first match, or `-1` if not found.
   */
  [Symbol.search](string: string): number;

  /**
   * Implements `String.prototype.split()`.
   *
   * @param string Input string to split.
   * @param limit Optional maximum number of substrings to include.
   * @returns Array of split substrings.
   */
  [Symbol.split](string: string, limit?: number): string[];
}

/**
 * Constructor and static helpers for the global `RegExp` class (`globalThis.RegExp`).
 */
interface RegExpConstructor {
  /**
   * Prototype object shared by all `RegExp` instances.
   */
  readonly prototype: RegExp;

  /**
   * Compiles a pattern string or clones an existing `RegExp` with optional flags.
   *
   * @param pattern Regular expression pattern string or an existing `RegExp` to clone.
   * @param flags Combination of `"d"`, `"g"`, `"i"`, `"m"`, `"s"`, `"u"`, `"v"`, `"y"`.
   * @returns A compiled `RegExp` instance.
   * @throws `SyntaxError` if `pattern` or `flags` is invalid (such as combining `"u"` and `"v"`), or `TypeError` if `Symbol.match` or `flags` conversion fails.
   */
  new (pattern: RegExp | string, flags?: string): RegExp;

  /**
   * Compiles a pattern string or returns/clones an existing `RegExp` with optional flags.
   *
   * @param pattern Regular expression pattern string or an existing `RegExp`.
   * @param flags Combination of `"d"`, `"g"`, `"i"`, `"m"`, `"s"`, `"u"`, `"v"`, `"y"`.
   * @returns A compiled `RegExp` instance.
   * @throws `SyntaxError` if `pattern` or `flags` is invalid, or `TypeError` if conversion fails.
   */
  (pattern: RegExp | string, flags?: string): RegExp;

  /**
   * Escapes regex syntax characters in `str` for literal matching in `new RegExp(...)`.
   *
   * @param str Input string to escape.
   * @returns Escaped pattern string.
   * @throws `TypeError` if `str` is not a string.
   * @example
   * ```ts
   * const userInput = "price ($10.00)? [usd]";
   * const literalPattern = new RegExp(RegExp.escape(userInput), "i");
   *
   * console.log(literalPattern.test("Total Price ($10.00)? [USD]")); // true
   * ```
   */
  escape(str: string): string;
}

/**
 * Global `RegExp` constructor (`globalThis.RegExp`).
 */
declare var RegExp: RegExpConstructor;

/**
 * Step result returned by an iterator while yielding values (`done` is `false` or omitted).
 * Together with `IteratorReturnResult<TReturn>`, forms the `IteratorResult<T, TReturn>` union.
 *
 * @example
 * ```ts
 * const iter = [42].values();
 * const first: IteratorResult<number, undefined> = iter.next();
 * if (!first.done) {
 *   console.log(`Yielded: ${first.value}`); // "Yielded: 42"
 * }
 * ```
 */
interface IteratorYieldResult<TYield> {
  /**
   * `false` or omitted while the iterator is still yielding values.
   */
  done?: false;

  /**
   * The yielded value for this iteration step.
   */
  value: TYield;
}

/**
 * Step result returned by an iterator when it has completed (`done` is `true`).
 * Together with `IteratorYieldResult<TYield>`, forms the `IteratorResult<T, TReturn>` union.
 */
interface IteratorReturnResult<TReturn> {
  /**
   * `true` when the iterator has finished.
   */
  done: true;

  /**
   * The completion return value of the iterator.
   */
  value: TReturn;
}

/**
 * Core synchronous iterator protocol interface (`next()`, optional `return()` and `throw()`).
 */
interface Iterator<T, TReturn = any, TNext = any> {
  /**
   * Advances the iterator and returns the next `IteratorResult`.
   *
   * @param value Optional value passed into the iterator.
   * @returns An `IteratorResult<T, TReturn>` step object.
   */
  next(...[value]: [] | [TNext]): IteratorResult<T, TReturn>;

  /**
   * Finishes the iterator early with an optional completion `value`.
   *
   * @param value Optional return value.
   * @returns An `IteratorResult<T, TReturn>` with `done: true`.
   */
  return?(value?: TReturn): IteratorResult<T, TReturn>;

  /**
   * Injects an error into the iterator.
   *
   * @param e Error value to throw.
   * @returns An `IteratorResult<T, TReturn>` if handled by the iterator.
   */
  throw?(e?: any): IteratorResult<T, TReturn>;
}

/**
 * Built-in synchronous iterator object inheriting lazy pipeline helpers
 * (`map`, `filter`, `take`, `drop`, `flatMap`, `reduce`, `toArray`, `forEach`, `some`, `every`, `find`).
 */
interface IteratorObject<T, TReturn = unknown, TNext = unknown> extends Iterator<
  T,
  TReturn,
  TNext
> {
  /**
   * Well-known string tag `"Iterator"`.
   *
   * @example
   * ```ts
   * console.log(Iterator.from([1])[Symbol.toStringTag]); // "Iterator"
   * ```
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Returns a new lazy iterator that skips the first `count` elements and yields the rest.
   *
   * @param count Non-negative number of leading elements to skip.
   * @returns A new `IteratorObject<T, undefined, unknown>`.
   * @throws `RangeError` if `count < 0` or `NaN`.
   * @example
   * ```ts
   * console.log([10, 20, 30, 40].values().drop(2).toArray()); // [30, 40]
   * ```
   */
  drop(count: number): IteratorObject<T, undefined, unknown>;

  /**
   * Consumes the iterator and returns `true` if `predicate` returns truthy for every element
   * (short-circuits on `false`).
   *
   * @param predicate Test function invoked per yielded value.
   * @returns `true` if every element satisfies `predicate`, or `false` otherwise.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * console.log([2, 4, 6].values().every((n: number) => n % 2 === 0)); // true
   * ```
   */
  every(predicate: (value: T, index: number) => unknown): boolean;

  /**
   * Returns a new lazy iterator yielding only elements matching the type-guard `predicate`.
   *
   * @param predicate Type-guard filter function.
   * @returns A new `IteratorObject<S, undefined, unknown>`.
   * @throws `TypeError` if `predicate` is not callable.
   */
  filter<S extends T>(
    predicate: (value: T, index: number) => value is S,
  ): IteratorObject<S, undefined, unknown>;

  /**
   * Returns a new lazy iterator yielding only elements for which `predicate` returns truthy.
   *
   * @param predicate Filter function.
   * @returns A new `IteratorObject<T, undefined, unknown>`.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * const evens = [1, 2, 3, 4]
   *   .values()
   *   .filter((n: number) => n % 2 === 0)
   *   .toArray();
   * console.log(evens); // [2, 4]
   * ```
   */
  filter(predicate: (value: T, index: number) => unknown): IteratorObject<T, undefined, unknown>;

  /**
   * Consumes elements until the type-guard `predicate` returns truthy and returns that element.
   *
   * @param predicate Type-guard search predicate.
   * @returns Matching element `S`, or `undefined`.
   * @throws `TypeError` if `predicate` is not callable.
   */
  find<S extends T>(predicate: (value: T, index: number) => value is S): S | undefined;

  /**
   * Consumes elements until `predicate` returns truthy and returns that element (or `undefined`).
   *
   * @param predicate Search predicate.
   * @returns Matching element or `undefined`.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * const match = ["a", "bb", "ccc"].values().find((s: string) => s.length >= 2);
   * console.log(match ?? "none"); // "bb"
   * ```
   */
  find(predicate: (value: T, index: number) => unknown): T | undefined;

  /**
   * Returns a new lazy iterator that maps each element to an iterable/iterator and flattens one level.
   *
   * @param callback Function returning an iterable or iterator per element.
   * @returns A new `IteratorObject<U, undefined, unknown>`.
   * @throws `TypeError` if `callback` is not callable or returns a non-iterable/non-iterator.
   * @example
   * ```ts
   * const chars = ["hi", "ok"]
   *   .values()
   *   .flatMap((s: string) => s.split(""))
   *   .toArray();
   * console.log(chars); // ["h", "i", "o", "k"]
   * ```
   */
  flatMap<U>(
    callback: (
      value: T,
      index: number,
    ) => Iterator<U, unknown, undefined> | Iterable<U, unknown, undefined>,
  ): IteratorObject<U, undefined, unknown>;

  /**
   * Eagerly consumes the iterator, invoking `callbackfn` for each yielded element.
   *
   * @param callbackfn Callback invoked per element.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * let sum = 0;
   * [1, 2, 3].values().forEach((n: number) => {
   *   sum += n;
   * });
   * console.log(sum); // 6
   * ```
   */
  forEach(callbackfn: (value: T, index: number) => void): void;

  /**
   * Returns a new lazy iterator applying `callbackfn` to each yielded element.
   *
   * @param callbackfn Transformation function.
   * @returns A new `IteratorObject<U, undefined, unknown>`.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * const doubled = [1, 2, 3]
   *   .values()
   *   .map((n: number) => n * 2)
   *   .toArray();
   * console.log(doubled); // [2, 4, 6]
   * ```
   */
  map<U>(callbackfn: (value: T, index: number) => U): IteratorObject<U, undefined, unknown>;

  /**
   * Consumes the iterator and reduces all elements to a single value.
   *
   * @param callbackfn Accumulator function.
   * @returns Final accumulated value.
   * @throws `TypeError` if the iterator is empty or if `callbackfn` is not callable.
   */
  reduce(callbackfn: (previousValue: T, currentValue: T, currentIndex: number) => T): T;

  /**
   * Consumes the iterator and reduces all elements starting from `initialValue`.
   *
   * @param callbackfn Accumulator function.
   * @param initialValue Initial accumulator value.
   * @returns Final accumulated value.
   * @throws `TypeError` if `callbackfn` is not callable.
   */
  reduce(
    callbackfn: (previousValue: T, currentValue: T, currentIndex: number) => T,
    initialValue: T,
  ): T;

  /**
   * Consumes the iterator and reduces all elements into type `U`.
   *
   * @param callbackfn Accumulator function.
   * @param initialValue Initial accumulator value.
   * @returns Final accumulated value.
   * @throws `TypeError` if `callbackfn` is not callable.
   * @example
   * ```ts
   * const total = [5, 10, 15].values().reduce((acc: number, n: number) => acc + n, 0);
   * console.log(total); // 30
   * ```
   */
  reduce<U>(
    callbackfn: (previousValue: U, currentValue: T, currentIndex: number) => U,
    initialValue: U,
  ): U;

  /**
   * Consumes elements until `predicate` returns truthy (returning `true`), or returns `false` if exhausted.
   *
   * @param predicate Test function.
   * @returns `true` if any element satisfies `predicate`, or `false` otherwise.
   * @throws `TypeError` if `predicate` is not callable.
   * @example
   * ```ts
   * console.log([1, 3, 4].values().some((n: number) => n % 2 === 0)); // true
   * ```
   */
  some(predicate: (value: T, index: number) => unknown): boolean;

  /**
   * Returns a new lazy iterator yielding at most `limit` elements before closing.
   *
   * @param limit Non-negative maximum element count.
   * @returns A new `IteratorObject<T, undefined, unknown>`.
   * @throws `RangeError` if `limit < 0` or `NaN`.
   * @example
   * ```ts
   * console.log([1, 2, 3, 4, 5].values().take(3).toArray()); // [1, 2, 3]
   * ```
   */
  take(limit: number): IteratorObject<T, undefined, unknown>;

  /**
   * Consumes the remaining elements of the iterator into a new `Array`.
   *
   * @returns A new `T[]` containing all remaining elements.
   * @throws `unknown` When advancing the iterator throws.
   * @example
   * ```ts
   * const arr = new Set(["a", "b"]).values().toArray();
   * console.log(arr); // ["a", "b"]
   * ```
   */
  toArray(): T[];

  /**
   * Returns `this`, making every `IteratorObject` directly iterable in `for...of` loops.
   *
   * @returns This iterator object.
   * @example
   * ```ts
   * const iter = [10, 20].values();
   * console.log(iter[Symbol.iterator]() === iter); // true
   * ```
   */
  [Symbol.iterator](): IteratorObject<T, TReturn, TNext>;
}

/**
 * Constructor and static helpers for the global `Iterator` abstract base class (`globalThis.Iterator`).
 * Note: `Iterator.concat()` is declared in `stdlib/ambient/es2026.d.ts`.
 */
interface IteratorConstructor {
  /**
   * Prototype object shared by all built-in and subclassed `Iterator` instances.
   */
  readonly prototype: IteratorObject<any, any, any>;

  /**
   * Constructs a base iterator when invoked via `super()` from a subclass.
   *
   * @returns Derived iterator instance.
   * @throws `TypeError` if `new.target === Iterator`.
   * @example
   * ```ts
   * class RangeIterator extends Iterator<number> {
   *   #current: number;
   *   readonly #end: number;
   *
   *   constructor(start: number, end: number) {
   *     super();
   *     this.#current = start;
   *     this.#end = end;
   *   }
   *
   *   override next(): IteratorResult<number> {
   *     if (this.#current < this.#end) {
   *       const value = this.#current;
   *       this.#current += 1;
   *       return { value, done: false };
   *     }
   *     return { value: undefined, done: true };
   *   }
   * }
   *
   * console.log(new RangeIterator(1, 4).toArray()); // [1, 2, 3]
   * ```
   */
  new <T>(): IteratorObject<T, undefined, unknown>;

  /**
   * Wraps an iterable or raw iterator object into an `IteratorObject` instance so helper
   * methods (`map()`, `filter()`, `take()`, etc.) can be chained on it.
   *
   * @param value An iterable or iterator object.
   * @returns An `IteratorObject<T, undefined, unknown>` (returns `value` directly if it is already an `Iterator` instance).
   * @throws `TypeError` if `value` is neither iterable nor an iterator object.
   * @example
   * ```ts
   * const rawIter: Iterator<number> = {
   *   n: 0,
   *   next(): IteratorResult<number> {
   *     return this.n < 3 ? { value: this.n++, done: false } : { value: undefined, done: true };
   *   },
   * } as Iterator<number> & { n: number };
   *
   * console.log(
   *   Iterator.from(rawIter)
   *     .map((x: number) => x * 10)
   *     .toArray(),
   * ); // [0, 10, 20]
   * ```
   */
  from<T>(
    value: Iterator<T, any, any> | Iterable<T, any, any>,
  ): IteratorObject<T, undefined, unknown>;
}

/**
 * Global `Iterator` constructor (`globalThis.Iterator`).
 */
declare var Iterator: IteratorConstructor;

/**
 * Synchronous generator interface returned by `function*` declarations,
 * inheriting all `IteratorObject` helper methods.
 */
interface Generator<T = unknown, TReturn = any, TNext = any> extends IteratorObject<
  T,
  TReturn,
  TNext
> {
  /**
   * Resumes the generator, optionally passing `value` as the result of the suspended `yield`.
   *
   * @param value Optional value passed into the generator.
   * @returns An `IteratorResult<T, TReturn>`.
   * @throws `unknown` When the generator body throws an uncaught error.
   * @example
   * ```ts
   * function* accumulator(): Generator<number, number, number> {
   *   let total = 0;
   *   while (true) {
   *     const delta: number = yield total;
   *     total += delta;
   *   }
   * }
   *
   * const gen = accumulator();
   * console.log(gen.next().value); // 0
   * console.log(gen.next(5).value); // 5
   * ```
   */
  next(...[value]: [] | [TNext]): IteratorResult<T, TReturn>;

  /**
   * Terminates the generator with `value` and executes any active `finally` blocks.
   *
   * @param value Return value.
   * @returns An `IteratorResult<T, TReturn>` with `done: true`.
   * @throws `unknown` When a `finally` block throws.
   * @example
   * ```ts
   * function* seq(): Generator<number, string, unknown> {
   *   yield 1;
   *   return "done";
   * }
   *
   * const g = seq();
   * console.log(g.return("early")); // { value: "early", done: true }
   * ```
   */
  return(value: TReturn): IteratorResult<T, TReturn>;

  /**
   * Throws `e` at the generator's current `yield` point.
   *
   * @param e Error value to throw.
   * @returns An `IteratorResult<T, TReturn>` if handled by a `try/catch` inside the generator.
   * @throws `unknown` When `e` is uncaught inside the generator.
   * @example
   * ```ts
   * function* guarded(): Generator<string, void, unknown> {
   *   try {
   *     yield "step1";
   *   } catch (err: unknown) {
   *     yield `caught: ${err instanceof Error ? err.message : String(err)}`;
   *   }
   * }
   *
   * const g = guarded();
   * g.next();
   * console.log(g.throw(new Error("Abort")).value); // "caught: Abort"
   * ```
   */
  throw(e: any): IteratorResult<T, TReturn>;

  /**
   * Returns `this`, allowing `Generator` instances to be used in `for...of` and spread syntax.
   *
   * @returns This generator instance.
   * @example
   * ```ts
   * function* abc(): Generator<string, void, unknown> {
   *   yield "a";
   *   yield "b";
   * }
   *
   * console.log([...abc()]); // ["a", "b"]
   * ```
   */
  [Symbol.iterator](): Generator<T, TReturn, TNext>;
}

/**
 * Asynchronous generator interface returned by `async function*` declarations,
 * yielding `Promise<IteratorResult<T, TReturn>>` per step.
 */
interface AsyncGenerator<T = unknown, TReturn = any, TNext = any> extends AsyncIteratorObject<
  T,
  TReturn,
  TNext
> {
  /**
   * Resumes the async generator, optionally passing `value` as the result of the suspended `yield` expression.
   *
   * @param value Optional value passed into the generator.
   * @returns A `Promise<IteratorResult<T, TReturn>>`.
   * @throws `unknown` When the generator body throws or rejects.
   * @example
   * ```ts
   * async function* countAsync(max: number): AsyncGenerator<number, void, unknown> {
   *   for (let i = 1; i <= max; i += 1) {
   *     yield await Promise.resolve(i);
   *   }
   * }
   *
   * const gen = countAsync(2);
   * console.log((await gen.next()).value ?? 0); // 1
   * ```
   */
  next(...[value]: [] | [TNext]): Promise<IteratorResult<T, TReturn>>;

  /**
   * Finishes the async generator early as if a `return value` statement ran at the current
   * suspension point, executing any `finally` blocks.
   *
   * @param value Return value or `PromiseLike` resolving to the return value.
   * @returns A `Promise<IteratorResult<T, TReturn>>` with `done: true`.
   * @throws `unknown` When a `finally` block throws or rejects.
   * @example
   * ```ts
   * async function* stream(): AsyncGenerator<string, string, unknown> {
   *   try {
   *     yield "item";
   *     return "completed";
   *   } finally {
   *     console.log("Async cleanup");
   *   }
   * }
   *
   * const gen = stream();
   * await gen.next();
   * const end = await gen.return("stopped");
   * console.log(end.done, end.value); // true, "stopped"
   * ```
   */
  return(value: TReturn | PromiseLike<TReturn>): Promise<IteratorResult<T, TReturn>>;

  /**
   * Injects an error at the current `yield` suspension point inside the async generator.
   *
   * @param e Error or rejection reason to throw into the generator.
   * @returns A `Promise<IteratorResult<T, TReturn>>` if caught by the generator.
   * @throws `unknown` When `e` is uncaught inside the generator.
   * @example
   * ```ts
   * async function* resilient(): AsyncGenerator<string, void, unknown> {
   *   try {
   *     yield "ready";
   *   } catch (err: unknown) {
   *     yield `recovered: ${err instanceof Error ? err.message : String(err)}`;
   *   }
   * }
   *
   * const gen = resilient();
   * await gen.next();
   * const res = await gen.throw(new Error("Transient"));
   * console.log(res.value); // "recovered: Transient"
   * ```
   */
  throw(e: any): Promise<IteratorResult<T, TReturn>>;

  /**
   * Returns `this`, enabling `for await (const item of gen)`.
   *
   * @returns This async generator instance.
   * @example
   * ```ts
   * async function* pair(): AsyncGenerator<number, void, unknown> {
   *   yield 1;
   *   yield 2;
   * }
   *
   * for await (const n of pair()) {
   *   console.log(n);
   * }
   * ```
   */
  [Symbol.asyncIterator](): AsyncGenerator<T, TReturn, TNext>;
}
