/**
 * `globalThis/es-primitives`: Global constants, URI and numeric helpers, and primitive wrappers (`Boolean`, `Number`, `BigInt`, `String`).
 */

// ---------------------------------------------------------------------------
// Global Value Properties
// ---------------------------------------------------------------------------

/**
 * Positive IEEE 754 infinity (`Number.POSITIVE_INFINITY`). `-Infinity` is
 * `Number.NEGATIVE_INFINITY`. Returned by dividing any positive finite number
 * by `0`, and greater than all finite numbers.
 *
 * @example
 * ```ts
 * const maxLatencyMs = Infinity;
 * const measuredMs = 42;
 *
 * console.log(measuredMs < maxLatencyMs); // true
 * console.log(Number.isFinite(Infinity)); // false
 * console.log(1 / 0 === Infinity); // true
 * ```
 */
declare var Infinity: number;

/**
 * IEEE 754 Not-a-Number (`Number.NaN`), returned when a numeric operation has
 * no defined result (e.g. `0 / 0`, `Math.sqrt(-1)`, `Number("not-a-number")`).
 * Never equal to itself (`NaN !== NaN`). Use `Number.isNaN()` to test without
 * coercion.
 *
 * @example
 * ```ts
 * const parsed = Number("invalid");
 *
 * console.log(Number.isNaN(parsed)); // true
 * console.log(Object.is(parsed, NaN)); // true
 * console.log(parsed === NaN); // false
 * ```
 */
declare var NaN: number;

/**
 * Global `undefined`: primitive value for an uninitialized variable, omitted
 * optional argument, missing property, or function without an explicit return
 * value.
 *
 * Note: `undefined` is a built-in TypeScript global identifier and cannot be
 * redeclared with `declare var undefined` (`TS2397`).
 *
 * @example
 * ```ts
 * const items: readonly string[] = ["alpha", "beta"];
 * const third: string | undefined = items[2];
 *
 * if (third === undefined) {
 *   console.log("Index 2 is absent");
 * }
 * ```
 */

// ---------------------------------------------------------------------------
// Global Functions
// ---------------------------------------------------------------------------

/**
 * Decodes a complete URI produced by `encodeURI()`, preserving percent-encoded
 * reserved delimiters (`%3B`, `%2F`, `%3F`, etc.).
 *
 * @param encodedURI Complete encoded URI string.
 * @returns Decoded URI string.
 * @throws `URIError` if `encodedURI` contains malformed percent-encoding or invalid UTF-8 byte sequences.
 * @example
 * ```ts
 * const decoded = decodeURI("https://example.com/hello%20world?q=1");
 * console.log(decoded); // "https://example.com/hello world?q=1"
 * ```
 */
declare function decodeURI(encodedURI: string): string;

/**
 * Decodes a URI component previously created by `encodeURIComponent()`.
 *
 * @param encodedURIComponent Encoded URI component string.
 * @returns Decoded string.
 * @throws `URIError` if `encodedURIComponent` contains malformed percent-encoding or invalid UTF-8 byte sequences.
 * @example
 * ```ts
 * const value = decodeURIComponent("a%26b%3Dc");
 * console.log(value); // "a&b=c"
 * ```
 */
declare function decodeURIComponent(encodedURIComponent: string): string;

/**
 * Encodes a complete URI by replacing unsafe characters with UTF-8
 * percent-encoded sequences while preserving URI structure characters
 * (`; , / ? : @ & = + $ # - _ . ! ~ * ' ( )`).
 *
 * @param uri Complete URI string.
 * @returns Percent-encoded URI string.
 * @throws `URIError` if `uri` contains a lone UTF-16 surrogate.
 * @example
 * ```ts
 * const encoded = encodeURI("https://example.com/search?q=native app");
 * console.log(encoded); // "https://example.com/search?q=native%20app"
 * ```
 */
declare function encodeURI(uri: string): string;

/**
 * Encodes a URI component by escaping all characters except unreserved marks
 * (`A-Z a-z 0-9 - _ . ! ~ * ' ( )`).
 *
 * @param uriComponent Value to encode as a URI component.
 * @returns Percent-encoded component string.
 * @throws `URIError` if the input contains a lone UTF-16 surrogate.
 * @example
 * ```ts
 * const query = `tag=${encodeURIComponent("c++ & ts")}`;
 * console.log(query); // "tag=c%2B%2B%20%26%20ts"
 * ```
 */
declare function encodeURIComponent(uriComponent: string | number | boolean): string;

