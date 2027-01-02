/**
 * Raw binary buffers (`ArrayBuffer`), endianness-explicit views (`DataView`), and typed arrays.
 *
 * @module globalThis/es-binary
 * @category Globals
 */

// ============================================================================
// ArrayBuffer & DataView
// ============================================================================

/**
 * Options passed to `new ArrayBuffer(byteLength, options)` for allocating a
 * resizable `ArrayBuffer`.
 *
 * @example
 * ```ts
 * const opts: ArrayBufferOptions = { maxByteLength: 1024 };
 * const buf = new ArrayBuffer(64, opts);
 * console.log(buf.maxByteLength); // 1024
 * ```
 */
interface ArrayBufferOptions {
  /**
   * Maximum byte length the buffer may grow to via `resize()`.
   * Must be `>= byteLength`.
   */
  maxByteLength?: number;
}

/**
 * Raw, contiguous binary memory buffer supporting optional in-place resizing
 * and ownership transfer. `ArrayBuffer` is `Transferable` and backs
 * `ArrayBufferLike`.
 *
 * Inherited resizable/transferable getter properties:
 * - `readonly detached: boolean`: `true` if the buffer has been detached via
 *   `transfer()`, `transferToFixedLength()`, or `postMessage()` transfer, or
 *   `false` otherwise.
 * - `readonly maxByteLength: number`: Maximum byte length to which a resizable
 *   buffer can grow (equals `byteLength` for fixed-length buffers, or `0` if
 *   detached).
 * - `readonly resizable: boolean`: `true` if the buffer was constructed with
 *   `maxByteLength` and can be resized via `resize()`.
 *
 * @example
 * ```ts
 * const fixed = new ArrayBuffer(16);
 * const growing = new ArrayBuffer(8, { maxByteLength: 64 });
 * console.log(fixed.byteLength, growing.resizable, growing.maxByteLength); // 16, true, 64
 *
 * const moved = fixed.transfer();
 * console.log(fixed.detached, moved.detached); // true, false
 * ```
 */
interface ArrayBuffer {
  /**
   * Current size of the buffer in bytes (`0` if detached).
   *
   * @example
   * ```ts
   * const buf = new ArrayBuffer(32);
   * console.log(buf.byteLength); // 32
   * ```
   */
  readonly byteLength: number;

  /**
   * Well-known string tag `"ArrayBuffer"`.
   *
   * @example
   * ```ts
   * console.log(new ArrayBuffer(0)[Symbol.toStringTag]); // "ArrayBuffer"
   * ```
   */
  readonly [Symbol.toStringTag]: "ArrayBuffer";

  /**
   * Resizes a resizable `ArrayBuffer` to `newByteLength` bytes in place,
   * zero-filling newly exposed bytes.
   *
   * @param newByteLength New size in bytes (`<= maxByteLength`).
   * @returns `void`.
   * @throws `RangeError` if `newByteLength` is negative or exceeds `maxByteLength`.
   * @throws `TypeError` if the buffer is not resizable or is detached.
   * @example
   * ```ts
   * const buf = new ArrayBuffer(4, { maxByteLength: 16 });
   * buf.resize(12);
   * console.log(buf.byteLength); // 12
   * ```
   */
  resize(newByteLength?: number): void;

  /**
   * Creates a new fixed-length `ArrayBuffer` containing a copy of the bytes
   * from `begin` (inclusive) to `end` (exclusive).
   *
   * @param begin Start byte offset (defaults to `0`).
   * @param end End byte offset (defaults to `byteLength`).
   * @returns A new `ArrayBuffer`.
   * @throws `TypeError` if the buffer is detached.
   * @example
   * ```ts
   * const src = new Uint8Array([10, 20, 30, 40]).buffer;
   * const copy = new Uint8Array(src.slice(1, 3));
   * console.log(copy); // Uint8Array(2) [20, 30]
   * ```
   */
  slice(begin?: number, end?: number): ArrayBuffer;

  /**
   * Creates a new `ArrayBuffer` with the same byte contents (preserving
   * resizability) and detaches the original buffer.
   *
   * @param newByteLength Byte length of the new buffer (defaults to current `byteLength`).
   * @returns A new `ArrayBuffer` owning the transferred bytes.
   * @throws `RangeError` if `newByteLength` is invalid or exceeds `maxByteLength`.
   * @throws `TypeError` if already detached.
   * @example
   * ```ts
   * const original = new ArrayBuffer(8);
   * const transferred = original.transfer(16);
   * console.log(original.detached, transferred.byteLength); // true, 16
   * ```
   */
  transfer(newByteLength?: number): ArrayBuffer;

  /**
   * Creates a new non-resizable `ArrayBuffer` with the contents of this buffer
   * and detaches the original.
   *
   * @param newByteLength Byte length of the new fixed-length buffer.
   * @returns A new fixed-length `ArrayBuffer`.
   * @throws `RangeError` if `newByteLength` is negative.
   * @throws `TypeError` if already detached.
   * @example
   * ```ts
   * const resizable = new ArrayBuffer(8, { maxByteLength: 32 });
   * const fixed = resizable.transferToFixedLength(12);
   * console.log(resizable.detached, fixed.resizable, fixed.byteLength); // true, false, 12
   * ```
   */
  transferToFixedLength(newByteLength?: number): ArrayBuffer;
}

/**
 * Constructor interface for `ArrayBuffer`.
 */
interface ArrayBufferConstructor {
  /** Prototype object for `ArrayBuffer` instances. */
  readonly prototype: ArrayBuffer;

  /**
   * Returns `ArrayBuffer`, used by `slice()` when subclassed.
   *
   * @example
   * ```ts
   * console.log(ArrayBuffer[Symbol.species] === ArrayBuffer); // true
   * ```
   */
  readonly [Symbol.species]: ArrayBufferConstructor;

  /**
   * Allocates a zero-initialized `ArrayBuffer` of `byteLength` bytes. When
   * `options.maxByteLength` is provided, creates a resizable buffer.
   *
   * @param byteLength Initial size in bytes (non-negative integer).
   * @param options Configuration object with `maxByteLength`.
   * @returns A new `ArrayBuffer`.
   * @throws `RangeError` if `byteLength` is negative or exceeds `maxByteLength`, or if allocation fails.
   * @example
   * ```ts
   * const fixed = new ArrayBuffer(16);
   * const growing = new ArrayBuffer(8, { maxByteLength: 64 });
   * console.log(fixed.byteLength, growing.resizable); // 16, true
   * ```
   */
  new (byteLength: number, options?: ArrayBufferOptions): ArrayBuffer;

