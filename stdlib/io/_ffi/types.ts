/**
 * Shared types, constants, and error classes for `ttunlov:io/ffi`.
 *
 * @module ttunlov:io/_ffi/types
 * @internal
 */
import type { Disposable } from "ttunlov:shared/types";
import { IOError } from "ttunlov:io/errors";

/**
 * Thrown when loading a shared library, resolving a symbol, allocating native
 * memory, or invoking a native C-ABI function fails.
 *
 * @example
 * ```ts
 * import { FFIError } from "ttunlov:io/ffi";
 *
 * const error = new FFIError("Failed to open shared library");
 * ```
 */
export class FFIError extends IOError {
  public constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "FFIError";
  }
}

/**
 * Supported C-ABI scalar, pointer, buffer, and C-string types.
 *
 * @example
 * ```ts
 * import { FFI_TYPE, openLibrary } from "ttunlov:io/ffi";
 *
 * using mathLibrary = openLibrary("libm.so.6", {
 *   fabs: { parameters: [FFI_TYPE.f64], result: FFI_TYPE.f64 },
 * });
 * console.log(mathLibrary.symbols.fabs(-4.5));
 * ```
 */
export const FFI_TYPE: {
  readonly void: "void";
  readonly bool: "bool";
  readonly i8: "i8";
  readonly u8: "u8";
  readonly i16: "i16";
  readonly u16: "u16";
  readonly i32: "i32";
  readonly u32: "u32";
  readonly i64: "i64";
  readonly u64: "u64";
  readonly isize: "isize";
  readonly usize: "usize";
  readonly f32: "f32";
  readonly f64: "f64";
  readonly pointer: "pointer";
  readonly buffer: "buffer";
  readonly cstring: "cstring";
} = {
  void: "void",
  bool: "bool",
  i8: "i8",
  u8: "u8",
  i16: "i16",
  u16: "u16",
  i32: "i32",
  u32: "u32",
  i64: "i64",
  u64: "u64",
  isize: "isize",
  usize: "usize",
  f32: "f32",
  f64: "f64",
  pointer: "pointer",
  buffer: "buffer",
  cstring: "cstring",
} as const;

/**
 * Union of supported `FFI_TYPE` tokens.
 *
 * @example
 * ```ts
 * import type { FFIType } from "ttunlov:io/ffi";
 * import { FFI_TYPE } from "ttunlov:io/ffi";
 *
 * const scalarType: FFIType = FFI_TYPE.i32;
 * console.log(scalarType);
 * ```
 */
export type FFIType = (typeof FFI_TYPE)[keyof typeof FFI_TYPE];

/**
 * Opaque non-null native memory address (`null` represents a C `NULL` pointer).
 *
 * @example
 * ```ts
 * import type { FFIPointer } from "ttunlov:io/ffi";
 * import { allocateMemory } from "ttunlov:io/ffi";
 *
 * using memory = allocateMemory(16);
 * const address: FFIPointer = memory.pointer;
 * console.log(address !== null);
 * ```
 */
export type FFIPointer = bigint & { readonly __brand: "FFIPointer" };

/**
 * Maps an `FFIType` token to the JavaScript argument type accepted by a bound C function.
 *
 * @example
 * ```ts
 * import type { FFIArgumentType } from "ttunlov:io/ffi";
 *
 * const countArgument: FFIArgumentType<"i32"> = 42;
 * console.log(countArgument);
 * ```
 */
export type FFIArgumentType<T extends FFIType> = T extends "void"
  ? never
  : T extends "bool"
    ? boolean
    : T extends "i8" | "u8" | "i16" | "u16" | "i32" | "u32" | "f32" | "f64"
      ? number
      : T extends "i64" | "u64" | "isize" | "usize"
        ? bigint | number
        : T extends "pointer"
          ? FFIPointer | null
          : T extends "buffer"
            ? Uint8Array | null
            : T extends "cstring"
              ? string | null
              : never;