/**
 * Legacy percent-encoding function encoding characters as `%XX` or `%uXXXX`.
 * Prefer `encodeURIComponent()` for URLs.
 *
 * @param string Input string.
 * @returns Escaped string.
 * @example
 * ```ts
 * console.log(escape("hello world!")); // "hello%20world%21"
 * ```
 */
declare function escape(string: string): string;

/**
 * Determines whether the passed value is a finite number (after numeric
 * coercion). For strict non-coercing checks, prefer `Number.isFinite()`.
 *
 * @param number Number to test.
 * @returns `true` if finite, or `false` for `NaN`, `Infinity`, or `-Infinity`.
 * @example
 * ```ts
 * console.log(isFinite(42), isFinite(Infinity)); // true, false
 * ```
 */
declare function isFinite(number: number): boolean;

/**
 * Determines whether the passed value is `NaN` (after numeric coercion).
 * For strict non-coercing checks, prefer `Number.isNaN()`.
 *
 * @param number Number to test.
 * @returns `true` if `NaN`, or `false` otherwise.
 * @example
 * ```ts
 * console.log(isNaN(NaN), isNaN(123)); // true, false
 * ```
 */
declare function isNaN(number: number): boolean;

/**
 * Parses a string argument and returns a floating-point number, stopping at
 * the first character that cannot be part of a number.
 *
 * @param string String representation of a floating-point number.
 * @returns Parsed `number`, or `NaN` if the first non-whitespace character cannot be converted.
 * @example
 * ```ts
 * console.log(parseFloat("3.14159px")); // 3.14159
 * ```
 */
declare function parseFloat(string: string): number;

/**
 * Parses a string argument in the specified `radix` (`2..36`) and returns an
 * integer (or `NaN`). Always pass an explicit `radix` (e.g. `10`) to avoid
 * ambiguity with `"0x"` prefixes.
 *
 * @param string String to parse.
 * @param radix Optional integer base between `2` and `36`.
 * @returns Parsed integer, or `NaN`.
 * @example
 * ```ts
 * console.log(parseInt("08", 10), parseInt("ff", 16)); // 8, 255
 * ```
 */
declare function parseInt(string: string, radix?: number): number;

/**
 * Legacy decoding counterpart to `escape()`, decoding `%XX` and `%uXXXX`
 * sequences. Prefer `decodeURIComponent()` for URLs.
 *
 * @param string Escaped string.
 * @returns Decoded string.
 * @example
 * ```ts
 * console.log(unescape("hello%20world%21")); // "hello world!"
 * ```
 */
declare function unescape(string: string): string;

// ---------------------------------------------------------------------------
// Boolean
// ---------------------------------------------------------------------------

/**
 * Wrapper interface for primitive `boolean` values.
 */
interface Boolean {
  /**
   * Returns `"true"` or `"false"` representing the boolean value.
   *
   * @returns `"true"` or `"false"`.
   * @throws `TypeError` if invoked on a non-boolean receiver.
   * @example
   * ```ts
   * const flag = true;
   * console.log(flag.toString()); // "true"
   * ```
   */
  toString(): string;

  /**
   * Returns the primitive `boolean` value of a `Boolean` object or primitive.
   *
   * @returns The primitive `boolean` value.
   * @throws `TypeError` if invoked on a non-boolean receiver.
   * @example
   * ```ts
   * const wrapped = new Boolean(false);
   * console.log(wrapped.valueOf()); // false
   * ```
   */
  valueOf(): boolean;
}

/**
 * Constructor and explicit coercion function for logical truth values.
 */
interface BooleanConstructor {
  /**
   * Prototype object for `Boolean` instances.
   */
  readonly prototype: Boolean;

  /**
   * Constructs a `Boolean` wrapper object. Prefer calling `Boolean(value)`
   * without `new`, since wrapper objects are always truthy.
   *
   * @param value Optional value to wrap as a `Boolean` object.
   * @returns A `Boolean` wrapper object.
   */
  new (value?: any): Boolean;

  /**
   * Coerces `value` to a primitive `boolean` (`false` for `0`, `-0`, `0n`,
   * `""`, `null`, `undefined`, `NaN`, and `false`, or `true` otherwise).
   *
   * @param value Optional value to coerce to a primitive `boolean`.
   * @returns Primitive `boolean`.
   * @example
   * ```ts
   * const items: (string | undefined)[] = ["alpha", undefined, "beta"];
   * const present: string[] = items.filter((item): item is string => Boolean(item));
   * console.log(present); // ["alpha", "beta"]
   * ```
   */
  <T>(value?: T): boolean;
}