  /**
   * Determines whether `arg` is a TypedArray or `DataView` viewing an
   * `ArrayBuffer`. Never throws.
   *
   * @param arg Value to inspect.
   * @returns `true` if `arg` is an `ArrayBufferView`, or `false` otherwise.
   * @example
   * ```ts
   * const view = new Uint8Array(4);
   * console.log(ArrayBuffer.isView(view), ArrayBuffer.isView(view.buffer)); // true, false
   * ```
   */
  isView(arg: any): arg is ArrayBufferView;
}

/** Global `ArrayBuffer` constructor for fixed-length and resizable raw binary buffers. */
declare var ArrayBuffer: ArrayBufferConstructor;

/**
 * Endianness-explicit binary view for reading and writing signed/unsigned
 * integers and IEEE-754 floating-point values (16-bit, 32-bit, and 64-bit)
 * over an `ArrayBuffer`.
 *
 * @example
 * ```ts
 * const buf = new ArrayBuffer(16);
 * const view = new DataView(buf, 4, 8);
 * console.log(view.byteOffset, view.byteLength); // 4, 8
 * ```
 */
interface DataView<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /**
   * The underlying `ArrayBuffer` referenced by this view.
   *
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(8));
   * console.log(view.buffer.byteLength); // 8
   * ```
   */
  readonly buffer: TArrayBuffer;

  /**
   * Size of the view in bytes.
   *
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(16), 4);
   * console.log(view.byteLength); // 12
   * ```
   */
  readonly byteLength: number;

  /**
   * Byte offset from the start of `buffer`.
   *
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(16), 4);
   * console.log(view.byteOffset); // 4
   * ```
   */
  readonly byteOffset: number;

  /**
   * Well-known string tag `"DataView"`.
   *
   * @example
   * ```ts
   * console.log(new DataView(new ArrayBuffer(4))[Symbol.toStringTag]); // "DataView"
   * ```
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Reads a signed 64-bit integer (`bigint`) at `byteOffset`. Defaults to
   * big-endian (`littleEndian = false`).
   *
   * @param byteOffset Offset in bytes from the start of the view.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Signed `bigint`.
   * @throws `RangeError` if `byteOffset + 8 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(8));
   * view.setBigInt64(0, -9007199254740993n, true);
   * console.log(view.getBigInt64(0, true)); // -9007199254740993n
   * ```
   */
  getBigInt64(byteOffset: number, littleEndian?: boolean): bigint;

  /**
   * Reads an unsigned 64-bit integer (`bigint`) at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Unsigned `bigint`.
   * @throws `RangeError` if `byteOffset + 8 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(8));
   * view.setBigUint64(0, 18446744073709551615n, false);
   * console.log(view.getBigUint64(0, false)); // 18446744073709551615n
   * ```
   */
  getBigUint64(byteOffset: number, littleEndian?: boolean): bigint;

  /**
   * Reads an IEEE-754 binary16 (half-precision) float at `byteOffset` and
   * converts it to a JavaScript `number`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Decoded `number`.
   * @throws `RangeError` if `byteOffset + 2 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(2));
   * view.setFloat16(0, 1.5, true);
   * console.log(view.getFloat16(0, true)); // 1.5
   * ```
   */
  getFloat16(byteOffset: number, littleEndian?: boolean): number;

  /**
   * Reads an IEEE-754 binary32 (single-precision) float at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Decoded `number`.
   * @throws `RangeError` if `byteOffset + 4 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(4));
   * view.setFloat32(0, 3.5, true);
   * console.log(view.getFloat32(0, true)); // 3.5
   * ```
   */
  getFloat32(byteOffset: number, littleEndian?: boolean): number;

  /**
   * Reads an IEEE-754 binary64 (double-precision) float at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Decoded `number`.
   * @throws `RangeError` if `byteOffset + 8 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(8));
   * view.setFloat64(0, Math.PI, false);
   * console.log(view.getFloat64(0, false)); // 3.141592653589793
   * ```
   */
  getFloat64(byteOffset: number, littleEndian?: boolean): number;

  /**
   * Reads a signed 16-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Signed 16-bit integer.
   * @throws `RangeError` if `byteOffset + 2 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(2));
   * view.setInt16(0, -1024, true);
   * console.log(view.getInt16(0, true)); // -1024
   * ```
   */
  getInt16(byteOffset: number, littleEndian?: boolean): number;

  /**
   * Reads a signed 32-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Signed 32-bit integer.
   * @throws `RangeError` if `byteOffset + 4 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(4));
   * view.setInt32(0, -100_000, false);
   * console.log(view.getInt32(0, false)); // -100000
   * ```
   */
  getInt32(byteOffset: number, littleEndian?: boolean): number;

  /**
   * Reads a signed 8-bit integer (`-128` to `127`) at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @returns Signed 8-bit integer.
   * @throws `RangeError` if `byteOffset + 1 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(1));
   * view.setInt8(0, -42);
   * console.log(view.getInt8(0)); // -42
   * ```
   */
  getInt8(byteOffset: number): number;

  /**
   * Reads an unsigned 16-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Unsigned 16-bit integer.
   * @throws `RangeError` if `byteOffset + 2 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(2));
   * view.setUint16(0, 65535, true);
   * console.log(view.getUint16(0, true)); // 65535
   * ```
   */
  getUint16(byteOffset: number, littleEndian?: boolean): number;

  /**
   * Reads an unsigned 32-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns Unsigned 32-bit integer.
   * @throws `RangeError` if `byteOffset + 4 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(4));
   * view.setUint32(0, 0xdeadbeef, false);
   * console.log(view.getUint32(0, false).toString(16)); // "deadbeef"
   * ```
   */
  getUint32(byteOffset: number, littleEndian?: boolean): number;

  /**
   * Reads an unsigned 8-bit integer (`0` to `255`) at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @returns Unsigned 8-bit integer.
   * @throws `RangeError` if `byteOffset + 1 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(1));
   * view.setUint8(0, 255);
   * console.log(view.getUint8(0)); // 255
   * ```
   */
  getUint8(byteOffset: number): number;

  /**
   * Writes a signed 64-bit integer (`bigint`) at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Signed `bigint` value.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 8 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(8));
   * view.setBigInt64(0, 42n, true);
   * console.log(view.getBigInt64(0, true)); // 42n
   * ```
   */
  setBigInt64(byteOffset: number, value: bigint, littleEndian?: boolean): void;

  /**
   * Writes an unsigned 64-bit integer (`bigint`) at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Unsigned `bigint` value.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 8 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(8));
   * view.setBigUint64(0, 1024n, false);
   * console.log(view.getBigUint64(0, false)); // 1024n
   * ```
   */
  setBigUint64(byteOffset: number, value: bigint, littleEndian?: boolean): void;

  /**
   * Converts `value` to IEEE-754 binary16 (half-precision) and writes 2 bytes
   * at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Number to encode as binary16.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 2 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(2));
   * view.setFloat16(0, 65504, true);
   * console.log(view.getFloat16(0, true)); // 65504
   * ```
   */
  setFloat16(byteOffset: number, value: number, littleEndian?: boolean): void;

  /**
   * Writes an IEEE-754 binary32 float at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Number to encode.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 4 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(4));
   * view.setFloat32(0, 1.25, true);
   * console.log(view.getFloat32(0, true)); // 1.25
   * ```
   */
  setFloat32(byteOffset: number, value: number, littleEndian?: boolean): void;

  /**
   * Writes an IEEE-754 binary64 float at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Number to encode.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 8 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(8));
   * view.setFloat64(0, 9.81, true);
   * console.log(view.getFloat64(0, true)); // 9.81
   * ```
   */
  setFloat64(byteOffset: number, value: number, littleEndian?: boolean): void;

  /**
   * Writes a signed 16-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Integer value.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 2 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(2));
   * view.setInt16(0, -500, false);
   * console.log(view.getInt16(0, false)); // -500
   * ```
   */
  setInt16(byteOffset: number, value: number, littleEndian?: boolean): void;

  /**
   * Writes a signed 32-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Integer value.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 4 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(4));
   * view.setInt32(0, 123456, true);
   * console.log(view.getInt32(0, true)); // 123456
   * ```
   */
  setInt32(byteOffset: number, value: number, littleEndian?: boolean): void;

  /**
   * Writes a signed 8-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Integer value (truncated mod 256).
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 1 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(1));
   * view.setInt8(0, -1);
   * console.log(view.getInt8(0)); // -1
   * ```
   */
  setInt8(byteOffset: number, value: number): void;

  /**
   * Writes an unsigned 16-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Integer value.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 2 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(2));
   * view.setUint16(0, 8080, false);
   * console.log(view.getUint16(0, false)); // 8080
   * ```
   */
  setUint16(byteOffset: number, value: number, littleEndian?: boolean): void;

  /**
   * Writes an unsigned 32-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Integer value.
   * @param littleEndian `true` for little-endian, or `false` (default) for big-endian.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 4 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(4));
   * view.setUint32(0, 0x01020304, true);
   * console.log(view.getUint8(0)); // 4
   * ```
   */
  setUint32(byteOffset: number, value: number, littleEndian?: boolean): void;

  /**
   * Writes an unsigned 8-bit integer at `byteOffset`.
   *
   * @param byteOffset Offset in bytes.
   * @param value Integer value.
   * @returns `void`.
   * @throws `RangeError` if `byteOffset + 1 > byteLength`.
   * @example
   * ```ts
   * const view = new DataView(new ArrayBuffer(1));
   * view.setUint8(0, 200);
   * console.log(view.getUint8(0)); // 200
   * ```
   */
  setUint8(byteOffset: number, value: number): void;
}

