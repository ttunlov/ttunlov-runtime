/**
 * `ttunlov:rpc/_session/proxy`: Pipelined `RPCStub` and `RPCPromise` proxy
 * builders plus synchronous `.map()` instruction capture.
 *
 * @module
 * @internal
 */
import type { RPCEncoding } from "ttunlov:rpc/codec";
import type { RPCPropertyPath } from "ttunlov:rpc/types";
import type { RPCHook } from "ttunlov:rpc/_session/target";
import { RPCDisposedError, RPCSerializationError } from "ttunlov:rpc/errors";
import { registerProxyHook } from "ttunlov:rpc/_session/target";
import { devalueRPCValue } from "ttunlov:rpc/_session/value";

export interface RecordedRemap {
  readonly captures: readonly number[];
  readonly instructions: readonly unknown[];
}

interface ActiveMapRecorder {
  readonly encoding: RPCEncoding;
  readonly maximumDepth: number;
  readonly parentSessionID: number;
  readonly recorderSessionID: number;
  readonly recordInstruction: (instruction: unknown) => number;
  readonly registerCapture: (importID: number) => number;
}

let nextRecorderSessionID = -1;
const activeRecorders: ActiveMapRecorder[] = [];

function encodeMapValue(value: unknown, recorder: ActiveMapRecorder): unknown {
  return devalueRPCValue(value, {
    devalueHook(hook) {
      const slot =
        hook.sessionID === recorder.recorderSessionID
          ? hook.importID
          : hook.sessionID === recorder.parentSessionID
            ? recorder.registerCapture(hook.importID)
            : undefined;
      if (slot === undefined) {
        throw new RPCSerializationError(
          "Cannot capture an RPC stub from a different session in map()",
        );
      }
      return hook.path.length > 0 ? ["pipeline", slot, [...hook.path]] : ["import", slot];
    },
    encoding: recorder.encoding,
    exportFunction() {
      throw new RPCSerializationError("Cannot export a function inside a map() callback");
    },
    exportTarget() {
      throw new RPCSerializationError("Cannot export an RPC target inside a map() callback");
    },
    maximumDepth: recorder.maximumDepth,
    sessionID: recorder.recorderSessionID,
  });
}

function recordPipelineCall(
  recorder: ActiveMapRecorder,
  slotID: number,
  path: RPCPropertyPath,
  argumentsList: readonly unknown[],
): RPCHook {
  const encodedArguments = [argumentsList.map((argument) => encodeMapValue(argument, recorder))];
  const nextSlotID = recorder.recordInstruction(["pipeline", slotID, [...path], encodedArguments]);
  return createRecordedHook(recorder, nextSlotID, []);
}

function createRecordedHook(
  recorder: ActiveMapRecorder,
  slotID: number,
  path: RPCPropertyPath,
): RPCHook {
  return {
    disposed: false,
    importID: slotID,
    isPromise: true,
    path,
    sessionID: recorder.recorderSessionID,
    call: (argumentsList) => recordPipelineCall(recorder, slotID, path, argumentsList),
    dispose() {
      // No-op for map recorder placeholders.
    },
    getProperty: (property) => createRecordedHook(recorder, slotID, [...path, property]),
    map(): RPCHook {
      throw new RPCSerializationError("Nested map() inside a map() callback is not supported");
    },
    pull(): Promise<unknown> {
      return Promise.reject(
        new RPCSerializationError(
          "Cannot await an RPC promise inside a synchronous map() callback",
        ),
      );
    },
  };
}

/**
 * Executes `callback` synchronously against a placeholder item to record a
 * remote `remap` program (`captures` + `instructions`).
 */
export function recordRemoteMap(
  parentSessionID: number,
  encoding: RPCEncoding,
  maximumDepth: number,
  callback: (item: unknown) => unknown,
): RecordedRemap {
  const recorderSessionID = nextRecorderSessionID;
  nextRecorderSessionID -= 1;
  const captures: number[] = [];
  const captureIndexByID = new Map<number, number>();
  const instructions: unknown[] = [];
  const recorder: ActiveMapRecorder = {
    encoding,
    maximumDepth,
    parentSessionID,
    recorderSessionID,
    recordInstruction(instruction: unknown): number {
      instructions.push(instruction);
      return instructions.length;
    },
    registerCapture(importID: number): number {
      const existing = captureIndexByID.get(importID);
      if (existing !== undefined) {
        return existing;
      }
      captures.push(importID);
      const slot = -captures.length;
      captureIndexByID.set(importID, slot);
      return slot;
    },
  };
  activeRecorders.push(recorder);
  try {
    const itemPlaceholder = createRPCProxy(createRecordedHook(recorder, 0, []));
    instructions.push(encodeMapValue(callback(itemPlaceholder), recorder));
    return { captures, instructions };
  } finally {
    activeRecorders.pop();
  }
}

function invokeHook(hook: RPCHook, argumentsList: readonly unknown[]): unknown {
  if (hook.disposed) {
    throw new RPCDisposedError("Cannot invoke a method on a disposed RPC stub");
  }
  const recorder = activeRecorders.at(-1);
  if (recorder !== undefined && hook.sessionID === recorder.parentSessionID) {
    const slot = recorder.registerCapture(hook.importID);
    return createRPCProxy(recordPipelineCall(recorder, slot, hook.path, argumentsList));
  }
  return createRPCProxy(hook.call(argumentsList));
}

function accessHookProperty(hook: RPCHook, property: string | symbol): unknown {
  if (property === Symbol.dispose) {
    return () => {
      hook.dispose();
    };
  }
  if (property === "disposed") {
    return hook.disposed;
  }
  if (typeof property === "symbol") {
    return undefined;
  }
  const isThenable = hook.isPromise || hook.path.length > 0;
  if (property === "then") {
    if (!isThenable) {
      return undefined;
    }
    return (
      onFulfilled?: ((value: unknown) => unknown) | null,
      onRejected?: ((reason: unknown) => unknown) | null,
    ) => hook.pull().then(onFulfilled, onRejected);
  }
  if (property === "catch" && isThenable) {
    return (onRejected?: ((reason: unknown) => unknown) | null) => hook.pull().catch(onRejected);
  }
  if (property === "finally" && isThenable) {
    return (onFinally?: (() => void) | null) => hook.pull().finally(onFinally);
  }
  if (property === "map" && hook.isPromise) {
    return (callback: (item: unknown) => unknown) =>
      createRPCProxy(hook.map((item) => callback(item)));
  }
  if (hook.disposed) {
    throw new RPCDisposedError("Cannot access a property on a disposed RPC stub");
  }
  return createRPCProxy(hook.getProperty(property));
}

/**
 * Wraps an `RPCHook` in a callable, pipelined, `Disposable` `RPCStub` or
 * `RPCPromise` proxy based on `hook.isPromise`.
 */
export function createRPCProxy(hook: RPCHook): unknown {
  const targetFunction = (...argumentsList: readonly unknown[]): unknown =>
    invokeHook(hook, argumentsList);
  const proxy = new Proxy(targetFunction, {
    apply(_target, _thisArgument, argumentsList) {
      return invokeHook(hook, argumentsList);
    },
    get(_target, property) {
      return accessHookProperty(hook, property);
    },
  });
  registerProxyHook(proxy, hook);
  return proxy;
}