/**
 * Global `Boolean` wrapper constructor and explicit boolean coercion function.
 */
declare var Boolean: BooleanConstructor;

// ---------------------------------------------------------------------------
// Number
// ---------------------------------------------------------------------------

/**
 * IEEE 754 double-precision floating-point number wrapper and formatting
 * interface.
 */
interface Number {
  /**
   * Returns a string representing the number in exponential notation.
   *
   * @param fractionDigits Optional number of digits after the decimal point (`0`–`100`).
   * @returns Exponential-notation string.
   * @throws `RangeError` if `fractionDigits` is out of range (`< 0` or `> 100`).
   * @example
   * ```ts
   * const amount = 1234.567;
   * console.log(amount.toExponential(2)); // "1.23e+3"
   * ```
   */
  toExponential(fractionDigits?: number): string;

  /**
   * Formats the number using fixed-point notation.
   *
   * @param fractionDigits Optional number of digits after the decimal point (`0`–`100`, defaults to `0`).
   * @returns Fixed-point formatted string.
   * @throws `RangeError` if `fractionDigits` is out of range (`< 0` or `> 100`).
   * @example
   * ```ts
   * const amount = 1234.567;
   * console.log(amount.toFixed(2)); // "1234.57"
   * ```
   */
  toFixed(fractionDigits?: number): string;

  /**
   * Formats the number according to the specified locale(s) and
   * `Intl.NumberFormat` options.
   *
   * @param locales Optional language tag or array of tags.
   * @param options Optional `Intl.NumberFormatOptions` formatting configuration.
   * @returns Locale-formatted string.
   * @throws `RangeError` if `locales` or `options` contain invalid tags or values.
   * @example
   * ```ts
   * const amount = 1234.567;
   * console.log(amount.toLocaleString("en-US", { style: "currency", currency: "USD" }));
   * ```
   */
  toLocaleString(locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions): string;

  /**
   * Formats the number to a specified number of significant digits.
   *
   * @param precision Optional number of significant digits (`1`–`100`).
   * @returns Formatted string with the requested significant digits.
   * @throws `RangeError` if `precision` is out of range (`< 1` or `> 100`).
   * @example
   * ```ts
   * const amount = 1234.567;
   * console.log(amount.toPrecision(5)); // "1234.6"
   * ```
   */
  toPrecision(precision?: number): string;

  /**
   * Converts the number to a string in the specified base (`2`–`36`,
   * defaulting to `10`).
   *
   * @param radix Optional base in `[2, 36]`.
   * @returns String representation of the number in `radix`.
   * @throws `RangeError` if `radix` is not between `2` and `36`.
   * @example
   * ```ts
   * console.log((255).toString(16)); // "ff"
   * ```
   */
  toString(radix?: number): string;

  /**
   * Returns the primitive numeric value of the `Number` object.
   *
   * @returns Primitive `number` value.
   */
  valueOf(): number;
}

/**
 * ECMAScript numeric constructor with IEEE 754 double constants, non-coercing
 * predicates, and numeric parsing helpers.
 */
interface NumberConstructor {
  /**
   * The difference between `1` and the smallest floating-point number greater
   * than `1` (`2.220446049250313e-16`, or `2^-52`).
   */
  readonly EPSILON: number;

  /**
   * The maximum safe integer in JavaScript (`9007199254740991`, or `2^53 - 1`).
   */
  readonly MAX_SAFE_INTEGER: number;

  /**
   * The largest positive finite number representable in IEEE 754 double
   * precision (`1.7976931348623157e+308`).
   */
  readonly MAX_VALUE: number;

  /**
   * The minimum safe integer in JavaScript (`-9007199254740991`, or `-(2^53 - 1)`).
   */
  readonly MIN_SAFE_INTEGER: number;

  /**
   * The smallest positive non-zero subnormal number representable in IEEE 754
   * double precision (`5e-324`).
   */
  readonly MIN_VALUE: number;

  /**
   * IEEE 754 Not-a-Number value, identical to global `NaN`.
   */
  readonly NaN: number;

  /**
   * IEEE 754 negative infinity (`-Infinity`).
   */
  readonly NEGATIVE_INFINITY: number;

  /**
   * IEEE 754 positive infinity (`Infinity`).
   */
  readonly POSITIVE_INFINITY: number;

  /**
   * Prototype object for `Number` instances.
   */
  readonly prototype: Number;