/**
 * Constructor interface for `DataView`.
 */
interface DataViewConstructor {
  /** Prototype object for `DataView` instances. */
  readonly prototype: DataView;

  /**
   * Creates a `DataView` over `buffer` starting at `byteOffset` for
   * `byteLength` bytes.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (defaults to `0`).
   * @param byteLength Length of the view in bytes (defaults to remaining bytes).
   * @returns A new `DataView`.
   * @throws `RangeError` if `byteOffset` or `byteOffset + byteLength` exceeds `buffer.byteLength`.
   * @throws `TypeError` if `buffer` is detached or not an `ArrayBuffer`.
   * @example
   * ```ts
   * const buf = new ArrayBuffer(16);
   * const view = new DataView(buf, 4, 8);
   * console.log(view.byteOffset, view.byteLength); // 4, 8
   * ```
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    byteLength?: number,
  ): DataView<TArrayBuffer>;
}

/** Global `DataView` constructor for endianness-explicit binary buffer views. */
declare var DataView: DataViewConstructor;

// ============================================================================
// TypedArrays (Int8Array – BigUint64Array, Float16Array, Uint8Array Base64/Hex)
// ============================================================================

/**
 * Alphabet options for `Uint8Array` Base64 encoding and decoding methods
 * (`"base64"` standard or `"base64url"` URL-safe).
 */
type Uint8ArrayBase64Alphabet = "base64" | "base64url";

/**
 * Trailing chunk handling modes for `Uint8Array.fromBase64()` and
 * `Uint8Array.prototype.setFromBase64()`.
 */
type Uint8ArrayLastChunkHandling = "loose" | "strict" | "stop-before-partial";

/**
 * Options for `Uint8Array.fromBase64()`, `Uint8Array.prototype.setFromBase64()`,
 * and `Uint8Array.prototype.toBase64()`.
 */
interface Uint8ArrayBase64Options {
  /** Alphabet to use (`"base64"` standard or `"base64url"` URL-safe). */
  readonly alphabet?: Uint8ArrayBase64Alphabet;
  /** Padding and partial-chunk policy during decoding (`"loose"`, `"strict"`, or `"stop-before-partial"`). */
  readonly lastChunkHandling?: Uint8ArrayLastChunkHandling;
  /** When `true`, omits trailing `=` padding characters in `toBase64()`. */
  readonly omitPadding?: boolean;
}

/**
 * Result returned by `Uint8Array.prototype.setFromBase64()` and
 * `Uint8Array.prototype.setFromHex()`.
 */
interface Uint8ArraySetFromBase64Result {
  /** Number of input string UTF-16 code units consumed. */
  readonly read: number;
  /** Number of bytes written into the destination `Uint8Array`. */
  readonly written: number;
}

/**
 * Union of all twelve ECMAScript TypedArray instance types.
 */
type TypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float16Array
  | Float32Array
  | Float64Array
  | BigInt64Array
  | BigUint64Array;

/**
 * Typed array of signed 8-bit integers (`-128` to `127`, `BYTES_PER_ELEMENT = 1`).
 *
 * Shares the standard ECMAScript `%TypedArray%` API (`buffer`, `byteLength`,
 * `byteOffset`, `length`, `BYTES_PER_ELEMENT`, `at()`, `copyWithin()`,
 * `entries()`, `every()`, `fill()`, `filter()`, `find()`, `findIndex()`,
 * `findLast()`, `findLastIndex()`, `forEach()`, `includes()`, `indexOf()`,
 * `join()`, `keys()`, `lastIndexOf()`, `map()`, `reduce()`, `reduceRight()`,
 * `reverse()`, `set()`, `slice()`, `some()`, `sort()`, `subarray()`,
 * `toLocaleString()`, `toReversed()`, `toSorted()`, `toString()`, `values()`,
 * `with()`, and `[Symbol.iterator]()`).
 */
interface Int8Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`1`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Int8Array`.
 */
interface Int8ArrayConstructor {
  /** Size in bytes of each `Int8Array` element (`1`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Int8Array` instances. */
  readonly prototype: Int8Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Int8Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Int8Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Int8Array<ArrayBuffer>;