/**
 * Maps an `FFIType` token to the JavaScript return type produced by a bound C function.
 *
 * @example
 * ```ts
 * import type { FFIReturnType } from "ttunlov:io/ffi";
 *
 * const exitCode: FFIReturnType<"i32"> = 0;
 * console.log(exitCode);
 * ```
 */
export type FFIReturnType<T extends FFIType> = T extends "void"
  ? void
  : T extends "bool"
    ? boolean
    : T extends "i8" | "u8" | "i16" | "u16" | "i32" | "u32" | "f32" | "f64"
      ? number
      : T extends "i64" | "u64" | "isize" | "usize"
        ? bigint
        : T extends "pointer" | "buffer"
          ? FFIPointer | null
          : T extends "cstring"
            ? string | null
            : never;

/**
 * Maps a tuple of `FFIType` parameter tokens to the corresponding JS parameter tuple.
 *
 * @example
 * ```ts
 * import type { FFIParameterTuple } from "ttunlov:io/ffi";
 *
 * const pair: FFIParameterTuple<["f64", "f64"]> = [3, 4];
 * console.log(pair);
 * ```
 */
export type FFIParameterTuple<T extends readonly FFIType[]> = T extends readonly []
  ? readonly []
  : T extends readonly [infer Head extends FFIType, ...infer Tail extends readonly FFIType[]]
    ? readonly [FFIArgumentType<Head>, ...FFIParameterTuple<Tail>]
    : readonly FFIArgumentType<T[number]>[];

/**
 * Signature definition for a C function bound via `openLibrary()` or `library.bindFunction()`.
 *
 * @example
 * ```ts
 * import type { FFISymbolDefinition } from "ttunlov:io/ffi";
 * import { FFI_TYPE } from "ttunlov:io/ffi";
 *
 * const sqrtDefinition: FFISymbolDefinition = {
 *   parameters: [FFI_TYPE.f64],
 *   result: FFI_TYPE.f64,
 * };
 * console.log(sqrtDefinition.result);
 * ```
 */
export interface FFISymbolDefinition {
  /** When `true`, executes the C call on a background worker thread and returns a `Promise`. */
  readonly isAsync?: boolean;
  /** Ordered C parameter types. */
  readonly parameters: readonly FFIType[];
  /** C return type (`FFI_TYPE.void` when the function returns nothing). */
  readonly result: FFIType;
  /** Optional C symbol name override when it differs from the JavaScript key. */
  readonly symbolName?: string;
}

/**
 * Signature definition for a JS-to-C callback created via `createCallback()`.
 *
 * @example
 * ```ts
 * import type { FFICallbackDefinition } from "ttunlov:io/ffi";
 * import { FFI_TYPE } from "ttunlov:io/ffi";
 *
 * const callbackDefinition: FFICallbackDefinition = {
 *   parameters: [FFI_TYPE.i32, FFI_TYPE.i32],
 *   result: FFI_TYPE.i32,
 * };
 * console.log(callbackDefinition.parameters.length);
 * ```
 */
export interface FFICallbackDefinition {
  /** Ordered C parameter types passed into the JavaScript callback. */
  readonly parameters: readonly FFIType[];
  /** C return type returned from the JavaScript callback. */
  readonly result: FFIType;
}

/**
 * Strongly typed JavaScript callable produced for a single `FFISymbolDefinition`.
 *
 * @example
 * ```ts
 * import type { BoundFFIFunction } from "ttunlov:io/ffi";
 * import { FFI_TYPE, openLibrary } from "ttunlov:io/ffi";
 *
 * using mathLibrary = openLibrary("libm.so.6");
 * const squareRoot: BoundFFIFunction<{
 *   readonly parameters: readonly [typeof FFI_TYPE.f64];
 *   readonly result: typeof FFI_TYPE.f64;
 * }> = mathLibrary.bindFunction("sqrt", {
 *   parameters: [FFI_TYPE.f64],
 *   result: FFI_TYPE.f64,
 * });
 * console.log(squareRoot(81));
 * ```
 */
export type BoundFFIFunction<TDef extends FFISymbolDefinition> = TDef["isAsync"] extends true
  ? (...args: FFIParameterTuple<TDef["parameters"]>) => Promise<FFIReturnType<TDef["result"]>>
  : (...args: FFIParameterTuple<TDef["parameters"]>) => FFIReturnType<TDef["result"]>;