  /**
   * Constructs a `Number` wrapper object for `value` (defaults to `0`).
   *
   * @param value Optional value to convert to a `Number` wrapper object.
   * @returns A `Number` wrapper object.
   * @throws `TypeError` if `value` is a `Symbol` or `BigInt`, or if `Symbol.toPrimitive` throws.
   */
  new (value?: any): Number;

  /**
   * Converts `value` to a primitive `number` (defaults to `0` when omitted).
   *
   * @param value Optional value to convert to a primitive `number`.
   * @returns Primitive `number`.
   * @throws `TypeError` if `value` is a `Symbol`, or if `Symbol.toPrimitive` throws.
   */
  (value?: any): number;

  /**
   * Returns `true` if `number` is a finite `number` (no coercion).
   *
   * @param number Value to test.
   * @returns `true` only if `typeof number === "number"` and it is neither `NaN`, `Infinity`, nor `-Infinity`.
   */
  isFinite(number: unknown): boolean;

  /**
   * Returns `true` if `number` is a finite integer `number`.
   *
   * @param number Value to test.
   * @returns `true` if `number` is a finite integer, or `false` otherwise.
   */
  isInteger(number: unknown): boolean;

  /**
   * Returns `true` only for `number` `NaN` (no coercion).
   *
   * @param number Value to test.
   * @returns `true` if `number` is `NaN`, or `false` otherwise.
   */
  isNaN(number: unknown): boolean;

  /**
   * Returns `true` if `number` is an exactly representable IEEE 754 integer
   * (`MIN_SAFE_INTEGER <= number <= MAX_SAFE_INTEGER`).
   *
   * @param number Value to test.
   * @returns `true` if `number` is a safe integer, or `false` otherwise.
   * @example
   * ```ts
   * const rawInputs: readonly unknown[] = ["42", 42, 42.5, NaN, Infinity, "0xff"];
   *
   * for (const item of rawInputs) {
   *   if (Number.isSafeInteger(item)) {
   *     console.log(`Safe integer: ${item}`);
   *   } else if (typeof item === "string") {
   *     const parsed = item.startsWith("0x") ? Number.parseInt(item, 16) : Number.parseFloat(item);
   *     console.log(`Parsed "${item}" -> ${parsed}`);
   *   }
   * }
   * ```
   */
  isSafeInteger(number: unknown): boolean;

  /**
   * Parses a string argument and returns a floating-point number, or `NaN` if
   * the leading characters cannot be parsed.
   *
   * @param string String representation of a floating-point number.
   * @returns Parsed `number`, or `NaN`.
   */
  parseFloat(string: string): number;

  /**
   * Parses a string argument and returns an integer of the specified radix
   * (base `2` through `36`).
   *
   * @param string String to parse.
   * @param radix Optional integer base between `2` and `36`.
   * @returns Parsed integer `number`, or `NaN` if parsing fails or `radix` is out of range.
   */
  parseInt(string: string, radix?: number): number;
}

/**
 * Global `Number` constructor, IEEE 754 constants, predicates, and parsing
 * namespace.
 */
declare var Number: NumberConstructor;

// ---------------------------------------------------------------------------
// BigInt
// ---------------------------------------------------------------------------

/**
 * Formatting options accepted by `BigInt.prototype.toLocaleString()`.
 */
interface BigIntToLocaleStringOptions {
  /** Currency code when `style` is `"currency"`. */
  currency?: string;
  /** Currency display format (`"symbol"`, `"narrowSymbol"`, `"code"`, or `"name"`). */
  currencyDisplay?: string;
  /** Locale matching algorithm (`"lookup"` or `"best fit"`). */
  localeMatcher?: string;
  /** Maximum number of fraction digits to use (`0`–`20`). */
  maximumFractionDigits?:
    | 0
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20;
  /** Maximum number of significant digits to use (`1`–`21`). */
  maximumSignificantDigits?:
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20
    | 21;
  /** Minimum number of fraction digits to use (`0`–`20`). */
  minimumFractionDigits?:
    | 0
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20;
  /** Minimum number of integer digits to use (`1`–`21`). */
  minimumIntegerDigits?:
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20
    | 21;
  /** Minimum number of significant digits to use (`1`–`21`). */
  minimumSignificantDigits?:
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 16
    | 17
    | 18
    | 19
    | 20
    | 21;
  /** Numbering system identifier (e.g. `"latn"`). */
  numberingSystem?: string;
  /** Formatting style (`"decimal"`, `"currency"`, `"percent"`, or `"unit"`). */
  style?: string;
  /** Unit identifier when `style` is `"unit"`. */
  unit?: string;
  /** Unit formatting length (`"short"`, `"long"`, or `"narrow"`). */
  unitDisplay?: string;
  /** Whether to use grouping separators. */
  useGrouping?: boolean;
}