  /**
   * Creates an `Int8Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Int8Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Int8Array<ArrayBuffer>;

  /**
   * Creates an `Int8Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Int8Array` view.
   * @throws `RangeError` if `byteOffset` or length exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Int8Array<TArrayBuffer>;

  /**
   * Creates a new `Int8Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Int8Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Int8Array<ArrayBuffer>;

  /**
   * Creates a new `Int8Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Int8Array`.
   */
  of(...items: number[]): Int8Array<ArrayBuffer>;
}

/** Global `Int8Array` constructor for signed 8-bit integer views. */
declare var Int8Array: Int8ArrayConstructor;

/**
 * Typed array of unsigned 8-bit integers (`0` to `255`, `BYTES_PER_ELEMENT = 1`),
 * extended with Base64, Base64URL, and hexadecimal
 * encoding/decoding methods.
 *
 * @example
 * ```ts
 * const payload = new TextEncoder().encode("ttunlov-binary");
 * const b64url = payload.toBase64({ alphabet: "base64url", omitPadding: true });
 * const hex = payload.toHex();
 *
 * const fromB64 = Uint8Array.fromBase64(b64url, { alphabet: "base64url" });
 * const fromHex = Uint8Array.fromHex(hex);
 *
 * console.log(`Base64URL: ${b64url}`);
 * console.log(`Hex: ${hex}`);
 * console.log(`Round-trip match: ${fromB64.length === fromHex.length}`);
 *
 * const target = new Uint8Array(4);
 * const progress = target.setFromHex("deadbeef");
 * console.log(`Read ${progress.read} chars, wrote ${progress.written} bytes`);
 * ```
 */
