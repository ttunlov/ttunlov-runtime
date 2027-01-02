/**
 * Core ECMAScript objects (`Object`, `Function`, `Symbol`, `Math`, `JSON`, `Date`).
 *
 * @module globalThis/es-objects
 * @category Globals
 */

// =============================================================================
// Object
// =============================================================================

/**
 * Describes the attributes of a data or accessor property on an object.
 */
interface PropertyDescriptor {
  /**
   * Whether the property can be deleted or its attributes modified.
   */
  configurable?: boolean;

  /**
   * Whether the property appears in `for...in`, `Object.keys()`, and
   * `Object.entries()`.
   */
  enumerable?: boolean;

  /**
   * The value associated with a data property.
   */
  value?: any;

  /**
   * Whether the value of a data property can be reassigned.
   */
  writable?: boolean;

  /**
   * Getter function invoked when reading an accessor property.
   *
   * @returns The computed property value.
   */
  get?(): any;

  /**
   * Setter function invoked when assigning to an accessor property.
   *
   * @param v The value being assigned to the property.
   */
  set?(v: any): void;
}

/**
 * Map of `PropertyKey` names (`string | number | symbol`) to
 * `PropertyDescriptor` definitions for `Object.create()` and
 * `Object.defineProperties()`.
 */
interface PropertyDescriptorMap {}

/**
 * Base prototype interface for all ECMAScript objects, providing property
 * inspection, prototype chain checks, and string/primitive conversion methods.
 */
interface Object {
  /**
   * Returns `true` if the object has `v` as an own property. Prefer
   * `Object.hasOwn(obj, key)` for objects that may have a `null` prototype.
   *
   * @param v Property key to test.
   * @returns `true` if `v` is an own property of `this`.
   */
  hasOwnProperty(v: PropertyKey): boolean;

  /**
   * Returns `true` if `this` appears anywhere in `v`'s prototype chain.
   *
   * @param v Object whose prototype chain is inspected.
   * @returns `true` if `this` is in `v`'s prototype chain.
   */
  isPrototypeOf(v: Object): boolean;

  /**
   * Returns `true` if `v` is an own enumerable property of `this`.
   *
   * @param v Property key to test.
   * @returns `true` if `v` is an own enumerable property of `this`.
   */
  propertyIsEnumerable(v: PropertyKey): boolean;

  /**
   * Calls `this.toString()` by default. Subclasses such as `Number` and `Date`
   * override it for locale-aware formatting.
   *
   * @returns Locale-formatted string representation of the object.
   */
  toLocaleString(): string;

  /**
   * Returns a string representation of the object (`"[object Type]"` by
   * default, customizable via `[Symbol.toStringTag]`).
   *
   * @returns String representation of the object.
   */
  toString(): string;

  /**
   * Returns the object itself (or the wrapped primitive in subclasses).
   *
   * @returns Primitive value of the object or the object itself.
   */
  valueOf(): Object;
}

/**
 * Root ECMAScript object constructor and utility namespace for inspecting,
 * copying, grouping, freezing, sealing, and defining properties on objects.
 *
 * @example
 * ```ts
 * const defaults = Object.freeze({ retries: 3, timeoutMs: 5000 });
 * const overrides = Object.fromEntries([["timeoutMs", 10000]]);
 * const merged = Object.assign({}, defaults, overrides);
 *
 * console.log(Object.isFrozen(defaults)); // true
 * console.log(Object.hasOwn(merged, "retries")); // true
 * console.log(Object.entries(merged)); // [["retries", 3], ["timeoutMs", 10000]]
 * ```
 */
interface ObjectConstructor {
  /**
   * The `Object.prototype` root prototype object.
   */
  readonly prototype: Object;

  /**
   * Converts `value` to an object, or creates a new empty plain object `{}`
   * when `value` is `null`, `undefined`, or omitted.
   *
   * @param value Optional value to wrap as an object.
   * @returns The resulting object.
   */
  new (value?: any): Object;

  /**
   * Converts `value` to an object, or creates a new empty plain object `{}`
   * when `value` is `null`, `undefined`, or omitted.
   *
   * @param value Optional value to wrap as an object.
   * @returns The resulting object.
   */
  (value?: any): any;

  /**
   * Copies all enumerable own string and symbol properties from `source` to
   * `target` and returns `target`.
   *
   * @param target Destination object.
   * @param source Source object whose enumerable own properties are copied.
   * @returns `target`.
   * @throws `TypeError` if `target` is `null`/`undefined` or a target property is non-writable.
   */
  assign<T extends {}, U>(target: T, source: U): T & U;

  /**
   * Copies all enumerable own string and symbol properties from `source1` and
   * `source2` to `target` in order and returns `target`.
   *
   * @param target Destination object.
   * @param source1 First source object.
   * @param source2 Second source object.
   * @returns `target`.
   * @throws `TypeError` if `target` is `null`/`undefined` or a target property is non-writable.
   */
  assign<T extends {}, U, V>(target: T, source1: U, source2: V): T & U & V;

  /**
   * Copies all enumerable own string and symbol properties from one or more
   * `sources` to `target` and returns `target`.
   *
   * @param target Destination object.
   * @param sources Source objects whose enumerable own properties are copied in order.
   * @returns `target`.
   * @throws `TypeError` if `target` is `null`/`undefined` or a target property is non-writable.
   */
  assign(target: object, ...sources: any[]): any;

  /**
   * Creates a new object with `o` as its prototype (`[[Prototype]]`) and
   * optionally defines own properties via `properties`.
   *
   * @param o Prototype object or `null` for a dictionary-style object without `Object.prototype`.
   * @param properties Optional map of property descriptors.
   * @returns The newly created object.
   * @throws `TypeError` if `o` is neither an object nor `null`.
   */
  create(o: object | null, properties?: PropertyDescriptorMap & ThisType<any>): any;

  /**
   * Defines or modifies multiple own properties on `o` using `properties`.
   *
   * @param o Target object to modify.
   * @param properties Map of property keys to property descriptors.
   * @returns The modified object `o`.
   * @throws `TypeError` if `o` is not an object or a descriptor conflicts with a non-configurable property.
   */
  defineProperties<T>(o: T, properties: PropertyDescriptorMap & ThisType<any>): T;

  /**
   * Defines or modifies a single own property `p` on `o`.
   *
   * @param o Target object to modify.
   * @param p Property key to define or update.
   * @param attributes Property descriptor attributes.
   * @returns The modified object `o`.
   * @throws `TypeError` if `o` is not an object or the property cannot be redefined.
   */
  defineProperty<T>(o: T, p: PropertyKey, attributes: PropertyDescriptor & ThisType<any>): T;

  /**
   * Returns an array of own enumerable string-keyed `[key, value]` pairs from
   * `o`.
   *
   * @param o Object or array-like value to inspect.
   * @returns Array of `[key, value]` tuples.
   */
  entries<T>(o: { [s: string]: T } | ArrayLike<T>): [string, T][];

  /**
   * Returns an array of own enumerable string-keyed `[key, value]` pairs from
   * `o`.
   *
   * @param o Object to inspect.
   * @returns Array of `[key, value]` tuples.
   */
  entries(o: {}): [string, any][];

  /**
   * Makes `o` non-extensible and marks all own properties non-configurable and
   * (for data properties) non-writable.
   *
   * @param f Function to freeze.
   * @returns The frozen function.
   */
  freeze<T extends Function>(f: T): T;