/**
 * Arbitrary-precision signed integer wrapper interface.
 */
interface BigInt {
  /**
   * Well-known string tag `"BigInt"` used by `Object.prototype.toString()`.
   *
   * @example
   * ```ts
   * console.log(Object.prototype.toString.call(10n)); // "[object BigInt]"
   * ```
   */
  readonly [Symbol.toStringTag]: "BigInt";

  /**
   * Formats the `bigint` according to the specified locale and formatting
   * options.
   *
   * @param locales Optional locale tag or array of tags.
   * @param options Optional number formatting options.
   * @returns Locale-formatted string.
   * @throws `RangeError` if `locales` or `options` are invalid.
   * @example
   * ```ts
   * console.log(12345678901234567890n.toLocaleString("en-US"));
   * ```
   */
  toLocaleString(locales?: Intl.LocalesArgument, options?: BigIntToLocaleStringOptions): string;

  /**
   * Returns a string representation of the `bigint` in base `radix`
   * (defaults to `10`).
   *
   * @param radix Optional integer base from `2` to `36` (defaults to `10`).
   * @returns Formatted digit string.
   * @throws `RangeError` if `radix` is outside `2..36`.
   * @example
   * ```ts
   * const value = 255n;
   * console.log(value.toString(2), value.toString(16)); // "11111111", "ff"
   * ```
   */
  toString(radix?: number): string;

  /**
   * Returns the primitive `bigint` value.
   *
   * @returns Primitive `bigint`.
   * @example
   * ```ts
   * const n = 99n;
   * console.log(n.valueOf() === 99n); // true
   * ```
   */
  valueOf(): bigint;
}

/**
 * Arbitrary-precision signed integer conversion and bit-clamping namespace.
 * Call as a function (`BigInt(value)`).
 */
interface BigIntConstructor {
  /**
   * Prototype object for `BigInt` instances.
   */
  readonly prototype: BigInt;

  /**
   * Converts a `boolean`, integer `number`, `string`, or `bigint` to a
   * primitive `bigint`.
   *
   * @param value Input value to convert to a `bigint`.
   * @returns Primitive `bigint`.
   * @throws `RangeError` for non-integer or non-finite numbers.
   * @throws `SyntaxError` for unparseable strings.
   * @throws `TypeError` if invoked with `new` or given an unsupported type.
   * @example
   * ```ts
   * const fromNumber = BigInt(42);
   * const fromHex = BigInt("0xff_ff");
   * const literal = 9007199254740993n;
   * console.log(fromNumber, fromHex, literal); // 42n, 65535n, 9007199254740993n
   * ```
   */
  (value: bigint | boolean | number | string): bigint;

  /**
   * Clamps `int` to a signed two's-complement integer of `bits` width
   * (range `[-2^(bits - 1), 2^(bits - 1) - 1]`).
   *
   * @param bits Non-negative integer bit width.
   * @param int `bigint` value to wrap.
   * @returns Signed `bigint` within `bits` bits.
   * @throws `RangeError` if `bits < 0` or `bits > 2^53 - 1`.
   * @example
   * ```ts
   * const wrapped = BigInt.asIntN(8, 200n);
   * console.log(wrapped); // -56n
   * ```
   */
  asIntN(bits: number, int: bigint): bigint;

  /**
   * Clamps `int` to an unsigned integer of `bits` width
   * (range `[0, 2^bits - 1]`).
   *
   * @param bits Non-negative integer bit width.
   * @param int `bigint` value to wrap.
   * @returns Unsigned `bigint` within `bits` bits.
   * @throws `RangeError` if `bits < 0` or `bits > 2^53 - 1`.
   * @example
   * ```ts
   * const mask64 = BigInt.asUintN(64, -1n);
   * console.log(mask64); // 18446744073709551615n
   * ```
   */
  asUintN(bits: number, int: bigint): bigint;
}

/**
 * Global `BigInt` conversion function and bit-clamping namespace for
 * arbitrary-precision signed integers beyond `Number.MAX_SAFE_INTEGER`.
 */
declare var BigInt: BigIntConstructor;

// ---------------------------------------------------------------------------
// String
// ---------------------------------------------------------------------------