interface Uint8Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`1`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;

  /**
   * Returns the element at `index`, allowing negative integers to count back
   * from the end of the array.
   *
   * @param index Zero-based index (negative values index from the end).
   * @returns The element value, or `undefined` if out of bounds.
   */
  at(index: number): number | undefined;

  /**
   * Copies a sequence of elements within this typed array to `target`.
   *
   * @param target Zero-based destination index.
   * @param start Zero-based start index to copy from.
   * @param end Zero-based exclusive end index.
   * @returns This typed array.
   */
  copyWithin(target: number, start: number, end?: number): this;

  /**
   * Returns an iterator of `[index, value]` pairs for every element.
   *
   * @returns An `ArrayIterator<[number, number]>`.
   */
  entries(): ArrayIterator<[number, number]>;

  /**
   * Tests whether all elements satisfy `predicate`.
   *
   * @param predicate Callback invoked for each element.
   * @param thisArg Optional `this` binding for `predicate`.
   * @returns `true` if `predicate` returns a truthy value for every element.
   */
  every(predicate: (value: number, index: number, array: this) => unknown, thisArg?: any): boolean;

  /**
   * Fills all elements from `start` to `end` with a static `value`.
   *
   * @param value Byte value to fill with.
   * @param start Optional start index (defaults to `0`).
   * @param end Optional exclusive end index (defaults to `length`).
   * @returns This typed array.
   */
  fill(value: number, start?: number, end?: number): this;

  /**
   * Returns a new `Uint8Array` containing all elements for which `predicate`
   * returns a truthy value.
   *
   * @param predicate Callback invoked for each element.
   * @param thisArg Optional `this` binding for `predicate`.
   * @returns A new `Uint8Array` of matching elements.
   */
  filter(
    predicate: (value: number, index: number, array: this) => any,
    thisArg?: any,
  ): Uint8Array<ArrayBuffer>;

  /**
   * Returns the value of the first element matching `predicate`, or `undefined`.
   *
   * @param predicate Callback invoked for each element.
   * @param thisArg Optional `this` binding for `predicate`.
   * @returns Matching element or `undefined`.
   */
  find(
    predicate: (value: number, index: number, obj: this) => boolean,
    thisArg?: any,
  ): number | undefined;

  /**
   * Returns the index of the first element matching `predicate`, or `-1`.
   *
   * @param predicate Callback invoked for each element.
   * @param thisArg Optional `this` binding for `predicate`.
   * @returns Index of matching element, or `-1`.
   */
  findIndex(predicate: (value: number, index: number, obj: this) => boolean, thisArg?: any): number;

  /**
   * Returns the value of the last element matching `predicate`, or `undefined`.
   *
   * @param predicate Callback invoked from the end toward index `0`.
   * @param thisArg Optional `this` binding for `predicate`.
   * @returns Matching element or `undefined`.
   */
  findLast(
    predicate: (value: number, index: number, array: this) => unknown,
    thisArg?: any,
  ): number | undefined;

  /**
   * Returns the index of the last element matching `predicate`, or `-1`.
   *
   * @param predicate Callback invoked from the end toward index `0`.
   * @param thisArg Optional `this` binding for `predicate`.
   * @returns Index of matching element, or `-1`.
   */
  findLastIndex(
    predicate: (value: number, index: number, array: this) => unknown,
    thisArg?: any,
  ): number;

  /**
   * Executes `callbackfn` once for each element in ascending index order.
   *
   * @param callbackfn Callback invoked for each element.
   * @param thisArg Optional `this` binding for `callbackfn`.
   */
  forEach(callbackfn: (value: number, index: number, array: this) => void, thisArg?: any): void;

  /**
   * Determines whether this typed array includes `searchElement`.
   *
   * @param searchElement Value to search for.
   * @param fromIndex Optional index to begin searching at.
   * @returns `true` if found, or `false` otherwise.
   */
  includes(searchElement: number, fromIndex?: number): boolean;

  /**
   * Returns the first index at which `searchElement` is found, or `-1`.
   *
   * @param searchElement Value to locate.
   * @param fromIndex Optional index to start searching from.
   * @returns Zero-based index or `-1`.
   */
  indexOf(searchElement: number, fromIndex?: number): number;

  /**
   * Joins all elements into a string separated by `separator`.
   *
   * @param separator String inserted between elements (defaults to `","`).
   * @returns Joined string.
   */
  join(separator?: string): string;

  /**
   * Returns an iterator over the indices of this typed array.
   *
   * @returns An `ArrayIterator<number>`.
   */
  keys(): ArrayIterator<number>;

  /**
   * Returns the last index at which `searchElement` is found, or `-1`.
   *
   * @param searchElement Value to locate.
   * @param fromIndex Optional index to search backwards from.
   * @returns Zero-based index or `-1`.
   */
  lastIndexOf(searchElement: number, fromIndex?: number): number;

  /**
   * Creates a new `Uint8Array` with the results of calling `callbackfn` on
   * every element.
   *
   * @param callbackfn Mapping callback.
   * @param thisArg Optional `this` binding for `callbackfn`.
   * @returns A new mapped `Uint8Array`.
   */
  map(
    callbackfn: (value: number, index: number, array: this) => number,
    thisArg?: any,
  ): Uint8Array<ArrayBuffer>;

  /**
   * Reduces elements from left to right into a single accumulated value.
   *
   * @param callbackfn Reducer callback.
   * @returns Final accumulated value.
   */
  reduce(
    callbackfn: (
      previousValue: number,
      currentValue: number,
      currentIndex: number,
      array: this,
    ) => number,
  ): number;

  /**
   * Reduces elements from left to right starting with `initialValue`.
   *
   * @param callbackfn Reducer callback.
   * @param initialValue Initial accumulator value.
   * @returns Final accumulated value.
   */
  reduce<U>(
    callbackfn: (previousValue: U, currentValue: number, currentIndex: number, array: this) => U,
    initialValue: U,
  ): U;

  /**
   * Reduces elements from right to left into a single accumulated value.
   *
   * @param callbackfn Reducer callback.
   * @returns Final accumulated value.
   */
  reduceRight(
    callbackfn: (
      previousValue: number,
      currentValue: number,
      currentIndex: number,
      array: this,
    ) => number,
  ): number;

  /**
   * Reduces elements from right to left starting with `initialValue`.
   *
   * @param callbackfn Reducer callback.
   * @param initialValue Initial accumulator value.
   * @returns Final accumulated value.
   */
  reduceRight<U>(
    callbackfn: (previousValue: U, currentValue: number, currentIndex: number, array: this) => U,
    initialValue: U,
  ): U;

  /**
   * Reverses the elements of this typed array in place.
   *
   * @returns This typed array.
   */
  reverse(): this;

  /**
   * Copies values from `array` into this typed array starting at `offset`.
   *
   * @param array Source array-like of values to copy.
   * @param offset Zero-based target index (defaults to `0`).
   * @throws `RangeError` if the source overflows the target bounds.
   */
  set(array: ArrayLike<number>, offset?: number): void;

  /**
   * Decodes Base64 data from `string` directly into `this` `Uint8Array`
   * starting at index `0`, stopping if the buffer fills.
   *
   * @param string Base64-encoded input string.
   * @param options Base64 decoding options.
   * @returns `{ read, written }` counts of input characters consumed and output bytes written.
   * @throws `SyntaxError` if `string` is malformed.
   */
  setFromBase64(string: string, options?: Uint8ArrayBase64Options): Uint8ArraySetFromBase64Result;

  /**
   * Decodes hexadecimal characters from `string` directly into `this`
   * `Uint8Array` starting at index `0`.
   *
   * @param string Hexadecimal string.
   * @returns `{ read, written }` counts of input characters consumed and output bytes written.
   * @throws `SyntaxError` if `string` is malformed.
   * @example
   * ```ts
   * const target = new Uint8Array(4);
   * const progress = target.setFromHex("deadbeef");
   * console.log(`Read ${progress.read} chars, wrote ${progress.written} bytes`);
   * ```
   */
  setFromHex(string: string): Uint8ArraySetFromBase64Result;

  /**
   * Copies a section of this typed array into a newly allocated `Uint8Array`.
   *
   * @param start Zero-based start index (defaults to `0`).
   * @param end Zero-based exclusive end index (defaults to `length`).
   * @returns A new `Uint8Array` containing the copied slice.
   */
  slice(start?: number, end?: number): Uint8Array<ArrayBuffer>;

  /**
   * Tests whether at least one element satisfies `predicate`.
   *
   * @param predicate Callback invoked for each element.
   * @param thisArg Optional `this` binding for `predicate`.
   * @returns `true` if `predicate` returns a truthy value for any element.
   */
  some(predicate: (value: number, index: number, array: this) => unknown, thisArg?: any): boolean;

  /**
   * Sorts the elements of this typed array in place (numerically by default).
   *
   * @param compareFn Optional comparison function.
   * @returns This typed array.
   */
  sort(compareFn?: (a: number, b: number) => number): this;

  /**
   * Returns a new `Uint8Array` view referencing the same underlying
   * `ArrayBuffer` from `begin` (inclusive) to `end` (exclusive).
   *
   * @param begin Zero-based start index (defaults to `0`).
   * @param end Zero-based exclusive end index (defaults to `length`).
   * @returns A new `Uint8Array` view over the same buffer.
   */
  subarray(begin?: number, end?: number): Uint8Array<TArrayBuffer>;

  /**
   * Encodes the bytes of `this` `Uint8Array` into a Base64 or Base64URL string.
   *
   * @param options `{ alphabet?: "base64" | "base64url", omitPadding?: boolean }`.
   * @returns Base64-encoded string.
   * @example
   * ```ts
   * const payload = new TextEncoder().encode("ttunlov-binary");
   * const b64url = payload.toBase64({ alphabet: "base64url", omitPadding: true });
   * console.log(b64url);
   * ```
   */
  toBase64(options?: Uint8ArrayBase64Options): string;

  /**
   * Encodes each byte of `this` `Uint8Array` as two lowercase hexadecimal
   * characters.
   *
   * @returns Lowercase hexadecimal string.
   * @example
   * ```ts
   * const payload = new TextEncoder().encode("ttunlov-binary");
   * console.log(payload.toHex());
   * ```
   */
  toHex(): string;

  /**
   * Returns a new `Uint8Array` with elements in reversed order without
   * mutating the original.
   *
   * @returns A new reversed `Uint8Array`.
   */
  toReversed(): Uint8Array<ArrayBuffer>;

  /**
   * Returns a new `Uint8Array` with elements sorted without mutating the
   * original.
   *
   * @param compareFn Optional comparison function.
   * @returns A new sorted `Uint8Array`.
   */
  toSorted(compareFn?: (a: number, b: number) => number): Uint8Array<ArrayBuffer>;

  /**
   * Returns an iterator over the element values of this typed array.
   *
   * @returns An `ArrayIterator<number>`.
   */
  values(): ArrayIterator<number>;

  /**
   * Returns a new `Uint8Array` with the element at `index` replaced by `value`
   * without mutating the original.
   *
   * @param index Zero-based index (negative values index from the end).
   * @param value Replacement byte value.
   * @returns A new `Uint8Array` with the updated element.
   */
  with(index: number, value: number): Uint8Array<ArrayBuffer>;

  /**
   * Returns an iterator over the element values of this typed array.
   *
   * @returns An `ArrayIterator<number>`.
   */
  [Symbol.iterator](): ArrayIterator<number>;
}

