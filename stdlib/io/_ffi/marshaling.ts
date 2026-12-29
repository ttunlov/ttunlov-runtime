/**
 * Native FFI host channel, wire marshaling, buffer staging, and raw memory operations.
 *
 * @module
 * @internal
 */
import type { FFIMemory, FFIPointer, FFIType } from "ttunlov:io/_ffi/types";
import { FFI_TYPE, FFIError } from "ttunlov:io/_ffi/types";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

declare const $ttunlov_io_ffi_bridge: __TtunlovHostChannelBridge;

export interface FFIHostChannel {
  call<TResponse = unknown>(operation: string, payload: unknown): TResponse;
  callBinary(operation: string, payload: unknown, inputBytes?: Uint8Array): Uint8Array;
  onEvents(): void;
  request<TResponse = unknown>(operation: string, payload: unknown): Promise<TResponse>;
  setCallback<TPayload = unknown>(handler: (payload: TPayload) => unknown): void;
}

export interface StagedBuffer {
  readonly allocation: FFIMemory;
  readonly target: Uint8Array;
}

export const ffiChannel: FFIHostChannel = $ttunlov_create_host_channel($ttunlov_io_ffi_bridge, {
  defaultErrorName: "FFIError",
  autoSettleRequests: true,
  errorConstructors: {
    Error,
    FFIError,
    RangeError,
    TypeError,
    UnsupportedPlatformError,
  },
});

let isEventDispatcherRegistered = false;

export function hasFFIBridge(): boolean {
  return typeof $ttunlov_io_ffi_bridge !== "undefined";
}

export function ensureEventDispatcher(): void {
  if (isEventDispatcherRegistered || !hasFFIBridge()) {
    return;
  }
  isEventDispatcherRegistered = true;
  ffiChannel.onEvents();
}

export function toFFIPointer(raw: string | null | undefined): FFIPointer | null {
  if (raw === null || raw === undefined || raw.length === 0 || raw === "0") {
    return null;
  }
  return BigInt(raw) as FFIPointer;
}

const BIGINT_FFI_TYPES = new Set<FFIType>([
  FFI_TYPE.i64,
  FFI_TYPE.u64,
  FFI_TYPE.isize,
  FFI_TYPE.usize,
]);

export function encodeWireArgument(paramType: FFIType, value: unknown): unknown {
  if (
    paramType === FFI_TYPE.pointer ||
    paramType === FFI_TYPE.buffer ||
    paramType === FFI_TYPE.cstring
  ) {
    return value === null || value === undefined ? null : String(value);
  }
  if (BIGINT_FFI_TYPES.has(paramType)) {
    return typeof value === "bigint" ? value.toString() : String(value);
  }
  if (paramType === FFI_TYPE.f32 || paramType === FFI_TYPE.f64) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : String(numeric);
  }
  return value;
}

export function decodeWireValue(valueType: FFIType, raw: unknown): unknown {
  if (valueType === FFI_TYPE.void) {
    return undefined;
  }
  if (valueType === FFI_TYPE.bool) {
    return Boolean(raw);
  }
  if (BIGINT_FFI_TYPES.has(valueType)) {
    return typeof raw === "string" || typeof raw === "number" ? BigInt(raw) : 0n;
  }
  if (valueType === FFI_TYPE.f32 || valueType === FFI_TYPE.f64) {
    return Number(raw);
  }
  if (valueType === FFI_TYPE.pointer || valueType === FFI_TYPE.buffer) {
    return typeof raw === "string" ? toFFIPointer(raw) : null;
  }
  if (valueType === FFI_TYPE.cstring) {
    return typeof raw === "string" ? raw : null;
  }
  return Number(raw);
}

/**
 * Allocates a zero-initialized native memory block tracked by a `Disposable` handle.
 *
 * @supports native linux macos windows
 * @param byteLength Number of bytes to allocate (must be greater than `0`).
 * @returns `FFIMemory` handle exposing `pointer` and `byteLength`.
 * @throws `RangeError` When `byteLength` is less than or equal to `0`.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 *
 * @example
 * ```ts
 * import { allocateMemory, readBytes, writeBytes } from "ttunlov:io/ffi";
 *
 * using memory = allocateMemory(4);
 * writeBytes(memory.pointer, new Uint8Array([1, 2, 3, 4]));
 * console.log(readBytes(memory.pointer, 4));
 * ```
 */
export function allocateMemory(byteLength: number): FFIMemory {
  const created = ffiChannel.call<{
    readonly allocationId: number;
    readonly pointer: string;
    readonly byteLength: number;
  }>("allocate_memory", { byteLength });
  const pointer = toFFIPointer(created.pointer);
  if (pointer === null) {
    throw new FFIError("Native memory allocation returned a null pointer");
  }
  const allocationId = created.allocationId;
  let isDisposed = false;

  return {
    pointer,
    byteLength: created.byteLength,
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      ffiChannel.call("free_memory", { allocationId });
    },
  };
}