/**
 * Valid Unicode Normalization Forms accepted by `String.prototype.normalize()`.
 */
type UnicodeNormalizationForm = "NFC" | "NFD" | "NFKC" | "NFKD";

/**
 * Immutable sequence of UTF-16 code units supporting Unicode normalization,
 * well-formed UTF-16 checks and repair, relative indexing, pattern matching,
 * and locale-aware comparison.
 */
interface String {
  /**
   * Number of UTF-16 code units in the string.
   */
  readonly length: number;

  /**
   * Returns a single UTF-16 code unit at `index`. Negative indices count
   * backwards from `length`.
   *
   * @param index Zero-based (or negative relative) UTF-16 code unit index.
   * @returns Single-code-unit string, or `undefined` if `index` is out of bounds.
   * @example
   * ```ts
   * const composed = "caf\u0065\u0301".normalize("NFC");
   * console.log(composed.at(-1)); // "é"
   * ```
   */
  at(index: number): string | undefined;

  /**
   * Returns the UTF-16 code unit at `pos`, or `""` if out of range.
   *
   * @param pos Zero-based UTF-16 code unit index.
   * @returns Single-code-unit string, or `""` if out of range.
   */
  charAt(pos: number): string;

  /**
   * Returns the integer UTF-16 code unit (`0`–`65535`) at `index`, or `NaN`
   * if out of range.
   *
   * @param index Zero-based UTF-16 code unit index.
   * @returns Integer code unit value, or `NaN`.
   */
  charCodeAt(index: number): number;

  /**
   * Returns the non-negative Unicode code point starting at UTF-16 index
   * `pos`, or `undefined` if `pos` is out of range.
   *
   * @param pos Zero-based UTF-16 code unit index.
   * @returns Unicode code point integer, or `undefined`.
   */
  codePointAt(pos: number): number | undefined;

  /**
   * Returns a new string with `strings` appended in order.
   *
   * @param strings Strings to append.
   * @returns Concatenated string.
   */
  concat(...strings: string[]): string;

  /**
   * Returns `true` if the string (or its prefix of length `endPosition`) ends
   * with `searchString`.
   *
   * @param searchString Substring to check for at the end.
   * @param endPosition Optional length within the string to search up to.
   * @returns `true` if the string ends with `searchString`, or `false` otherwise.
   * @throws `TypeError` if `searchString` is a `RegExp`.
   */
  endsWith(searchString: string, endPosition?: number): boolean;

  /**
   * Returns `true` if `searchString` appears at or after `position`.
   *
   * @param searchString Substring to search for.
   * @param position Optional start index (defaults to `0`).
   * @returns `true` if `searchString` is found, or `false` otherwise.
   * @throws `TypeError` if `searchString` is a `RegExp`.
   */
  includes(searchString: string, position?: number): boolean;

  /**
   * Returns the first index at or after `position` where `searchString`
   * occurs, or `-1`.
   *
   * @param searchString Substring to search for.
   * @param position Optional start index (defaults to `0`).
   * @returns Index of first occurrence, or `-1`.
   */
  indexOf(searchString: string, position?: number): number;

  /**
   * Returns `true` if the string contains no lone UTF-16 surrogates
   * (`0xD800`–`0xDFFF` without a valid surrogate pair), or `false` otherwise.
   *
   * @returns `true` if well-formed UTF-16, or `false` otherwise.
   * @example
   * ```ts
   * const loneSurrogate = "bad-\uD800-text";
   * console.log(loneSurrogate.isWellFormed()); // false
   * ```
   */
  isWellFormed(): boolean;

  /**
   * Returns the last index at or before `position` where `searchString`
   * occurs, or `-1`.
   *
   * @param searchString Substring to search for.
   * @param position Optional maximum index to start searching backwards from.
   * @returns Index of last occurrence, or `-1`.
   */
  lastIndexOf(searchString: string, position?: number): number;

  /**
   * Compares this string against `that` according to locale collation rules
   * (`Intl.Collator`).
   *
   * @param that Reference string to compare against.
   * @param locales Optional language tag or array of tags.
   * @param options Optional `Intl.CollatorOptions` configuration.
   * @returns Negative if this string sorts before `that`, positive if after, or `0` if equivalent.
   */
  localeCompare(
    that: string,
    locales?: Intl.LocalesArgument,
    options?: Intl.CollatorOptions,
  ): number;