/**
 * Constructor interface for `Uint8Array`.
 */
interface Uint8ArrayConstructor {
  /** Size in bytes of each `Uint8Array` element (`1`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Uint8Array` instances. */
  readonly prototype: Uint8Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Uint8Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Uint8Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Uint8Array<ArrayBuffer>;

  /**
   * Creates a `Uint8Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Uint8Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Uint8Array<ArrayBuffer>;

  /**
   * Creates a `Uint8Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (defaults to `0`).
   * @param length Number of elements (defaults to remaining bytes).
   * @returns A new `Uint8Array` view.
   * @throws `RangeError` if `byteOffset` or length exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Uint8Array<TArrayBuffer>;

  /**
   * Creates a new `Uint8Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Uint8Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Uint8Array<ArrayBuffer>;

  /**
   * Decodes a Base64 or Base64URL string into a newly allocated `Uint8Array`.
   *
   * @param string Base64-encoded input string.
   * @param options `{ alphabet?: "base64" | "base64url", lastChunkHandling?: "loose" | "strict" | "stop-before-partial" }`.
   * @returns Decoded `Uint8Array`.
   * @throws `SyntaxError` if the input contains invalid Base64 characters or violates `lastChunkHandling`.
   * @throws `TypeError` if `string` is not a string.
   * @example
   * ```ts
   * const bytes = Uint8Array.fromBase64("dHR1bmxvdg", { alphabet: "base64url" });
   * console.log(bytes.length);
   * ```
   */
  fromBase64(string: string, options?: Uint8ArrayBase64Options): Uint8Array<ArrayBuffer>;

  /**
   * Decodes an even-length hexadecimal string (`0-9`, `a-f`, `A-F`) into a
   * newly allocated `Uint8Array`.
   *
   * @param string Hexadecimal string.
   * @returns Decoded `Uint8Array`.
   * @throws `SyntaxError` if `string` has odd length or contains non-hexadecimal characters.
   * @throws `TypeError` if `string` is not a string.
   * @example
   * ```ts
   * const bytes = Uint8Array.fromHex("deadbeef");
   * console.log(bytes.length); // 4
   * ```
   */
  fromHex(string: string): Uint8Array<ArrayBuffer>;

  /**
   * Creates a new `Uint8Array` with a variable number of arguments.
   *
   * @param items Byte values to include in the new typed array.
   * @returns A new `Uint8Array`.
   */
  of(...items: number[]): Uint8Array<ArrayBuffer>;
}

/** Global `Uint8Array` constructor for unsigned 8-bit integer views with Base64/Hex support. */
declare var Uint8Array: Uint8ArrayConstructor;

/**
 * Typed array of unsigned 8-bit integers (`0` to `255`, `BYTES_PER_ELEMENT = 1`)
 * that clamps out-of-range assignments to `0` or `255` instead of wrapping
 * modulo `256`.
 */
interface Uint8ClampedArray<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`1`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Uint8ClampedArray`.
 */
interface Uint8ClampedArrayConstructor {
  /** Size in bytes of each `Uint8ClampedArray` element (`1`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Uint8ClampedArray` instances. */
  readonly prototype: Uint8ClampedArray<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Uint8ClampedArray` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Uint8ClampedArray`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Uint8ClampedArray<ArrayBuffer>;

  /**
   * Creates a `Uint8ClampedArray` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Uint8ClampedArray`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Uint8ClampedArray<ArrayBuffer>;

  /**
   * Creates a `Uint8ClampedArray` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (defaults to `0`).
   * @param length Number of elements (defaults to remaining bytes).
   * @returns A new `Uint8ClampedArray` view.
   * @throws `RangeError` if `byteOffset` or length exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Uint8ClampedArray<TArrayBuffer>;

  /**
   * Creates a new `Uint8ClampedArray` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Uint8ClampedArray`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Uint8ClampedArray<ArrayBuffer>;

  /**
   * Creates a new `Uint8ClampedArray` with a variable number of arguments.
   *
   * @param items Values to clamp and include in the new typed array.
   * @returns A new `Uint8ClampedArray`.
   */
  of(...items: number[]): Uint8ClampedArray<ArrayBuffer>;
}