  /**
   * Makes `o` non-extensible and marks all own properties non-configurable and
   * (for data properties) non-writable.
   *
   * @param o Object to freeze.
   * @returns A `Readonly<T>` view of the frozen object.
   */
  freeze<T>(o: T): Readonly<T>;

  /**
   * Constructs a new plain object from an iterable of `[key, value]` pairs.
   *
   * @param entries Iterable of `[key, value]` pairs.
   * @returns A new plain object populated with the entries.
   */
  fromEntries<T = any>(entries: Iterable<readonly [PropertyKey, T]>): { [k: string]: T };

  /**
   * Constructs a new plain object from an iterable of `[key, value]` pairs.
   *
   * @param entries Iterable of `[key, value]` pairs.
   * @returns A new plain object populated with the entries.
   */
  fromEntries(entries: Iterable<readonly any[]>): any;

  /**
   * Returns the property descriptor for own property `p` on `o`, or
   * `undefined` if `p` does not exist directly on `o`.
   *
   * @param o Target object.
   * @param p Property key to inspect.
   * @returns The property descriptor, or `undefined` if not an own property.
   */
  getOwnPropertyDescriptor(o: any, p: PropertyKey): PropertyDescriptor | undefined;

  /**
   * Returns an object containing all own property descriptors (both string and
   * symbol keys) of `o`.
   *
   * @param o Target object.
   * @returns Map of all own property descriptors.
   */
  getOwnPropertyDescriptors<T>(o: T): { [P in keyof T]: TypedPropertyDescriptor<T[P]> } & {
    [x: string]: PropertyDescriptor;
  };

  /**
   * Returns an array of all own string-keyed property names on `o` (including
   * non-enumerable properties).
   *
   * @param o Target object.
   * @returns Array of own string property names.
   */
  getOwnPropertyNames(o: any): string[];

  /**
   * Returns an array of all own symbol-keyed properties on `o`.
   *
   * @param o Target object.
   * @returns Array of own symbol keys.
   */
  getOwnPropertySymbols(o: any): symbol[];

  /**
   * Returns the prototype (`[[Prototype]]`) of `o`.
   *
   * @param o Target object.
   * @returns Prototype object or `null`.
   */
  getPrototypeOf(o: any): any;

  /**
   * Groups elements from `items` into a null-prototype object whose properties
   * are arrays of elements sharing the key returned by
   * `keySelector(item, index)`.
   *
   * @param items Iterable collection of elements to group.
   * @param keySelector Callback returning the property key for each element.
   * @returns Null-prototype object mapping each group key to its array of elements.
   * @throws `TypeError` if `items` is not iterable or `keySelector` is not callable.
   *
   * @example
   * ```ts
   * interface Task {
   *   readonly id: number;
   *   readonly status: "open" | "closed";
   * }
   *
   * const tasks: readonly Task[] = [
   *   { id: 1, status: "open" },
   *   { id: 2, status: "closed" },
   *   { id: 3, status: "open" },
   * ];
   *
   * const grouped = Object.groupBy(tasks, (task) => task.status);
   * console.log(`Open tasks: ${grouped.open?.length ?? 0}`);
   * console.log(`Closed tasks: ${grouped.closed?.length ?? 0}`);
   * ```
   */
  groupBy<K extends PropertyKey, T>(
    items: Iterable<T>,
    keySelector: (value: T, index: number) => K,
  ): Partial<Record<K, T[]>>;

  /**
   * Returns `true` if `o` has `v` as an own property (works safely even on
   * `Object.create(null)` objects).
   *
   * @param o Target object.
   * @param v Property key to test.
   * @returns `true` if `v` is an own property of `o`.
   */
  hasOwn(o: object, v: PropertyKey): boolean;

  /**
   * Determines whether `value1` and `value2` are the same value using
   * SameValue semantics (`Object.is(NaN, NaN)` is `true`, and
   * `Object.is(+0, -0)` is `false`).
   *
   * @param value1 First value to compare.
   * @param value2 Second value to compare.
   * @returns `true` if `value1` and `value2` are the same value.
   */
  is(value1: any, value2: any): boolean;

  /**
   * Returns `true` if new properties can be added to `o`.
   *
   * @param o Target object.
   * @returns `true` if `o` is extensible.
   */
  isExtensible(o: any): boolean;

  /**
   * Returns `true` if `o` is frozen.
   *
   * @param o Target object.
   * @returns `true` if `o` is frozen.
   */
  isFrozen(o: any): boolean;

  /**
   * Returns `true` if `o` is sealed.
   *
   * @param o Target object.
   * @returns `true` if `o` is sealed.
   */
  isSealed(o: any): boolean;

  /**
   * Returns an array of `o`'s own enumerable string-keyed property names.
   *
   * @param o Target object.
   * @returns Array of own enumerable string property names.
   */
  keys(o: object): string[];

  /**
   * Prevents new properties from being added to `o`.
   *
   * @param o Target object.
   * @returns The non-extensible object `o`.
   */
  preventExtensions<T>(o: T): T;

  /**
   * Seals `o`, preventing new properties and marking all existing own
   * properties as non-configurable.
   *
   * @param o Target object.
   * @returns The sealed object `o`.
   */
  seal<T>(o: T): T;

  /**
   * Sets the prototype (`[[Prototype]]`) of `o` to `proto`.
   *
   * @param o Target object.
   * @param proto New prototype object or `null`.
   * @returns The modified object `o`.
   * @throws `TypeError` if `o` is non-extensible or `proto` would create a cyclic prototype chain.
   */
  setPrototypeOf(o: any, proto: object | null): any;

  /**
   * Returns an array of `o`'s own enumerable string-keyed property values.
   *
   * @param o Object or array-like value to inspect.
   * @returns Array of own enumerable string-keyed values.
   */
  values<T>(o: { [s: string]: T } | ArrayLike<T>): T[];

  /**
   * Returns an array of `o`'s own enumerable string-keyed property values.
   *
   * @param o Object to inspect.
   * @returns Array of own enumerable string-keyed values.
   */
  values(o: {}): any[];
}

/**
 * Root ECMAScript `Object` constructor and static utility namespace on
 * `globalThis`.
 */
declare var Object: ObjectConstructor;

// =============================================================================
// Function
// =============================================================================

/**
 * Base type and prototype (`globalThis.Function`) for all functions, arrow
 * functions, and methods, providing `apply()`, `bind()`, `call()`, `length`,
 * `name`, and `toString()`.
 *
 * Because `ttunlov` executes ahead-of-time compiled code with no runtime
 * parser, `new Function(...)` and `Function(...)` throw if invoked.
 */
interface Function {
  /**
   * Number of formal parameters declared by the function before the first
   * parameter with a default value or rest parameter (`...args`).
   *
   * @example
   * ```ts
   * function formatEntry(key: string, prefix = ""): string {
   *   return `${prefix}${key}`;
   * }
   *
   * console.log(formatEntry.length); // 1
   * ```
   */
  readonly length: number;

  /**
   * The function's declared identifier, inferred binding name, or
   * `"bound <name>"` for functions created via `bind()`.
   *
   * @example
   * ```ts
   * function computeTotal(a: number, b: number): number {
   *   return a + b;
   * }
   *
   * const boundCompute = computeTotal.bind(null, 10);
   * console.log(computeTotal.name, boundCompute.name); // "computeTotal", "bound computeTotal"
   * ```
   */
  readonly name: string;

