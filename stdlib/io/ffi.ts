/**
 * `ttunlov:io/ffi`: Dynamic shared-library loading, C-ABI invocation, native memory access, and
 * W^X-safe C-to-JavaScript callbacks.
 *
 * @module
 */
export { createCallback } from "ttunlov:io/_ffi/callbacks";
export { openLibrary } from "ttunlov:io/_ffi/library";
export {
  allocateMemory,
  readBytes,
  readCString,
  readPointer,
  writeBytes,
} from "ttunlov:io/_ffi/marshaling";
export { FFI_TYPE, FFIError } from "ttunlov:io/_ffi/types";
export type {
  BoundFFIFunction,
  BoundFFISymbols,
  FFIArgumentType,
  FFICallback,
  FFICallbackDefinition,
  FFILibrary,
  FFIMemory,
  FFIParameterTuple,
  FFIPointer,
  FFIReturnType,
  FFISymbolDefinition,
  FFIType,
} from "ttunlov:io/_ffi/types";