/** Global `Uint8ClampedArray` constructor for clamped unsigned 8-bit integer views. */
declare var Uint8ClampedArray: Uint8ClampedArrayConstructor;

/**
 * Typed array of signed 16-bit integers (`-32768` to `32767`,
 * `BYTES_PER_ELEMENT = 2`).
 */
interface Int16Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`2`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Int16Array`.
 */
interface Int16ArrayConstructor {
  /** Size in bytes of each `Int16Array` element (`2`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Int16Array` instances. */
  readonly prototype: Int16Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Int16Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Int16Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Int16Array<ArrayBuffer>;

  /**
   * Creates an `Int16Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Int16Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Int16Array<ArrayBuffer>;

  /**
   * Creates an `Int16Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `2`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Int16Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `2` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Int16Array<TArrayBuffer>;

  /**
   * Creates a new `Int16Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Int16Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Int16Array<ArrayBuffer>;

  /**
   * Creates a new `Int16Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Int16Array`.
   */
  of(...items: number[]): Int16Array<ArrayBuffer>;
}

/** Global `Int16Array` constructor for signed 16-bit integer views. */
declare var Int16Array: Int16ArrayConstructor;

/**
 * Typed array of unsigned 16-bit integers (`0` to `65535`,
 * `BYTES_PER_ELEMENT = 2`).
 */
interface Uint16Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`2`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Uint16Array`.
 */
interface Uint16ArrayConstructor {
  /** Size in bytes of each `Uint16Array` element (`2`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Uint16Array` instances. */
  readonly prototype: Uint16Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Uint16Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Uint16Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Uint16Array<ArrayBuffer>;

  /**
   * Creates a `Uint16Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Uint16Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Uint16Array<ArrayBuffer>;

  /**
   * Creates a `Uint16Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `2`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Uint16Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `2` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Uint16Array<TArrayBuffer>;

  /**
   * Creates a new `Uint16Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Uint16Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Uint16Array<ArrayBuffer>;

  /**
   * Creates a new `Uint16Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Uint16Array`.
   */
  of(...items: number[]): Uint16Array<ArrayBuffer>;
}

/** Global `Uint16Array` constructor for unsigned 16-bit integer views. */
declare var Uint16Array: Uint16ArrayConstructor;

/**
 * Typed array of signed 32-bit integers (`-2147483648` to `2147483647`,
 * `BYTES_PER_ELEMENT = 4`).
 */
interface Int32Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`4`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Int32Array`.
 */
interface Int32ArrayConstructor {
  /** Size in bytes of each `Int32Array` element (`4`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Int32Array` instances. */
  readonly prototype: Int32Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Int32Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Int32Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Int32Array<ArrayBuffer>;

  /**
   * Creates an `Int32Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Int32Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Int32Array<ArrayBuffer>;

  /**
   * Creates an `Int32Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `4`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Int32Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `4` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Int32Array<TArrayBuffer>;

  /**
   * Creates a new `Int32Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Int32Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Int32Array<ArrayBuffer>;

  /**
   * Creates a new `Int32Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Int32Array`.
   */
  of(...items: number[]): Int32Array<ArrayBuffer>;
}

/** Global `Int32Array` constructor for signed 32-bit integer views. */
declare var Int32Array: Int32ArrayConstructor;

/**
 * Typed array of unsigned 32-bit integers (`0` to `4294967295`,
 * `BYTES_PER_ELEMENT = 4`).
 */
interface Uint32Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`4`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Uint32Array`.
 */
interface Uint32ArrayConstructor {
  /** Size in bytes of each `Uint32Array` element (`4`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Uint32Array` instances. */
  readonly prototype: Uint32Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Uint32Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Uint32Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Uint32Array<ArrayBuffer>;

  /**
   * Creates a `Uint32Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Uint32Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Uint32Array<ArrayBuffer>;

  /**
   * Creates a `Uint32Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `4`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Uint32Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `4` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Uint32Array<TArrayBuffer>;

  /**
   * Creates a new `Uint32Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Uint32Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Uint32Array<ArrayBuffer>;

  /**
   * Creates a new `Uint32Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Uint32Array`.
   */
  of(...items: number[]): Uint32Array<ArrayBuffer>;
}

/** Global `Uint32Array` constructor for unsigned 32-bit integer views. */
declare var Uint32Array: Uint32ArrayConstructor;

/**
 * Typed array of 16-bit half-precision floating-point numbers
 * (`BYTES_PER_ELEMENT = 2`). Values assigned to elements are rounded to the
 * nearest 16-bit float value (matching `Math.f16round()`).
 *
 * @example
 * ```ts
 * const weights = Float16Array.from([1.0, 0.5, 0.3333333]);
 * console.log(weights.byteLength); // 6
 * console.log(weights[2]); // ~0.333251953125
 * ```
 */
interface Float16Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`2`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Float16Array`.
 */
interface Float16ArrayConstructor {
  /** Size in bytes of each `Float16Array` element (`2`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Float16Array` instances. */
  readonly prototype: Float16Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Float16Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Float16Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Float16Array<ArrayBuffer>;

  /**
   * Creates a `Float16Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Float16Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Float16Array<ArrayBuffer>;

  /**
   * Creates a `Float16Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `2`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Float16Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `2` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Float16Array<TArrayBuffer>;

  /**
   * Creates a new `Float16Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Float16Array`.
   * @example
   * ```ts
   * const weights = Float16Array.from([1.0, 0.5, 0.3333333]);
   * console.log(weights.byteLength); // 6
   * console.log(weights[2]); // ~0.333251953125
   * ```
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Float16Array<ArrayBuffer>;

  /**
   * Creates a new `Float16Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Float16Array`.
   */
  of(...items: number[]): Float16Array<ArrayBuffer>;
}

/** Global `Float16Array` constructor for 16-bit half-precision float views. */
declare var Float16Array: Float16ArrayConstructor;

/**
 * Typed array of 32-bit single-precision floating-point numbers
 * (`BYTES_PER_ELEMENT = 4`).
 */
interface Float32Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`4`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Float32Array`.
 */
interface Float32ArrayConstructor {
  /** Size in bytes of each `Float32Array` element (`4`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Float32Array` instances. */
  readonly prototype: Float32Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Float32Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Float32Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Float32Array<ArrayBuffer>;

  /**
   * Creates a `Float32Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Float32Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Float32Array<ArrayBuffer>;

  /**
   * Creates a `Float32Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `4`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Float32Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `4` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Float32Array<TArrayBuffer>;

  /**
   * Creates a new `Float32Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Float32Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Float32Array<ArrayBuffer>;

  /**
   * Creates a new `Float32Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Float32Array`.
   */
  of(...items: number[]): Float32Array<ArrayBuffer>;
}