  /**
   * Invokes the function with a specified `thisArg` value and arguments
   * supplied as an array or array-like tuple.
   *
   * @param thisArg Value to bind as `this` inside the call.
   * @param argArray Optional array or array-like tuple of arguments.
   * @returns The return value of the invoked function.
   * @throws `unknown` When the invoked function throws.
   *
   * @example
   * ```ts
   * interface Counter {
   *   readonly base: number;
   * }
   *
   * function addToBase(this: Counter, delta: number, multiplier: number): number {
   *   return (this.base + delta) * multiplier;
   * }
   *
   * const result = addToBase.apply({ base: 5 }, [3, 2]);
   * console.log(result); // 16
   * ```
   */
  apply(this: Function, thisArg: any, argArray?: any): any;

  /**
   * Returns a bound function with `this` fixed to `thisArg` and optional
   * leading arguments pre-applied.
   *
   * @param thisArg Value to bind as `this` for the returned function.
   * @param argArray Optional leading arguments to partially apply.
   * @returns A new bound function.
   *
   * @example
   * ```ts
   * function multiply(factor: number, value: number): number {
   *   return factor * value;
   * }
   *
   * const triple = multiply.bind(null, 3);
   * console.log(triple(7)); // 21
   * ```
   */
  bind(this: Function, thisArg: any, ...argArray: any[]): any;

  /**
   * Invokes the function with a specified `thisArg` value and individual
   * positional arguments.
   *
   * @param thisArg Value to bind as `this` inside the call.
   * @param argArray Arguments passed to the function.
   * @returns The return value of the invoked function.
   * @throws `unknown` When the invoked function throws.
   *
   * @example
   * ```ts
   * interface Logger {
   *   readonly tag: string;
   * }
   *
   * function formatLine(this: Logger, message: string): string {
   *   return `[${this.tag}] ${message}`;
   * }
   *
   * console.log(formatLine.call({ tag: "NET" }, "Connected")); // "[NET] Connected"
   * ```
   */
  call(this: Function, thisArg: any, ...argArray: any[]): any;

  /**
   * Returns a string representation of the function.
   *
   * @returns String representation of the function.
   *
   * @example
   * ```ts
   * function sample(): number {
   *   return 1;
   * }
   *
   * console.log(typeof sample.toString()); // "string"
   * ```
   */
  toString(): string;
}

/**
 * Constructor interface for `globalThis.Function`.
 *
 * Because `ttunlov` executes ahead-of-time compiled code with no runtime
 * parser, dynamic string compilation via `new Function(...)` or `Function(...)`
 * is not supported and throws if invoked.
 */
interface FunctionConstructor {
  /**
   * The `Function.prototype` base prototype for all functions.
   */
  readonly prototype: Function;

  /**
   * Runtime string compilation is not supported in `ttunlov`.
   *
   * @param args Parameter names and function body string.
   * @returns Never returns normally in `ttunlov`.
   * @throws `Error` Always, because runtime string compilation is disabled in `ttunlov`.
   */
  new (...args: string[]): Function;

  /**
   * Runtime string compilation is not supported in `ttunlov`.
   *
   * @param args Parameter names and function body string.
   * @returns Never returns normally in `ttunlov`.
   * @throws `Error` Always, because runtime string compilation is disabled in `ttunlov`.
   */
  (...args: string[]): Function;
}

/**
 * Ambient global `Function` constructor on `globalThis`.
 */
declare var Function: FunctionConstructor;

// =============================================================================
// Symbol
// =============================================================================

/**
 * Wrapper interface for primitive `symbol` values, exposing `description`,
 * `toString()`, `valueOf()`, `[Symbol.toPrimitive]()`, and
 * `[Symbol.toStringTag]`.
 */
interface Symbol {
  /**
   * Returns the description string passed to `Symbol(description)` or
   * `Symbol.for(key)`, or `undefined` if no description was given.
   */
  readonly description: string | undefined;

  /**
   * Evaluates to `"Symbol"`.
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Returns a descriptive string `"Symbol(<description>)"` (or `"Symbol()"`).
   *
   * @returns Descriptive string representation of the symbol.
   */
  toString(): string;

  /**
   * Returns the primitive `symbol` value.
   *
   * @returns The underlying primitive `symbol`.
   */
  valueOf(): symbol;

  /**
   * Returns the primitive `symbol` value.
   *
   * @param hint Primitive conversion hint.
   * @returns The underlying primitive `symbol`.
   */
  [Symbol.toPrimitive](hint: string): symbol;
}

/**
 * Primitive symbol factory, global registry (`Symbol.for()`,
 * `Symbol.keyFor()`), and well-known protocol symbols (including
 * `Symbol.dispose` and `Symbol.asyncDispose` for `using` / `await using`).
 *
 * @example
 * ```ts
 * class ScopedResource implements Disposable {
 *   readonly #name: string;
 *
 *   constructor(name: string) {
 *     this.#name = name;
 *   }
 *
 *   get [Symbol.toStringTag](): string {
 *     return "ScopedResource";
 *   }
 *
 *   [Symbol.dispose](): void {
 *     console.log(`Disposed ${this.#name}`);
 *   }
 * }
 *
 * {
 *   using res = new ScopedResource("temp-buffer");
 *   console.log(Object.prototype.toString.call(res)); // "[object ScopedResource]"
 * }
 *
 * const shared = Symbol.for("ttunlov.example.token");
 * console.log(Symbol.keyFor(shared)); // "ttunlov.example.token"
 * ```
 */
interface SymbolConstructor {
  /**
   * Well-known symbol for the `[Symbol.asyncDispose](): Promise<void>` method
   * invoked automatically at the end of an `await using` block.
   */
  readonly asyncDispose: unique symbol;

  /**
   * Well-known symbol for the `[Symbol.asyncIterator]()` method used by
   * `for await...of`.
   */
  readonly asyncIterator: unique symbol;

  /**
   * Well-known symbol for the `[Symbol.dispose](): void` method invoked
   * automatically at the end of a `using` block.
   */
  readonly dispose: unique symbol;

  /**
   * Well-known symbol for `[Symbol.hasInstance](instance)` used by the
   * `instanceof` operator.
   */
  readonly hasInstance: unique symbol;

  /**
   * Well-known symbol controlling whether an object is flattened by
   * `Array.prototype.concat()`.
   */
  readonly isConcatSpreadable: unique symbol;

  /**
   * Well-known symbol for `[Symbol.iterator]()` used by `for...of`, array
   * destructuring, and spread syntax.
   */
  readonly iterator: unique symbol;

  /**
   * Well-known symbol for `[Symbol.match](str)` used by
   * `String.prototype.match()` and to identify RegExp-like objects.
   */
  readonly match: unique symbol;

  /**
   * Well-known symbol for `[Symbol.matchAll](str)` used by
   * `String.prototype.matchAll()`.
   */
  readonly matchAll: unique symbol;

  /**
   * The `Symbol.prototype` prototype object.
   */
  readonly prototype: Symbol;

  /**
   * Well-known symbol for `[Symbol.replace](str, replaceValue)` used by
   * `String.prototype.replace()`.
   */
  readonly replace: unique symbol;

  /**
   * Well-known symbol for `[Symbol.search](str)` used by
   * `String.prototype.search()`.
   */
  readonly search: unique symbol;

  /**
   * Well-known symbol specifying the constructor function used when creating
   * derived objects from built-in methods.
   */
  readonly species: unique symbol;

  /**
   * Well-known symbol for `[Symbol.split](str, limit)` used by
   * `String.prototype.split()`.
   */
  readonly split: unique symbol;