/**
 * Record of bound JavaScript callables matching the `symbols` map passed to `openLibrary()`.
 *
 * @example
 * ```ts
 * import type { BoundFFISymbols } from "ttunlov:io/ffi";
 * import { FFI_TYPE, openLibrary } from "ttunlov:io/ffi";
 *
 * const symbols = {
 *   sqrt: { parameters: [FFI_TYPE.f64], result: FFI_TYPE.f64 },
 * } as const;
 * using mathLibrary = openLibrary("libm.so.6", symbols);
 * const bound: BoundFFISymbols<typeof symbols> = mathLibrary.symbols;
 * console.log(bound.sqrt(25));
 * ```
 */
export type BoundFFISymbols<T extends Readonly<Record<string, FFISymbolDefinition>>> = {
  readonly [K in keyof T]: BoundFFIFunction<T[K]>;
};

/**
 * Handle to an opened native shared library returned by `openLibrary()`.
 *
 * @example
 * ```ts
 * import type { FFILibrary } from "ttunlov:io/ffi";
 * import { openLibrary } from "ttunlov:io/ffi";
 *
 * using library: FFILibrary = openLibrary("libm.so.6");
 * console.log(library.hasSymbol("sqrt"));
 * ```
 */
export interface FFILibrary<
  T extends Readonly<Record<string, FFISymbolDefinition>> = Readonly<Record<string, never>>,
> extends Disposable {
  /** `true` once the library handle has been disposed. */
  readonly disposed: boolean;
  /** Path or library name passed to `openLibrary()`. */
  readonly path: string;
  /** Pre-bound C functions declared when opening the library. */
  readonly symbols: BoundFFISymbols<T>;
  /**
   * Binds a C function symbol dynamically on this library handle.
   *
   * @param name Exported symbol name to bind.
   * @param definition Parameter and return type signature for the symbol.
   * @returns Typed callable binding for the native function.
   */
  bindFunction<const TDef extends FFISymbolDefinition>(
    name: string,
    definition: TDef,
  ): BoundFFIFunction<TDef>;
  /**
   * Resolves `name` to its raw native address.
   *
   * @param name Exported symbol name to look up.
   * @returns Raw native address pointer, or `null` if not found.
   */
  getSymbolPointer(name: string): FFIPointer | null;
  /**
   * Checks whether `name` resolves to a symbol in this library.
   *
   * @param name Exported symbol name to check.
   * @returns `true` if `name` resolves to a symbol in this library.
   */
  hasSymbol(name: string): boolean;
}

/**
 * Handle to a native C function pointer that invokes a JavaScript callback on the calling thread.
 *
 * @example
 * ```ts
 * import type { FFICallback } from "ttunlov:io/ffi";
 * import { createCallback, FFI_TYPE } from "ttunlov:io/ffi";
 *
 * using callback: FFICallback = createCallback(
 *   { parameters: [FFI_TYPE.i32], result: FFI_TYPE.i32 },
 *   (input) => input + 1,
 * );
 * console.log(callback.disposed);
 * ```
 */
export interface FFICallback extends Disposable {
  /** `true` once the callback trampoline has been released. */
  readonly disposed: boolean;
  /** C function pointer to pass to native libraries. */
  readonly pointer: FFIPointer;
}

/**
 * Handle to a zero-initialized native memory allocation returned by `allocateMemory()`.
 *
 * @example
 * ```ts
 * import type { FFIMemory } from "ttunlov:io/ffi";
 * import { allocateMemory } from "ttunlov:io/ffi";
 *
 * using memory: FFIMemory = allocateMemory(32);
 * console.log(memory.byteLength);
 * ```
 */
export interface FFIMemory extends Disposable {
  /** Size of the allocation in bytes. */
  readonly byteLength: number;
  /** `true` once the native allocation has been freed. */
  readonly disposed: boolean;
  /** Base address of the native allocation. */
  readonly pointer: FFIPointer;
}