  /**
   * Matches the string against `regexp` and returns the match array or `null`.
   *
   * @param regexp Pattern string or `RegExp` to match.
   * @returns Match array, or `null` if no match was found.
   */
  match(regexp: string | RegExp): RegExpMatchArray | null;

  /**
   * Returns an iterator over all matches of `regexp`.
   *
   * @param regexp Global `RegExp` (must have the `g` flag).
   * @returns Iterator yielding each `RegExpExecArray` match.
   * @throws `TypeError` if `regexp` does not have the `g` flag.
   */
  matchAll(regexp: RegExp): RegExpStringIterator<RegExpExecArray>;

  /**
   * Returns the Unicode Normalization Form of the string.
   *
   * @param form Optional normalization form: `"NFC"` (default), `"NFD"`, `"NFKC"`, or `"NFKD"`.
   * @returns Normalized string.
   * @throws `RangeError` if `form` is not one of `"NFC"`, `"NFD"`, `"NFKC"`, `"NFKD"`.
   * @example
   * ```ts
   * const decomposed = "caf\u0065\u0301";
   * const composed = decomposed.normalize("NFC");
   * console.log(composed === "café"); // true
   * ```
   */
  normalize(form?: UnicodeNormalizationForm): string;

  /**
   * Pads the end of the string with `fillString` (default `" "`) until it
   * reaches `maxLength`.
   *
   * @param maxLength Target length of the resulting string.
   * @param fillString Optional padding string (defaults to `" "`).
   * @returns Padded string.
   */
  padEnd(maxLength: number, fillString?: string): string;

  /**
   * Pads the start of the string with `fillString` (default `" "`) until it
   * reaches `maxLength`.
   *
   * @param maxLength Target length of the resulting string.
   * @param fillString Optional padding string (defaults to `" "`).
   * @returns Padded string.
   */
  padStart(maxLength: number, fillString?: string): string;

  /**
   * Returns a new string containing `count` concatenated copies.
   *
   * @param count Non-negative finite number of copies.
   * @returns Repeated string.
   * @throws `RangeError` if `count < 0` or `count === Infinity`.
   */
  repeat(count: number): string;

  /**
   * Returns a new string with the first match (or all matches for a global
   * `RegExp`) replaced by `replaceValue`.
   *
   * @param searchValue Substring or `RegExp` to match.
   * @param replaceValue Replacement string.
   * @returns Updated string.
   */
  replace(searchValue: string | RegExp, replaceValue: string): string;

  /**
   * Returns a new string with the first match (or all matches for a global
   * `RegExp`) replaced using the return value of `replacer`.
   *
   * @param searchValue Substring or `RegExp` to match.
   * @param replacer Function invoked for each match to compute its replacement string.
   * @returns Updated string.
   */
  replace(
    searchValue: string | RegExp,
    replacer: (substring: string, ...args: any[]) => string,
  ): string;

  /**
   * Returns a new string with every occurrence of `searchValue` replaced by
   * `replaceValue`.
   *
   * @param searchValue Substring or global `RegExp` to match.
   * @param replaceValue Replacement string.
   * @returns Updated string.
   * @throws `TypeError` if `searchValue` is a `RegExp` without the `g` flag.
   */
  replaceAll(searchValue: string | RegExp, replaceValue: string): string;

  /**
   * Returns a new string with every occurrence of `searchValue` replaced using
   * the return value of `replacer`.
   *
   * @param searchValue Substring or global `RegExp` to match.
   * @param replacer Function invoked for each match to compute its replacement string.
   * @returns Updated string.
   * @throws `TypeError` if `searchValue` is a `RegExp` without the `g` flag.
   */
  replaceAll(
    searchValue: string | RegExp,
    replacer: (substring: string, ...args: any[]) => string,
  ): string;

  /**
   * Returns the index of the first match of `regexp`, or `-1`.
   *
   * @param regexp Pattern string or `RegExp` to search for.
   * @returns Index of the first match, or `-1`.
   */
  search(regexp: string | RegExp): number;

  /**
   * Extracts characters from `start` up to `end` (supporting negative
   * indices).
   *
   * @param start Optional start index (inclusive).
   * @param end Optional end index (exclusive).
   * @returns Extracted substring.
   */
  slice(start?: number, end?: number): string;

  /**
   * Splits the string into an array of substrings around `separator`.
   *
   * @param separator Delimiter string or `RegExp`.
   * @param limit Optional maximum number of substrings to include.
   * @returns Array of substrings.
   */
  split(separator: string | RegExp, limit?: number): string[];