/** Global `Float32Array` constructor for 32-bit single-precision float views. */
declare var Float32Array: Float32ArrayConstructor;

/**
 * Typed array of 64-bit double-precision floating-point numbers
 * (`BYTES_PER_ELEMENT = 8`).
 */
interface Float64Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`8`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `Float64Array`.
 */
interface Float64ArrayConstructor {
  /** Size in bytes of each `Float64Array` element (`8`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `Float64Array` instances. */
  readonly prototype: Float64Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `Float64Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `Float64Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): Float64Array<ArrayBuffer>;

  /**
   * Creates a `Float64Array` populated from an array-like or iterable of numbers.
   *
   * @param array Source array-like or iterable.
   * @returns A new `Float64Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<number> | Iterable<number>): Float64Array<ArrayBuffer>;

  /**
   * Creates a `Float64Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `8`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `Float64Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `8` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): Float64Array<TArrayBuffer>;

  /**
   * Creates a new `Float64Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `Float64Array`.
   */
  from(arrayLike: ArrayLike<number> | Iterable<number>): Float64Array<ArrayBuffer>;

  /**
   * Creates a new `Float64Array` with a variable number of arguments.
   *
   * @param items Elements to include in the new typed array.
   * @returns A new `Float64Array`.
   */
  of(...items: number[]): Float64Array<ArrayBuffer>;
}

/** Global `Float64Array` constructor for 64-bit double-precision float views. */
declare var Float64Array: Float64ArrayConstructor;

/**
 * Typed array of two's-complement signed 64-bit integers (`-2^63` to `2^63 - 1`)
 * represented as `bigint` values (`BYTES_PER_ELEMENT = 8`).
 */
interface BigInt64Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`8`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `BigInt64Array`.
 */
interface BigInt64ArrayConstructor {
  /** Size in bytes of each `BigInt64Array` element (`8`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `BigInt64Array` instances. */
  readonly prototype: BigInt64Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `BigInt64Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `BigInt64Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): BigInt64Array<ArrayBuffer>;

  /**
   * Creates a `BigInt64Array` populated from an array-like or iterable of `bigint` values.
   *
   * @param array Source array-like or iterable.
   * @returns A new `BigInt64Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<bigint> | Iterable<bigint>): BigInt64Array<ArrayBuffer>;

  /**
   * Creates a `BigInt64Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `8`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `BigInt64Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `8` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): BigInt64Array<TArrayBuffer>;

  /**
   * Creates a new `BigInt64Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `BigInt64Array`.
   */
  from(arrayLike: ArrayLike<bigint> | Iterable<bigint>): BigInt64Array<ArrayBuffer>;

  /**
   * Creates a new `BigInt64Array` with a variable number of arguments.
   *
   * @param items `bigint` values to include in the new typed array.
   * @returns A new `BigInt64Array`.
   */
  of(...items: bigint[]): BigInt64Array<ArrayBuffer>;
}

/** Global `BigInt64Array` constructor for signed 64-bit `bigint` views. */
declare var BigInt64Array: BigInt64ArrayConstructor;

/**
 * Typed array of unsigned 64-bit integers (`0n` to `2^64 - 1`) represented as
 * `bigint` values (`BYTES_PER_ELEMENT = 8`).
 */
interface BigUint64Array<TArrayBuffer extends ArrayBufferLike = ArrayBufferLike> {
  /** Underlying `ArrayBuffer` referenced by this typed array. */
  readonly buffer: TArrayBuffer;
  /** Length in bytes of this typed array. */
  readonly byteLength: number;
  /** Byte offset from the start of `buffer`. */
  readonly byteOffset: number;
  /** Size in bytes of each element (`8`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Number of elements in this typed array. */
  readonly length: number;
}

/**
 * Constructor interface for `BigUint64Array`.
 */
interface BigUint64ArrayConstructor {
  /** Size in bytes of each `BigUint64Array` element (`8`). */
  readonly BYTES_PER_ELEMENT: number;
  /** Prototype object for `BigUint64Array` instances. */
  readonly prototype: BigUint64Array<ArrayBufferLike>;

  /**
   * Allocates a zero-initialized `BigUint64Array` with `length` elements.
   *
   * @param length Number of elements (defaults to `0`).
   * @returns A new `BigUint64Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (length?: number): BigUint64Array<ArrayBuffer>;

  /**
   * Creates a `BigUint64Array` populated from an array-like or iterable of `bigint` values.
   *
   * @param array Source array-like or iterable.
   * @returns A new `BigUint64Array`.
   * @throws `TypeError` if called without `new`.
   */
  new (array: ArrayLike<bigint> | Iterable<bigint>): BigUint64Array<ArrayBuffer>;

  /**
   * Creates a `BigUint64Array` view over an existing `ArrayBuffer`.
   *
   * @param buffer Underlying `ArrayBuffer`.
   * @param byteOffset Start offset in bytes (must be a multiple of `8`, defaults to `0`).
   * @param length Number of elements (defaults to remaining elements).
   * @returns A new `BigUint64Array` view.
   * @throws `RangeError` if `byteOffset` is not a multiple of `8` or exceeds buffer bounds.
   * @throws `TypeError` if called without `new`.
   */
  new <TArrayBuffer extends ArrayBufferLike = ArrayBuffer>(
    buffer: TArrayBuffer,
    byteOffset?: number,
    length?: number,
  ): BigUint64Array<TArrayBuffer>;

  /**
   * Creates a new `BigUint64Array` from an array-like or iterable object.
   *
   * @param arrayLike Source array-like or iterable.
   * @returns A new `BigUint64Array`.
   */
  from(arrayLike: ArrayLike<bigint> | Iterable<bigint>): BigUint64Array<ArrayBuffer>;

  /**
   * Creates a new `BigUint64Array` with a variable number of arguments.
   *
   * @param items `bigint` values to include in the new typed array.
   * @returns A new `BigUint64Array`.
   */
  of(...items: bigint[]): BigUint64Array<ArrayBuffer>;
}

/** Global `BigUint64Array` constructor for unsigned 64-bit `bigint` views. */
declare var BigUint64Array: BigUint64ArrayConstructor;