  /**
   * Well-known symbol for `[Symbol.toPrimitive](hint)` (`"number"`,
   * `"string"`, or `"default"`), customizing object-to-primitive conversion.
   */
  readonly toPrimitive: unique symbol;

  /**
   * Well-known symbol defining the custom string tag returned by
   * `Object.prototype.toString()`.
   */
  readonly toStringTag: unique symbol;

  /**
   * Well-known symbol specifying property names excluded from `with` statement
   * bindings.
   */
  readonly unscopables: unique symbol;

  /**
   * Creates a new globally unique primitive `symbol` (not callable with `new`).
   *
   * @param description Optional description string or number for debugging.
   * @returns A new globally unique primitive `symbol`.
   * @throws `TypeError` if invoked with `new Symbol()`.
   */
  (description?: string | number): symbol;

  /**
   * Searches the global symbol registry for `key` and returns the existing
   * symbol if found, or creates and registers a new symbol for `key`.
   *
   * @param key Registry key string.
   * @returns The shared `symbol` registered under `key`.
   */
  for(key: string): symbol;

  /**
   * Returns the string key associated with `sym` in the global symbol
   * registry, or `undefined` if `sym` was not created via `Symbol.for()`.
   *
   * @param sym Symbol to look up in the global registry.
   * @returns The registered key string, or `undefined`.
   */
  keyFor(sym: symbol): string | undefined;
}

/**
 * Ambient global `Symbol` factory, global registry, and well-known symbol
 * namespace on `globalThis`.
 */
declare var Symbol: SymbolConstructor;

// =============================================================================
// Math
// =============================================================================

/**
 * Ambient global `Math` namespace on `globalThis` holding numeric constants,
 * trigonometric, logarithmic, exponential, rounding, bit-level, `f16round`,
 * and `sumPrecise` operations.
 */
interface Math {
  /**
   * Euler's number, the base of natural logarithms (≈ 2.718281828459045).
   *
   * @example
   * ```ts
   * console.log(Math.E);
   * ```
   */
  readonly E: number;

  /**
   * Natural logarithm of `10` (≈ 2.302585092994046).
   *
   * @example
   * ```ts
   * console.log(Math.LN10);
   * ```
   */
  readonly LN10: number;

  /**
   * Natural logarithm of `2` (≈ 0.6931471805599453).
   *
   * @example
   * ```ts
   * console.log(Math.LN2);
   * ```
   */
  readonly LN2: number;

  /**
   * Base-10 logarithm of `Math.E` (≈ 0.4342944819032518).
   *
   * @example
   * ```ts
   * console.log(Math.LOG10E);
   * ```
   */
  readonly LOG10E: number;

  /**
   * Base-2 logarithm of `Math.E` (≈ 1.4426950408889634).
   *
   * @example
   * ```ts
   * console.log(Math.LOG2E);
   * ```
   */
  readonly LOG2E: number;

  /**
   * Ratio of a circle's circumference to its diameter (≈ 3.141592653589793).
   *
   * @example
   * ```ts
   * const circumference = 2 * Math.PI * 10;
   * console.log(circumference);
   * ```
   */
  readonly PI: number;

  /**
   * Square root of `0.5` (≈ 0.7071067811865476).
   *
   * @example
   * ```ts
   * console.log(Math.SQRT1_2);
   * ```
   */
  readonly SQRT1_2: number;

  /**
   * Square root of `2` (≈ 1.4142135623730951).
   *
   * @example
   * ```ts
   * console.log(Math.SQRT2);
   * ```
   */
  readonly SQRT2: number;

  /**
   * Evaluates to `"Math"`.
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Returns the absolute value of `x`.
   *
   * @param x Numeric expression.
   * @returns Absolute value of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.abs(-42.5));
   * ```
   */
  abs(x: number): number;

  /**
   * Returns the arccosine of `x` in radians (`[0, pi]`), or `NaN` if `|x| > 1`.
   *
   * @param x Numeric expression in `[-1, 1]`.
   * @returns Arccosine in radians, or `NaN`.
   *
   * @example
   * ```ts
   * console.log(Math.acos(0.5));
   * ```
   */
  acos(x: number): number;

  /**
   * Returns the hyperbolic arccosine of `x`, or `NaN` if `x < 1`.
   *
   * @param x Numeric expression `>= 1`.
   * @returns Hyperbolic arccosine of `x`, or `NaN`.
   *
   * @example
   * ```ts
   * console.log(Math.acosh(2));
   * ```
   */
  acosh(x: number): number;

  /**
   * Returns the arcsine of `x` in radians (`[-pi/2, pi/2]`), or `NaN` if
   * `|x| > 1`.
   *
   * @param x Numeric expression in `[-1, 1]`.
   * @returns Arcsine in radians, or `NaN`.
   *
   * @example
   * ```ts
   * console.log(Math.asin(1));
   * ```
   */
  asin(x: number): number;

  /**
   * Returns the hyperbolic arcsine of `x`.
   *
   * @param x Numeric expression.
   * @returns Hyperbolic arcsine of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.asinh(1));
   * ```
   */
  asinh(x: number): number;

  /**
   * Returns the arctangent of `x` in radians (`[-pi/2, pi/2]`).
   *
   * @param x Numeric expression.
   * @returns Arctangent in radians.
   *
   * @example
   * ```ts
   * console.log(Math.atan(1));
   * ```
   */
  atan(x: number): number;

  /**
   * Returns the angle in radians between the positive X axis and the ray to
   * `(x, y)`.
   *
   * @param y Cartesian Y coordinate.
   * @param x Cartesian X coordinate.
   * @returns Angle in radians in `[-pi, pi]`.
   *
   * @example
   * ```ts
   * console.log(Math.atan2(1, 1));
   * ```
   */
  atan2(y: number, x: number): number;

  /**
   * Returns the hyperbolic arctangent of `x`, or `NaN` if `|x| > 1`.
   *
   * @param x Numeric expression in `[-1, 1]`.
   * @returns Hyperbolic arctangent of `x`, or `NaN`.
   *
   * @example
   * ```ts
   * console.log(Math.atanh(0.5));
   * ```
   */
  atanh(x: number): number;

  /**
   * Returns the cube root of `x`.
   *
   * @param x Numeric expression.
   * @returns Cube root of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.cbrt(27));
   * ```
   */
  cbrt(x: number): number;

  /**
   * Returns the smallest integer greater than or equal to `x`.
   *
   * @param x Numeric expression.
   * @returns Smallest integer `>= x`.
   *
   * @example
   * ```ts
   * console.log(Math.ceil(3.1));
   * ```
   */
  ceil(x: number): number;

  /**
   * Returns the count of leading zero bits in the 32-bit unsigned integer
   * representation of `x`.
   *
   * @param x Numeric expression converted to a 32-bit unsigned integer.
   * @returns Number of leading zero bits (`0..32`).
   *
   * @example
   * ```ts
   * console.log(Math.clz32(1));
   * ```
   */
  clz32(x: number): number;

  /**
   * Returns the cosine of `x` (in radians).
   *
   * @param x Angle in radians.
   * @returns Cosine of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.cos(Math.PI));
   * ```
   */
  cos(x: number): number;

  /**
   * Returns the hyperbolic cosine of `x`.
   *
   * @param x Numeric expression.
   * @returns Hyperbolic cosine of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.cosh(0));
   * ```
   */
  cosh(x: number): number;

  /**
   * Returns `e^x` (Euler's number raised to the power `x`).
   *
   * @param x Exponent.
   * @returns `e^x`.
   *
   * @example
   * ```ts
   * console.log(Math.exp(1));
   * ```
   */
  exp(x: number): number;

