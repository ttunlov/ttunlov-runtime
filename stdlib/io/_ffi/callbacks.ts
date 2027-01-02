/**
 * Bound C function invocation wrappers and JS-to-C callback registration for `ttunlov:io/ffi`.
 *
 * @module ttunlov:io/_ffi/callbacks
 * @internal
 */
import type {
  BoundFFIFunction,
  FFICallback,
  FFICallbackDefinition,
  FFIParameterTuple,
  FFIReturnType,
  FFISymbolDefinition,
  FFIType,
} from "ttunlov:io/_ffi/types";
import {
  decodeWireValue,
  encodeWireArgument,
  ensureEventDispatcher,
  ffiChannel,
  finalizeStagedBuffers,
  hasFFIBridge,
  stageCallArguments,
  toFFIPointer,
} from "ttunlov:io/_ffi/marshaling";
import { FFI_TYPE, FFIError } from "ttunlov:io/_ffi/types";

interface CallSyncResponse {
  readonly value: unknown;
}

interface RegisteredCallbackEntry {
  readonly handler: (...args: readonly unknown[]) => unknown;
  readonly parameters: readonly FFIType[];
  readonly result: FFIType;
}

const registeredCallbacks = new Map<number, RegisteredCallbackEntry>();
let isCallbackDispatcherRegistered = false;

function ensureCallbackDispatcher(): void {
  if (isCallbackDispatcherRegistered || !hasFFIBridge()) {
    return;
  }
  isCallbackDispatcherRegistered = true;
  ffiChannel.setCallback((rawPayload) => {
    if (typeof rawPayload !== "object" || rawPayload === null) {
      throw new FFIError("Invalid FFI callback payload from native bridge");
    }
    const callbackId: unknown = Reflect.get(rawPayload, "callbackId");
    const args: unknown = Reflect.get(rawPayload, "args");
    if (typeof callbackId !== "number" || !Array.isArray(args)) {
      throw new FFIError("Invalid FFI callback payload from native bridge");
    }
    const entry = registeredCallbacks.get(callbackId);
    if (entry === undefined) {
      throw new FFIError("FFI callback handle has been disposed");
    }
    const decodedArgs = entry.parameters.map((paramType, index) =>
      decodeWireValue(paramType, args[index]),
    );
    const returnValue = entry.handler(...decodedArgs);
    return entry.result === FFI_TYPE.void ? null : encodeWireArgument(entry.result, returnValue);
  });
}

export function createBoundFunction<const TDef extends FFISymbolDefinition>(
  libraryId: number,
  isDisposedRef: () => boolean,
  symbolName: string,
  definition: TDef,
): BoundFFIFunction<TDef> {
  const parameters = [...definition.parameters];
  const resultType = definition.result;
  const isAsync = definition.isAsync === true;

  const invoker = (...rawArgs: readonly unknown[]): unknown => {
    if (isDisposedRef()) {
      throw new FFIError("FFI library handle has been disposed");
    }
    if (rawArgs.length !== parameters.length) {
      throw new TypeError(
        `FFI symbol '${symbolName}' expects ${parameters.length} argument(s), received ${rawArgs.length}`,
      );
    }
    const { encodedArgs, stagedBuffers } = stageCallArguments(parameters, rawArgs);

    const payload = {
      libraryId,
      symbolName,
      parameters,
      result: resultType,
      args: encodedArgs,
    };
    const finishCall = (response: CallSyncResponse): unknown => {
      finalizeStagedBuffers(stagedBuffers, true);
      return decodeWireValue(resultType, response.value);
    };
    const failCall = (error: unknown): never => {
      finalizeStagedBuffers(stagedBuffers, false);
      throw error;
    };

    if (isAsync) {
      ensureEventDispatcher();
      return ffiChannel.request<CallSyncResponse>("call_async", payload).then(finishCall, failCall);
    }

    try {
      const rawSyncResponse: unknown = ffiChannel.call("call_sync", payload);
      const value: unknown =
        typeof rawSyncResponse === "object" && rawSyncResponse !== null
          ? Reflect.get(rawSyncResponse, "value")
          : undefined;
      return finishCall({ value });
    } catch (error) {
      return failCall(error);
    }
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Runtime arity check enforces definition.parameters matching BoundFFIFunction<TDef>
  return invoker as BoundFFIFunction<TDef>;
}

/**
 * Creates a W^X-safe C function pointer that synchronously invokes `handler` on the calling
 * JavaScript thread.
 *
 * @supports native linux macos windows
 * @param definition C parameter and return types for the callback.
 * @param handler JavaScript callback function invoked when C calls `callback.pointer`.
 * @returns `FFICallback` handle implementing `Disposable`.
 * @throws `FFIError` When the maximum concurrent callback slot limit is exceeded.
 * @throws `UnsupportedPlatformError` On unsupported platforms.
 *
 * @example
 * ```ts
 * import { createCallback, FFI_TYPE } from "ttunlov:io/ffi";
 *
 * using callback = createCallback(
 *   { parameters: [FFI_TYPE.i32], result: FFI_TYPE.i32 },
 *   (input) => input * 2,
 * );
 * console.log(callback.pointer);
 * ```
 */
export function createCallback<const TDef extends FFICallbackDefinition>(
  definition: TDef,
  handler: (...args: FFIParameterTuple<TDef["parameters"]>) => FFIReturnType<TDef["result"]>,
): FFICallback {
  ensureCallbackDispatcher();
  const parameters = [...definition.parameters];
  const rawCreated: unknown = ffiChannel.call("create_callback", {
    parameters,
    result: definition.result,
  });
  if (typeof rawCreated !== "object" || rawCreated === null) {
    throw new FFIError("Invalid create_callback response from native bridge");
  }
  const callbackId: unknown = Reflect.get(rawCreated, "callbackId");
  const rawPointer: unknown = Reflect.get(rawCreated, "pointer");
  if (typeof callbackId !== "number" || typeof rawPointer !== "string") {
    throw new FFIError("Invalid create_callback response from native bridge");
  }
  const pointer = toFFIPointer(rawPointer);
  if (pointer === null) {
    throw new FFIError("Failed to allocate native callback pointer");
  }
  registeredCallbacks.set(callbackId, {
    parameters,
    result: definition.result,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Callback args are decoded per definition.parameters before invoking handler
    handler: handler as (...args: readonly unknown[]) => unknown,
  });
  let isDisposed = false;

  return {
    pointer,
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      registeredCallbacks.delete(callbackId);
      ffiChannel.call("dispose_callback", { callbackId });
    },
  };
}
