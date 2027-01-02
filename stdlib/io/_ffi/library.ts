/**
 * Shared-library opening and symbol binding implementation for `ttunlov:io/ffi`.
 *
 * @module ttunlov:io/_ffi/library
 * @internal
 */
import type {
  BoundFFIFunction,
  BoundFFISymbols,
  FFILibrary,
  FFIPointer,
  FFISymbolDefinition,
} from "ttunlov:io/_ffi/types";
import { createBoundFunction } from "ttunlov:io/_ffi/callbacks";
import { ffiChannel, toFFIPointer } from "ttunlov:io/_ffi/marshaling";
import { FFIError } from "ttunlov:io/_ffi/types";

/**
 * Opens a native shared library (`.so`, `.dylib`, or `.dll`) and optionally binds a declarative
 * table of C symbols.
 *
 * @supports native linux macos windows
 * @param path Shared library path or platform soname (for example `"libm.so.6"`).
 * @param symbols Optional map of symbol definitions to bind upfront.
 * @returns `FFILibrary` handle implementing `Disposable`.
 * @throws `FFIError` When the library cannot be opened or a declared symbol cannot be resolved.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 *
 * @example
 * ```ts
 * import { FFI_TYPE, openLibrary } from "ttunlov:io/ffi";
 *
 * using libm = openLibrary("libm.so.6", {
 *   sqrt: { parameters: [FFI_TYPE.f64], result: FFI_TYPE.f64 },
 * });
 * console.log(libm.symbols.sqrt(144)); // 12
 * ```
 */
export function openLibrary<
  const T extends Readonly<Record<string, FFISymbolDefinition>> = Readonly<Record<string, never>>,
>(path: string, symbols?: T): FFILibrary<T> {
  const rawCreated: unknown = ffiChannel.call("open_library", {
    path,
  });
  const libraryId: unknown =
    typeof rawCreated === "object" && rawCreated !== null
      ? Reflect.get(rawCreated, "libraryId")
      : undefined;
  if (typeof libraryId !== "number") {
    throw new FFIError("Invalid open_library response from native bridge");
  }
  let isDisposed = false;
  const isDisposedRef = (): boolean => isDisposed;

  const getSymbolPointerRaw = (name: string): FFIPointer | null => {
    const rawResponse: unknown = ffiChannel.call("get_symbol_pointer", {
      libraryId,
      name,
    });
    const rawPointer: unknown =
      typeof rawResponse === "object" && rawResponse !== null
        ? Reflect.get(rawResponse, "pointer")
        : null;
    return toFFIPointer(typeof rawPointer === "string" ? rawPointer : null);
  };

  const assertOpen = (): void => {
    if (isDisposed) {
      throw new FFIError("FFI library handle has been disposed");
    }
  };

  const bindResolved = <const TDef extends FFISymbolDefinition>(
    name: string,
    definition: TDef,
  ): BoundFFIFunction<TDef> => {
    const targetSymbol = definition.symbolName ?? name;
    if (getSymbolPointerRaw(targetSymbol) === null) {
      throw new FFIError(`Symbol '${targetSymbol}' not found in library '${path}'`);
    }
    return createBoundFunction(libraryId, isDisposedRef, targetSymbol, definition);
  };

  const boundSymbols: Record<string, unknown> = {};
  if (symbols !== undefined) {
    try {
      for (const [key, definition] of Object.entries(symbols)) {
        boundSymbols[key] = bindResolved(key, definition);
      }
    } catch (error) {
      isDisposed = true;
      ffiChannel.call("close_library", { libraryId });
      throw error;
    }
  }

  return {
    path,
    get disposed(): boolean {
      return isDisposed;
    },
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- boundSymbols contains one bindResolved entry for every key in symbols
    symbols: boundSymbols as BoundFFISymbols<T>,
    hasSymbol(name: string): boolean {
      assertOpen();
      return getSymbolPointerRaw(name) !== null;
    },
    getSymbolPointer(name: string): FFIPointer | null {
      assertOpen();
      return getSymbolPointerRaw(name);
    },
    bindFunction<const TDef extends FFISymbolDefinition>(
      name: string,
      definition: TDef,
    ): BoundFFIFunction<TDef> {
      assertOpen();
      return bindResolved(name, definition);
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      ffiChannel.call("close_library", { libraryId });
    },
  };
}