  /**
   * Returns `e^x - 1`, preserving precision for values of `x` near `0`.
   *
   * @param x Exponent.
   * @returns `e^x - 1`.
   *
   * @example
   * ```ts
   * console.log(Math.expm1(1e-9));
   * ```
   */
  expm1(x: number): number;

  /**
   * Rounds `x` to the nearest 16-bit half-precision float,
   * returned as a `number`.
   *
   * @param x Numeric expression.
   * @returns Nearest 16-bit half-precision float value as a `number`.
   *
   * @example
   * ```ts
   * console.log(Math.f16round(1.337));
   * ```
   */
  f16round(x: number): number;

  /**
   * Returns the largest integer less than or equal to `x`.
   *
   * @param x Numeric expression.
   * @returns Largest integer `<= x`.
   *
   * @example
   * ```ts
   * console.log(Math.floor(3.9));
   * ```
   */
  floor(x: number): number;

  /**
   * Rounds `x` to the nearest 32-bit single-precision floating-point value.
   *
   * @param x Numeric expression.
   * @returns Nearest 32-bit single-precision value as a `number`.
   *
   * @example
   * ```ts
   * console.log(Math.fround(1.337));
   * ```
   */
  fround(x: number): number;

  /**
   * Returns the square root of the sum of squares of `values`, avoiding
   * intermediate overflow/underflow.
   *
   * @param values Numeric expressions.
   * @returns Square root of the sum of squares.
   *
   * @example
   * ```ts
   * console.log(Math.hypot(3, 4));
   * ```
   */
  hypot(...values: number[]): number;

  /**
   * Returns the C-like 32-bit signed integer multiplication of `a` and `b`.
   *
   * @param a First 32-bit integer operand.
   * @param b Second 32-bit integer operand.
   * @returns 32-bit signed integer product.
   *
   * @example
   * ```ts
   * console.log(Math.imul(0xffffffff, 5));
   * ```
   */
  imul(a: number, b: number): number;

  /**
   * Returns the natural logarithm (`ln x`).
   *
   * @param x Numeric expression.
   * @returns Natural logarithm of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.log(Math.E));
   * ```
   */
  log(x: number): number;

  /**
   * Returns the base-10 logarithm of `x`.
   *
   * @param x Numeric expression.
   * @returns Base-10 logarithm of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.log10(1000));
   * ```
   */
  log10(x: number): number;

  /**
   * Returns `ln(1 + x)`, preserving precision for values of `x` near `0`.
   *
   * @param x Numeric expression.
   * @returns Natural logarithm of `1 + x`.
   *
   * @example
   * ```ts
   * console.log(Math.log1p(1e-9));
   * ```
   */
  log1p(x: number): number;

  /**
   * Returns the base-2 logarithm of `x`.
   *
   * @param x Numeric expression.
   * @returns Base-2 logarithm of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.log2(1024));
   * ```
   */
  log2(x: number): number;

  /**
   * Returns the largest of `values`, or `-Infinity` if no arguments are
   * passed.
   *
   * @param values Numeric expressions to compare.
   * @returns Largest value, or `-Infinity`.
   *
   * @example
   * ```ts
   * console.log(Math.max(10, 42, 7));
   * ```
   */
  max(...values: number[]): number;

  /**
   * Returns the smallest of `values`, or `Infinity` if no arguments are
   * passed.
   *
   * @param values Numeric expressions to compare.
   * @returns Smallest value, or `Infinity`.
   *
   * @example
   * ```ts
   * console.log(Math.min(10, 42, 7));
   * ```
   */
  min(...values: number[]): number;

  /**
   * Returns `x` raised to the power `y`.
   *
   * @param x Base numeric expression.
   * @param y Exponent numeric expression.
   * @returns `x` raised to the power `y`.
   *
   * @example
   * ```ts
   * console.log(Math.pow(2, 10));
   * ```
   */
  pow(x: number, y: number): number;

  /**
   * Returns a pseudo-random floating-point number in `[0, 1)`. For
   * cryptographic randomness, use `crypto.getRandomValues()`.
   *
   * @returns Pseudo-random number in `[0, 1)`.
   *
   * @example
   * ```ts
   * const dieRoll = Math.floor(Math.random() * 6) + 1;
   * console.log(dieRoll);
   * ```
   */
  random(): number;

  /**
   * Returns `x` rounded to the nearest integer (rounding half toward
   * `+Infinity`).
   *
   * @param x Numeric expression.
   * @returns Nearest integer to `x`.
   *
   * @example
   * ```ts
   * console.log(Math.round(2.5));
   * ```
   */
  round(x: number): number;

  /**
   * Returns `-1` for negative numbers, `1` for positive numbers, `0` / `-0`
   * for zero, or `NaN`.
   *
   * @param x Numeric expression.
   * @returns Sign of `x` (`-1`, `1`, `0`, `-0`, or `NaN`).
   *
   * @example
   * ```ts
   * console.log(Math.sign(-15), Math.sign(15));
   * ```
   */
  sign(x: number): number;

  /**
   * Returns the sine of `x` (in radians).
   *
   * @param x Angle in radians.
   * @returns Sine of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.sin(Math.PI / 2));
   * ```
   */
  sin(x: number): number;

  /**
   * Returns the hyperbolic sine of `x`.
   *
   * @param x Numeric expression.
   * @returns Hyperbolic sine of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.sinh(1));
   * ```
   */
  sinh(x: number): number;

  /**
   * Returns the positive square root of `x`, or `NaN` for `x < 0`.
   *
   * @param x Numeric expression.
   * @returns Positive square root of `x`, or `NaN`.
   *
   * @example
   * ```ts
   * console.log(Math.sqrt(144));
   * ```
   */
  sqrt(x: number): number;

  /**
   * Exact-rounded sum of `items`, avoiding catastrophic cancellation and
   * intermediate precision loss.
   *
   * @param items An iterable of `number` values.
   * @returns The sum rounded once to a `number`.
   * @throws `TypeError` if any yielded element is not a `number`.
   *
   * @example
   * ```ts
   * const values = [1e20, 0.1, -1e20, 0.2];
   * console.log(Math.sumPrecise(values));
   * ```
   */
  sumPrecise(items: Iterable<number>): number;

  /**
   * Returns the tangent of `x` (in radians).
   *
   * @param x Angle in radians.
   * @returns Tangent of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.tan(Math.PI / 4));
   * ```
   */
  tan(x: number): number;

  /**
   * Returns the hyperbolic tangent of `x`.
   *
   * @param x Numeric expression.
   * @returns Hyperbolic tangent of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.tanh(1));
   * ```
   */
  tanh(x: number): number;

  /**
   * Returns the integer part of `x` by discarding any fractional digits.
   *
   * @param x Numeric expression.
   * @returns Integer part of `x`.
   *
   * @example
   * ```ts
   * console.log(Math.trunc(-3.9));
   * ```
   */
  trunc(x: number): number;
}

/**
 * Ambient global `Math` namespace object on `globalThis`.
 */
declare var Math: Math;

// =============================================================================
// JSON
// =============================================================================

/**
 * Ambient ECMAScript `JSON` namespace on `globalThis` providing `JSON.parse()`
 * and `JSON.stringify()`.
 */
