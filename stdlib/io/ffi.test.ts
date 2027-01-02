/**
 * Tests for `ttunlov:io/ffi` library loading, C-ABI calls, memory buffers, callbacks, and errors.
 */
import {
  allocateMemory,
  createCallback,
  FFI_TYPE,
  FFIError,
  openLibrary,
  readBytes,
  readCString,
  readPointer,
  writeBytes,
} from "ttunlov:io/ffi";
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const isLinux = getOperatingSystem() === OPERATING_SYSTEM.linux;

describe("ttunlov:io/ffi", () => {
  test("openLibrary binds and calls libc functions on Linux", () => {
    if (!isLinux) {
      return;
    }

    using libc = openLibrary("libc.so.6", {
      abs: { parameters: [FFI_TYPE.i32], result: FFI_TYPE.i32 },
      strlen: { parameters: [FFI_TYPE.cstring], result: FFI_TYPE.usize },
    });

    expect(libc.disposed).toBe(false);
    expect(libc.path).toBe("libc.so.6");
    expect(libc.hasSymbol("abs")).toBe(true);
    expect(libc.hasSymbol("ttunlov_missing_symbol_xyz")).toBe(false);
    expect(libc.getSymbolPointer("abs")).not.toBeNull();
    expect(libc.getSymbolPointer("ttunlov_missing_symbol_xyz")).toBeNull();

    expect(libc.symbols.abs(-42)).toBe(42);
    expect(libc.symbols.abs(17)).toBe(17);
    expect(libc.symbols.strlen("hello world")).toBe(11n);
    expect(libc.symbols.strlen("")).toBe(0n);

    const dynamicStrlen = libc.bindFunction("strlen", {
      parameters: [FFI_TYPE.cstring],
      result: FFI_TYPE.usize,
    });
    expect(dynamicStrlen("abc")).toBe(3n);

    libc[Symbol.dispose]();
    expect(libc.disposed).toBe(true);
    assertThrows(() => libc.hasSymbol("abs"), FFIError);
  });

  test("allocateMemory, readBytes, writeBytes, readCString, readPointer, and buffer marshaling", () => {
    if (!isLinux) {
      return;
    }

    const encoded = new TextEncoder().encode("ffi-buffer\0");
    using memory = allocateMemory(24);
    expect(memory.byteLength).toBe(24);
    expect(memory.disposed).toBe(false);

    writeBytes(memory.pointer, encoded);
    expect(readCString(memory.pointer)).toBe("ffi-buffer");
    expect(Array.from(readBytes(memory.pointer, 3))).toEqual([102, 102, 105]);
    expect(readPointer(memory.pointer, 16)).toBeNull();

    using libc = openLibrary("libc.so.6", {
      memset: {
        parameters: [FFI_TYPE.buffer, FFI_TYPE.i32, FFI_TYPE.usize],
        result: FFI_TYPE.pointer,
      },
    });

    const targetBuffer = new Uint8Array([1, 2, 3, 4]);
    libc.symbols.memset(targetBuffer, 0x41, targetBuffer.byteLength);
    expect(Array.from(targetBuffer)).toEqual([0x41, 0x41, 0x41, 0x41]);

    memory[Symbol.dispose]();
    expect(memory.disposed).toBe(true);
  });

  test("createCallback invokes JavaScript comparator from C qsort", () => {
    if (!isLinux) {
      return;
    }

    using libc = openLibrary("libc.so.6", {
      qsort: {
        parameters: [FFI_TYPE.buffer, FFI_TYPE.usize, FFI_TYPE.usize, FFI_TYPE.pointer],
        result: FFI_TYPE.void,
      },
    });

    using comparator = createCallback(
      { parameters: [FFI_TYPE.pointer, FFI_TYPE.pointer], result: FFI_TYPE.i32 },
      (leftPointer, rightPointer) => {
        if (leftPointer === null || rightPointer === null) {
          return 0;
        }
        const leftByte = readBytes(leftPointer, 1)[0] ?? 0;
        const rightByte = readBytes(rightPointer, 1)[0] ?? 0;
        return leftByte - rightByte;
      },
    );

    const unsorted = new Uint8Array([9, 3, 7, 1, 5]);
    libc.symbols.qsort(unsorted, unsorted.byteLength, 1, comparator.pointer);
    expect(Array.from(unsorted)).toEqual([1, 3, 5, 7, 9]);
  });

  test("openLibrary and bindFunction throw FFIError on missing library or symbol", () => {
    assertThrows(() => openLibrary("libttunlov-does-not-exist.so.999"), FFIError);
    if (!isLinux) {
      return;
    }
    assertThrows(
      () =>
        openLibrary("libc.so.6", {
          missing: {
            symbolName: "ttunlov_definitely_missing_symbol",
            parameters: [],
            result: FFI_TYPE.void,
          },
        }),
      FFIError,
    );
  });
});