/**
 * Copies `byteLength` bytes starting at `pointer + byteOffset` into a new `Uint8Array`.
 *
 * @supports native linux macos windows
 * @param pointer Non-null base memory pointer.
 * @param byteLength Number of bytes to read.
 * @param byteOffset Optional byte offset from `pointer`. Defaults to `0`.
 * @returns `Uint8Array` containing the copied bytes.
 *
 * @example
 * ```ts
 * import { allocateMemory, readBytes } from "ttunlov:io/ffi";
 *
 * using memory = allocateMemory(8);
 * const bytes = readBytes(memory.pointer, 8);
 * console.log(bytes.byteLength);
 * ```
 */
export function readBytes(pointer: FFIPointer, byteLength: number, byteOffset = 0): Uint8Array {
  return ffiChannel.callBinary("read_bytes", {
    pointer: pointer.toString(),
    byteLength,
    byteOffset,
  });
}

/**
 * Copies `bytes` into native memory starting at `pointer + byteOffset`.
 *
 * @supports native linux macos windows
 * @param pointer Non-null base memory pointer.
 * @param bytes Source bytes to write.
 * @param byteOffset Optional byte offset from `pointer`. Defaults to `0`.
 *
 * @example
 * ```ts
 * import { allocateMemory, writeBytes } from "ttunlov:io/ffi";
 *
 * using memory = allocateMemory(4);
 * writeBytes(memory.pointer, new Uint8Array([10, 20, 30, 40]));
 * ```
 */
export function writeBytes(pointer: FFIPointer, bytes: Uint8Array, byteOffset = 0): void {
  ffiChannel.callBinary(
    "write_bytes",
    {
      pointer: pointer.toString(),
      byteOffset,
    },
    bytes,
  );
}

/**
 * Reads a NUL-terminated UTF-8 C string starting at `pointer + byteOffset`.
 *
 * @supports native linux macos windows
 * @param pointer Non-null base memory pointer.
 * @param byteOffset Optional byte offset from `pointer`. Defaults to `0`.
 * @returns Decoded JavaScript string.
 *
 * @example
 * ```ts
 * import { allocateMemory, readCString, writeBytes } from "ttunlov:io/ffi";
 *
 * const encoded = new TextEncoder().encode("hello\0");
 * using memory = allocateMemory(encoded.byteLength);
 * writeBytes(memory.pointer, encoded);
 * console.log(readCString(memory.pointer));
 * ```
 */
export function readCString(pointer: FFIPointer, byteOffset = 0): string {
  const response = ffiChannel.call<{ readonly text: string }>("read_cstring", {
    pointer: pointer.toString(),
    byteOffset,
  });
  return response.text;
}

/**
 * Dereferences a pointer-sized address stored at `pointer + byteOffset`.
 *
 * @supports native linux macos windows
 * @param pointer Non-null base memory pointer.
 * @param byteOffset Optional byte offset from `pointer`. Defaults to `0`.
 * @returns Target `FFIPointer`, or `null` when the stored address is `0`.
 *
 * @example
 * ```ts
 * import { allocateMemory, readPointer } from "ttunlov:io/ffi";
 *
 * using memory = allocateMemory(8);
 * console.log(readPointer(memory.pointer));
 * ```
 */
export function readPointer(pointer: FFIPointer, byteOffset = 0): FFIPointer | null {
  const response = ffiChannel.call<{ readonly pointer: string | null }>("read_pointer", {
    pointer: pointer.toString(),
    byteOffset,
  });
  return toFFIPointer(response.pointer);
}

export function finalizeStagedBuffers(
  stagedBuffers: readonly StagedBuffer[],
  shouldCopyBack: boolean,
): void {
  for (const staged of stagedBuffers) {
    using allocation = staged.allocation;
    if (shouldCopyBack) {
      const updated = readBytes(allocation.pointer, staged.target.byteLength);
      staged.target.set(updated.subarray(0, staged.target.byteLength));
    }
  }
}

export function stageCallArguments(
  parameters: readonly FFIType[],
  rawArgs: readonly unknown[],
): { readonly encodedArgs: readonly unknown[]; readonly stagedBuffers: readonly StagedBuffer[] } {
  const stagedBuffers: StagedBuffer[] = [];
  const encodedArgs: unknown[] = [];
  try {
    for (let index = 0; index < parameters.length; index += 1) {
      const paramType = parameters[index];
      if (paramType === undefined) {
        continue;
      }
      const rawValue = rawArgs[index];
      if (paramType === FFI_TYPE.buffer && rawValue !== null && rawValue !== undefined) {
        if (!(rawValue instanceof Uint8Array)) {
          throw new TypeError("FFI buffer argument must be a Uint8Array or null");
        }
        if (rawValue.byteLength === 0) {
          encodedArgs.push(null);
        } else {
          const allocation = allocateMemory(rawValue.byteLength);
          writeBytes(allocation.pointer, rawValue);
          stagedBuffers.push({ target: rawValue, allocation });
          encodedArgs.push(allocation.pointer.toString());
        }
      } else {
        encodedArgs.push(encodeWireArgument(paramType, rawValue));
      }
    }
  } catch (error) {
    finalizeStagedBuffers(stagedBuffers, false);
    throw error;
  }
  return { encodedArgs, stagedBuffers };
}