interface JSON {
  /**
   * Evaluates to `"JSON"`.
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Parses a JSON-formatted string into the corresponding JavaScript value.
   *
   * @param text The JSON string to parse.
   * @param reviver Optional transformation function invoked for each key-value pair from innermost values up to the root `""` key. Returning `undefined` omits the property from the result.
   * @returns The parsed JavaScript value.
   * @throws `SyntaxError` if `text` is not valid JSON.
   *
   * @example
   * ```ts
   * interface AppConfig {
   *   readonly port: number;
   *   readonly host: string;
   * }
   *
   * const raw = '{"port": 8080, "host": "127.0.0.1"}';
   * const parsed = JSON.parse(raw) as AppConfig;
   * console.log(`${parsed.host}:${parsed.port}`);
   *
   * const withDate = JSON.parse(
   *   '{"createdAt": "2026-06-10T12:00:00Z"}',
   *   (key: string, value: unknown) => {
   *     if (key === "createdAt" && typeof value === "string") {
   *       return Temporal.Instant.from(value);
   *     }
   *     return value;
   *   },
   * ) as { readonly createdAt: Temporal.Instant };
   *
   * console.log(withDate.createdAt.toString());
   * ```
   */
  parse(text: string, reviver?: (this: any, key: string, value: any) => any): any;

  /**
   * Serializes a JavaScript value into a JSON string using an optional
   * replacer function and indentation.
   *
   * @param value Value to serialize. Objects implementing `toJSON()` are converted via that method first.
   * @param replacer Optional filter function `(key, value) => unknown`.
   * @param space Optional indentation (`number` of spaces capped at `10`, or `string` prefix capped at `10` characters).
   * @returns The JSON string, or `undefined` at runtime when serializing a top-level `undefined`, function, or symbol.
   * @throws `TypeError` on circular object references or `BigInt` values without a custom `toJSON()` method.
   *
   * @example
   * ```ts
   * const record = {
   *   id: "usr_42",
   *   role: "admin",
   *   secretToken: "omit-me",
   * };
   *
   * const safeJSON = JSON.stringify(record, ["id", "role"], 2);
   * console.log(safeJSON ?? "unserializable");
   * ```
   */
  stringify(
    value: any,
    replacer?: (this: any, key: string, value: any) => any,
    space?: string | number,
  ): string;

  /**
   * Serializes a JavaScript value into a JSON string using an optional
   * property allowlist array and indentation.
   *
   * @param value Value to serialize. Objects implementing `toJSON()` are converted via that method first.
   * @param replacer Optional allowlist array of property names/indices, or `null`.
   * @param space Optional indentation (`number` of spaces capped at `10`, or `string` prefix capped at `10` characters).
   * @returns The JSON string, or `undefined` at runtime when serializing a top-level `undefined`, function, or symbol.
   * @throws `TypeError` on circular object references or `BigInt` values without a custom `toJSON()` method.
   */
  stringify(
    value: any,
    replacer?: readonly (number | string)[] | null,
    space?: string | number,
  ): string;

  /**
   * Serializes a JavaScript value into a JSON string using an optional
   * replacer function or allowlist array and indentation.
   *
   * @param value Value to serialize. Objects implementing `toJSON()` are converted via that method first.
   * @param replacer Optional filter function `(key, value) => unknown`, allowlist array of property names/indices, or `null`.
   * @param space Optional indentation (`number` of spaces capped at `10`, or `string` prefix capped at `10` characters).
   * @returns The JSON string, or `undefined` at runtime when serializing a top-level `undefined`, function, or symbol.
   * @throws `TypeError` on circular object references or `BigInt` values without a custom `toJSON()` method.
   */
  stringify(
    value: any,
    replacer?: ((this: any, key: string, value: any) => any) | readonly (number | string)[] | null,
    space?: string | number,
  ): string;
}

/**
 * Ambient global `JSON` namespace object on `globalThis`.
 */
declare var JSON: JSON;

// =============================================================================
// Date
// =============================================================================

/**
 * Ambient global `Date` instance representing milliseconds since the Unix
 * epoch (`1970-01-01T00:00:00.000Z`), with local and UTC calendar accessors
 * and mutators.
 */
interface Date {
  /**
   * Returns the day of the month (`1..31`) in local time.
   *
   * @returns Day of month (`1..31`) or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18).getDate()); // 18
   * ```
   */
  getDate(): number;

  /**
   * Returns the day of the week (`0` = Sunday through `6` = Saturday) in local
   * time.
   *
   * @returns Weekday index (`0..6`) or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18).getDay()); // 5 (Friday)
   * ```
   */
  getDay(): number;

  /**
   * Returns the 4-digit year in local time.
   *
   * @returns Full year or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18).getFullYear()); // 2026
   * ```
   */
  getFullYear(): number;

  /**
   * Returns the hour (`0..23`) in local time.
   *
   * @returns Hour (`0..23`) or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18, 14, 30).getHours()); // 14
   * ```
   */
  getHours(): number;

  /**
   * Returns the milliseconds (`0..999`) in local time.
   *
   * @returns Milliseconds (`0..999`) or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18, 14, 30, 0, 250).getMilliseconds()); // 250
   * ```
   */
  getMilliseconds(): number;

  /**
   * Returns the minutes (`0..59`) in local time.
   *
   * @returns Minutes (`0..59`) or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18, 14, 30).getMinutes()); // 30
   * ```
   */
  getMinutes(): number;

  /**
   * Returns the 0-based month (`0..11`) in local time.
   *
   * @returns Month index (`0..11`) or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18).getMonth()); // 11
   * ```
   */
  getMonth(): number;

  /**
   * Returns the seconds (`0..59`) in local time.
   *
   * @returns Seconds (`0..59`) or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18, 14, 30, 45).getSeconds()); // 45
   * ```
   */
  getSeconds(): number;

  /**
   * Returns the number of milliseconds since `1970-01-01T00:00:00.000Z`, or
   * `NaN` for an Invalid Date.
   *
   * @returns Epoch milliseconds or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("1970-01-01T00:00:01.000Z").getTime()); // 1000
   * ```
   */
  getTime(): number;

  /**
   * Returns the difference, in minutes, between UTC and local time
   * (`UTC - local`).
   *
   * @returns Offset in minutes or `NaN`.
   *
   * @example
   * ```ts
   * console.log(`Timezone offset (min): ${new Date().getTimezoneOffset()}`);
   * ```
   */
  getTimezoneOffset(): number;

  /**
   * Returns the day of the month (`1..31`) in UTC.
   *
   * @returns UTC day of month or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:00Z").getUTCDate()); // 18
   * ```
   */
  getUTCDate(): number;

  /**
   * Returns the day of the week (`0..6`) in UTC.
   *
   * @returns UTC weekday index or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:00Z").getUTCDay()); // 5
   * ```
   */
  getUTCDay(): number;

  /**
   * Returns the 4-digit year in UTC.
   *
   * @returns UTC full year or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:00Z").getUTCFullYear()); // 2026
   * ```
   */
  getUTCFullYear(): number;

  /**
   * Returns the hour (`0..23`) in UTC.
   *
   * @returns UTC hour or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:00Z").getUTCHours()); // 23
   * ```
   */
  getUTCHours(): number;

  /**
   * Returns the milliseconds (`0..999`) in UTC.
   *
   * @returns UTC milliseconds or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:00.500Z").getUTCMilliseconds()); // 500
   * ```
   */
  getUTCMilliseconds(): number;

  /**
   * Returns the minutes (`0..59`) in UTC.
   *
   * @returns UTC minutes or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:00Z").getUTCMinutes()); // 30
   * ```
   */
  getUTCMinutes(): number;