  /**
   * Returns `true` if the substring starting at `position` begins with
   * `searchString`.
   *
   * @param searchString Substring to check for at the start.
   * @param position Optional start index (defaults to `0`).
   * @returns `true` if the string starts with `searchString`, or `false` otherwise.
   * @throws `TypeError` if `searchString` is a `RegExp`.
   */
  startsWith(searchString: string, position?: number): boolean;

  /**
   * Returns the substring between `start` and `end`.
   *
   * @param start Start index.
   * @param end Optional end index.
   * @returns Extracted substring.
   */
  substring(start: number, end?: number): string;

  /**
   * Converts the string to lowercase using locale-specific case mappings.
   *
   * @param locales Optional language tag or array of tags.
   * @returns Locale-lowercased string.
   */
  toLocaleLowerCase(locales?: Intl.LocalesArgument): string;

  /**
   * Converts the string to uppercase using locale-specific case mappings.
   *
   * @param locales Optional language tag or array of tags.
   * @returns Locale-uppercased string.
   */
  toLocaleUpperCase(locales?: Intl.LocalesArgument): string;

  /**
   * Converts the string to lowercase using locale-independent Unicode case
   * mappings.
   *
   * @returns Lowercased string.
   */
  toLowerCase(): string;

  /**
   * Returns the primitive `string` value.
   *
   * @returns Primitive `string`.
   */
  toString(): string;

  /**
   * Converts the string to uppercase using locale-independent Unicode case
   * mappings.
   *
   * @returns Uppercased string.
   */
  toUpperCase(): string;

  /**
   * Returns a well-formed UTF-16 string by replacing any lone surrogate code
   * units with the Unicode replacement character `U+FFFD` (`"\uFFFD"`).
   *
   * @returns Well-formed UTF-16 string.
   * @example
   * ```ts
   * const loneSurrogate = "bad-\uD800-text";
   * console.log(loneSurrogate.toWellFormed()); // "bad-\uFFFD-text"
   * ```
   */
  toWellFormed(): string;

  /**
   * Removes leading and trailing whitespace.
   *
   * @returns Trimmed string.
   */
  trim(): string;

  /**
   * Removes trailing whitespace.
   *
   * @returns String with trailing whitespace removed.
   */
  trimEnd(): string;

  /**
   * Removes leading whitespace.
   *
   * @returns String with leading whitespace removed.
   */
  trimStart(): string;

  /**
   * Returns the primitive `string` value.
   *
   * @returns Primitive `string`.
   */
  valueOf(): string;

  /**
   * Iterates over full Unicode code points (yielding surrogate pairs as
   * single 2-code-unit strings).
   *
   * @returns Iterator over Unicode code point strings.
   */
  [Symbol.iterator](): StringIterator<string>;
}

/**
 * Constructor and static factory methods (`fromCharCode`, `fromCodePoint`,
 * `raw`) for UTF-16 strings.
 */
interface StringConstructor {
  /**
   * Prototype object for `String` instances.
   */
  readonly prototype: String;

  /**
   * Constructs a `String` wrapper object for `value` (defaults to `""`).
   *
   * @param value Optional value to wrap as a `String` object.
   * @returns A `String` wrapper object.
   */
  new (value?: any): String;

  /**
   * Converts `value` to a primitive `string` (defaults to `""`). When called
   * without `new`, converts `Symbol` values to `"Symbol(...)"` instead of
   * throwing.
   *
   * @param value Optional value to convert to a primitive `string`.
   * @returns Primitive `string`.
   */
  (value?: any): string;

  /**
   * Creates a string from one or more 16-bit UTF-16 code units.
   *
   * @param codes UTF-16 code unit numbers.
   * @returns Constructed string.
   */
  fromCharCode(...codes: number[]): string;

  /**
   * Creates a string from one or more Unicode code points (`0`–`0x10FFFF`).
   *
   * @param codePoints Unicode code point integers.
   * @returns Constructed string.
   * @throws `RangeError` for invalid code points.
   */
  fromCodePoint(...codePoints: number[]): string;

  /**
   * Template literal tag returning the unescaped raw string form of a
   * template literal.
   *
   * @param template Template object containing a `raw` array-like of strings.
   * @param substitutions Values interpolated between raw segments.
   * @returns Raw interpolated string.
   */
  raw(template: { raw: readonly string[] | ArrayLike<string> }, ...substitutions: any[]): string;
}

/**
 * Global `String` constructor and static UTF-16/Unicode string helpers.
 */
declare var String: StringConstructor;