  /**
   * Returns the 0-based month (`0..11`) in UTC.
   *
   * @returns UTC month index or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:00Z").getUTCMonth()); // 11
   * ```
   */
  getUTCMonth(): number;

  /**
   * Returns the seconds (`0..59`) in UTC.
   *
   * @returns UTC seconds or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T23:30:15Z").getUTCSeconds()); // 15
   * ```
   */
  getUTCSeconds(): number;

  /**
   * Sets the local day of the month and returns the updated epoch
   * milliseconds.
   *
   * @param date Day of month (rolls over if outside the month's range).
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date(2026, 0, 15);
   * d.setDate(20);
   * console.log(d.getDate()); // 20
   * ```
   */
  setDate(date: number): number;

  /**
   * Sets the local full year (and optionally month and day) and returns
   * updated epoch milliseconds.
   *
   * @param year Full year.
   * @param month Optional 0-based month.
   * @param date Optional day of month.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date(2026, 0, 1);
   * d.setFullYear(2027, 5, 10);
   * console.log(d.getFullYear(), d.getMonth(), d.getDate()); // 2027, 5, 10
   * ```
   */
  setFullYear(year: number, month?: number, date?: number): number;

  /**
   * Sets the local hours (and optionally minutes, seconds, milliseconds).
   *
   * @param hours Hour (`0..23`).
   * @param min Optional minutes.
   * @param sec Optional seconds.
   * @param ms Optional milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date(2026, 0, 1);
   * d.setHours(9, 15, 0, 0);
   * console.log(d.getHours(), d.getMinutes()); // 9, 15
   * ```
   */
  setHours(hours: number, min?: number, sec?: number, ms?: number): number;

  /**
   * Sets the local milliseconds.
   *
   * @param ms Milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date(0);
   * d.setMilliseconds(123);
   * console.log(d.getUTCMilliseconds()); // 123
   * ```
   */
  setMilliseconds(ms: number): number;

  /**
   * Sets the local minutes (and optionally seconds and milliseconds).
   *
   * @param min Minutes.
   * @param sec Optional seconds.
   * @param ms Optional milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date(2026, 0, 1, 10, 0);
   * d.setMinutes(45);
   * console.log(d.getMinutes()); // 45
   * ```
   */
  setMinutes(min: number, sec?: number, ms?: number): number;

  /**
   * Sets the local 0-based month (and optionally day of month).
   *
   * @param month 0-based month.
   * @param date Optional day of month.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date(2026, 0, 1);
   * d.setMonth(6, 4);
   * console.log(d.getMonth(), d.getDate()); // 6, 4
   * ```
   */
  setMonth(month: number, date?: number): number;

  /**
   * Sets the local seconds (and optionally milliseconds).
   *
   * @param sec Seconds.
   * @param ms Optional milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date(2026, 0, 1, 0, 0, 0);
   * d.setSeconds(30, 500);
   * console.log(d.getSeconds(), d.getMilliseconds()); // 30, 500
   * ```
   */
  setSeconds(sec: number, ms?: number): number;

  /**
   * Sets the `Date` to `time` milliseconds since the Unix epoch.
   *
   * @param time Epoch milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date();
   * d.setTime(0);
   * console.log(d.toISOString()); // "1970-01-01T00:00:00.000Z"
   * ```
   */
  setTime(time: number): number;

  /**
   * Sets the UTC day of the month.
   *
   * @param date Day of month.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date("2026-01-01T00:00:00Z");
   * d.setUTCDate(15);
   * console.log(d.toISOString()); // "2026-01-15T00:00:00.000Z"
   * ```
   */
  setUTCDate(date: number): number;

  /**
   * Sets the UTC full year (and optionally month and day).
   *
   * @param year Full year.
   * @param month Optional 0-based month.
   * @param date Optional day of month.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date("2026-01-01T00:00:00Z");
   * d.setUTCFullYear(2030);
   * console.log(d.getUTCFullYear()); // 2030
   * ```
   */
  setUTCFullYear(year: number, month?: number, date?: number): number;

  /**
   * Sets the UTC hours (and optionally minutes, seconds, milliseconds).
   *
   * @param hours UTC hour.
   * @param min Optional minutes.
   * @param sec Optional seconds.
   * @param ms Optional milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date("2026-01-01T00:00:00Z");
   * d.setUTCHours(18, 30);
   * console.log(d.toISOString()); // "2026-01-01T18:30:00.000Z"
   * ```
   */
  setUTCHours(hours: number, min?: number, sec?: number, ms?: number): number;

  /**
   * Sets the UTC milliseconds.
   *
   * @param ms Milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date("2026-01-01T00:00:00Z");
   * d.setUTCMilliseconds(750);
   * console.log(d.getUTCMilliseconds()); // 750
   * ```
   */
  setUTCMilliseconds(ms: number): number;

  /**
   * Sets the UTC minutes (and optionally seconds and milliseconds).
   *
   * @param min Minutes.
   * @param sec Optional seconds.
   * @param ms Optional milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date("2026-01-01T00:00:00Z");
   * d.setUTCMinutes(25);
   * console.log(d.getUTCMinutes()); // 25
   * ```
   */
  setUTCMinutes(min: number, sec?: number, ms?: number): number;

  /**
   * Sets the UTC 0-based month (and optionally day of month).
   *
   * @param month 0-based month.
   * @param date Optional day of month.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date("2026-01-01T00:00:00Z");
   * d.setUTCMonth(11, 25);
   * console.log(d.toISOString()); // "2026-12-25T00:00:00.000Z"
   * ```
   */
  setUTCMonth(month: number, date?: number): number;

  /**
   * Sets the UTC seconds (and optionally milliseconds).
   *
   * @param sec Seconds.
   * @param ms Optional milliseconds.
   * @returns Updated epoch milliseconds.
   *
   * @example
   * ```ts
   * const d = new Date("2026-01-01T00:00:00Z");
   * d.setUTCSeconds(42);
   * console.log(d.getUTCSeconds()); // 42
   * ```
   */
  setUTCSeconds(sec: number, ms?: number): number;

  /**
   * Returns the date portion in local time as a human-readable English string.
   *
   * @returns Formatted date string.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18).toDateString());
   * ```
   */
  toDateString(): string;

  /**
   * Returns an extended UTC date-time string
   * (`YYYY-MM-DDTHH:mm:ss.sssZ`).
   *
   * @returns Extended UTC date-time string.
   * @throws `RangeError` if the `Date` is an Invalid Date (`NaN`).
   *
   * @example
   * ```ts
   * console.log(new Date(0).toISOString()); // "1970-01-01T00:00:00.000Z"
   * ```
   */
  toISOString(): string;

  /**
   * Serializes the `Date` via `toISOString()` (or returns `null` at runtime if
   * Invalid Date) for `JSON.stringify()`.
   *
   * @param key Optional property key passed by `JSON.stringify()`.
   * @returns ISO string (or `null` at runtime if Invalid Date).
   *
   * @example
   * ```ts
   * console.log(JSON.stringify({ createdAt: new Date(0) }));
   * // {"createdAt":"1970-01-01T00:00:00.000Z"}
   * ```
   */
  toJSON(key?: any): string;

  /**
   * Formats the date portion according to the given locale and
   * `Intl.DateTimeFormatOptions`.
   *
   * @param locales Optional locale tag(s).
   * @param options Optional `Intl.DateTimeFormatOptions`.
   * @returns Locale-formatted date string.
   * @throws `RangeError` if `locales` or `options` are invalid.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T00:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC" }));
   * ```
   */
  toLocaleDateString(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): string;

  /**
   * Formats both date and time according to the given locale and
   * `Intl.DateTimeFormatOptions`.
   *
   * @param locales Optional locale tag(s).
   * @param options Optional `Intl.DateTimeFormatOptions`.
   * @returns Locale-formatted date/time string.
   * @throws `RangeError` if `locales` or `options` are invalid.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T12:00:00Z").toLocaleString("en-US", { timeZone: "UTC" }));
   * ```
   */
  toLocaleString(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): string;

  /**
   * Formats the time portion according to the given locale and
   * `Intl.DateTimeFormatOptions`.
   *
   * @param locales Optional locale tag(s).
   * @param options Optional `Intl.DateTimeFormatOptions`.
   * @returns Locale-formatted time string.
   * @throws `RangeError` if `locales` or `options` are invalid.
   *
   * @example
   * ```ts
   * console.log(new Date("2026-12-18T12:30:00Z").toLocaleTimeString("en-US", { timeZone: "UTC" }));
   * ```
   */
  toLocaleTimeString(locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): string;

  /**
   * Returns a full local-time string representation of the `Date`.
   *
   * @returns Formatted date/time string.
   *
   * @example
   * ```ts
   * console.log(new Date(0).toString());
   * ```
   */
  toString(): string;

  /**
   * Returns the time portion in local time.
   *
   * @returns Formatted time string.
   *
   * @example
   * ```ts
   * console.log(new Date(2026, 11, 18, 12, 0, 0).toTimeString());
   * ```
   */
  toTimeString(): string;

  /**
   * Returns an HTTP-date UTC string (e.g.
   * `"Thu, 01 Jan 1970 00:00:00 GMT"`).
   *
   * @returns UTC date string.
   *
   * @example
   * ```ts
   * console.log(new Date(0).toUTCString()); // "Thu, 01 Jan 1970 00:00:00 GMT"
   * ```
   */
  toUTCString(): string;

  /**
   * Returns the primitive numeric epoch milliseconds (equivalent to
   * `getTime()`).
   *
   * @returns Epoch milliseconds or `NaN`.
   *
   * @example
   * ```ts
   * console.log(new Date(1000).valueOf()); // 1000
   * ```
   */
  valueOf(): number;

  /**
   * Converts the `Date` to a primitive string when the hint is `"default"` or
   * `"string"`.
   *
   * @param hint Conversion hint (`"default"` or `"string"`).
   * @returns String representation of the `Date`.
   * @throws `TypeError` if `hint` is not `"string"`, `"number"`, or `"default"`.
   */
  [Symbol.toPrimitive](hint: "default" | "string"): string;

  /**
   * Converts the `Date` to a primitive numeric epoch millisecond count when
   * the hint is `"number"`.
   *
   * @param hint Conversion hint (`"number"`).
   * @returns Epoch milliseconds or `NaN`.
   * @throws `TypeError` if `hint` is not `"string"`, `"number"`, or `"default"`.
   *
   * @example
   * ```ts
   * const d = new Date(500);
   * console.log(d[Symbol.toPrimitive]("number")); // 500
   * ```
   */
  [Symbol.toPrimitive](hint: "number"): number;

  /**
   * Converts the `Date` to a primitive string (for `"string"` or `"default"`
   * hint) or number (for `"number"` hint).
   *
   * @param hint Conversion hint (`"string"`, `"number"`, or `"default"`).
   * @returns `string` or `number`.
   * @throws `TypeError` if `hint` is not `"string"`, `"number"`, or `"default"`.
   */
  [Symbol.toPrimitive](hint: string): string | number;
}

/**
 * Constructor interface for `globalThis.Date` representing millisecond-precision
 * instants and calendar date/time helpers.
 *
 * @example
 * ```ts
 * const now = new Date();
 * const epoch = new Date(0);
 * const custom = new Date(Date.UTC(2026, 11, 18, 12, 0, 0));
 * console.log(now.getFullYear(), epoch.toISOString(), custom.toISOString());
 * ```
 */
interface DateConstructor {
  /**
   * The `Date.prototype` prototype object.
   */
  readonly prototype: Date;

  /**
   * Creates a `Date` representing the current time.
   *
   * @returns A new `Date` instance for the current timestamp.
   */
  new (): Date;

  /**
   * Creates a `Date` from an epoch millisecond count, date string, or another
   * `Date`. Invalid inputs produce an Invalid Date whose `getTime()` is `NaN`.
   *
   * @param value Milliseconds since epoch, ISO/date string, or another `Date`.
   * @returns A new `Date` instance.
   */
  new (value: number | string | Date): Date;

  /**
   * Creates a `Date` from local calendar components (where `monthIndex` is
   * 0-based: `0` = January). Invalid inputs produce an Invalid Date whose
   * `getTime()` is `NaN`.
   *
   * @param year Full year (values `0..99` map to `1900..1999`).
   * @param monthIndex 0-based month (`0..11`).
   * @param date Optional day of month (`1..31`).
   * @param hours Optional local hour (`0..23`).
   * @param minutes Optional local minutes (`0..59`).
   * @param seconds Optional local seconds (`0..59`).
   * @param ms Optional local milliseconds (`0..999`).
   * @returns A new `Date` instance.
   */
  new (
    year: number,
    monthIndex: number,
    date?: number,
    hours?: number,
    minutes?: number,
    seconds?: number,
    ms?: number,
  ): Date;

  /**
   * Calling `Date()` without `new` returns a string representation of the
   * current date and time.
   *
   * @returns Current date/time string.
   */
  (): string;

  /**
   * Returns the current timestamp in milliseconds elapsed since
   * `1970-01-01T00:00:00.000Z`.
   *
   * @returns Epoch milliseconds as `number`.
   *
   * @example
   * ```ts
   * const startMs = Date.now();
   * console.log(`Epoch ms: ${startMs}`);
   * ```
   */
  now(): number;

  /**
   * Parses a date string and returns milliseconds since epoch, or `NaN` if
   * unparseable.
   *
   * @param s Date/time string (extended `YYYY-MM-DDTHH:mm:ss.sssZ` format recommended).
   * @returns Epoch milliseconds or `NaN`.
   *
   * @example
   * ```ts
   * const ts = Date.parse("2026-12-18T00:00:00Z");
   * console.log(Number.isNaN(ts), ts); // false, 1797552000000
   * ```
   */
  parse(s: string): number;

  /**
   * Computes epoch milliseconds for the given UTC calendar components
   * (`monthIndex` is 0-based).
   *
   * @param year Full year (values `0..99` map to `1900..1999`).
   * @param monthIndex Optional 0-based month (`0..11`).
   * @param date Optional day of month (`1..31`).
   * @param hours Optional UTC hour (`0..23`).
   * @param minutes Optional UTC minutes (`0..59`).
   * @param seconds Optional UTC seconds (`0..59`).
   * @param ms Optional UTC milliseconds (`0..999`).
   * @returns Epoch milliseconds or `NaN`.
   *
   * @example
   * ```ts
   * const utcMs = Date.UTC(2026, 0, 1, 0, 0, 0);
   * console.log(new Date(utcMs).toISOString()); // "2026-01-01T00:00:00.000Z"
   * ```
   */
  UTC(
    year: number,
    monthIndex?: number,
    date?: number,
    hours?: number,
    minutes?: number,
    seconds?: number,
    ms?: number,
  ): number;
}

/**
 * Ambient global `Date` constructor on `globalThis`.
 */
declare var Date: DateConstructor;
