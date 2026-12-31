/**
 * `ttunlov:rpc/_session/proxy`: Pipelined `RPCStub` and `RPCPromise` proxy
 * builders plus synchronous `.map()` instruction capture.
 *
 * @module
 * @internal
 */
import type { RPCPropertyPath } from "ttunlov:rpc/types";
import type { RPCHook } from "ttunlov:rpc/_session/target";
import { RPCDisposedError, RPCSerializationError } from "ttunlov:rpc/errors";
import { getProxyHook, registerProxyHook } from "ttunlov:rpc/_session/target";
import { isPlainRecord } from "ttunlov:shared/values";

export interface RecordedRemap {
  readonly captures: readonly (readonly ["import" | "export", number])[];
  readonly instructions: readonly unknown[];
}

interface ActiveMapRecorder {
  readonly captures: (readonly ["import" | "export", number])[];
  readonly captureIndexByKey: Map<string, number>;
  readonly instructions: unknown[];
  readonly parentSessionID: number;
  readonly recorderSessionID: number;
}

let nextRecorderSessionID = -1;
const activeRecorders: ActiveMapRecorder[] = [];

function registerCapture(recorder: ActiveMapRecorder, hook: RPCHook): number {
  const key = String(hook.importID);
  const existing = recorder.captureIndexByKey.get(key);
  if (existing !== undefined) {
    return existing;
  }
  recorder.captures.push(["import", hook.importID]);
  const slot = -recorder.captures.length;
  recorder.captureIndexByKey.set(key, slot);
  return slot;
}

function encodeMapArgument(value: unknown, recorder: ActiveMapRecorder): unknown {
  const hook = getProxyHook(value);
  if (hook !== undefined) {
    const slot =
      hook.sessionID === recorder.recorderSessionID
        ? hook.importID
        : hook.sessionID === recorder.parentSessionID
          ? registerCapture(recorder, hook)
          : undefined;
    if (slot === undefined) {
      throw new RPCSerializationError(
        "Cannot capture an RPC stub from a different session in map()",
      );
    }
    return hook.path.length > 0 ? ["pipeline", slot, [...hook.path]] : ["import", slot];
  }
  if (Array.isArray(value)) {
    return [value.map((element) => encodeMapArgument(element, recorder))];
  }
  if (isPlainRecord(value)) {
    const encoded: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(value)) {
      encoded[key] = encodeMapArgument(entryValue, recorder);
    }
    return encoded;
  }
  return value;
}

function recordPipelineCall(
  recorder: ActiveMapRecorder,
  slotID: number,
  path: RPCPropertyPath,
  argumentsList: readonly unknown[],
): RPCHook {
  const encodedArguments = [argumentsList.map((argument) => encodeMapArgument(argument, recorder))];
  recorder.instructions.push(["pipeline", slotID, [...path], encodedArguments]);
  return createRecordedHook(recorder, recorder.instructions.length, []);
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
 * Cap'n Web `remap` program (`captures` + `instructions`).
 */
export function recordRemoteMap(
  parentSessionID: number,
  callback: (item: unknown) => unknown,
): RecordedRemap {
  const recorderSessionID = nextRecorderSessionID;
  nextRecorderSessionID -= 1;
  const recorder: ActiveMapRecorder = {
    captures: [],
    captureIndexByKey: new Map<string, number>(),
    instructions: [],
    parentSessionID,
    recorderSessionID,
  };
  activeRecorders.push(recorder);
  try {
    const itemPlaceholder = createRPCProxy(createRecordedHook(recorder, 0, []));
    recorder.instructions.push(encodeMapArgument(callback(itemPlaceholder), recorder));
    return { captures: recorder.captures, instructions: recorder.instructions };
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
    const slot = registerCapture(recorder, hook);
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
  const targetFunction = (...argumentsList: unknown[]): unknown => invokeHook(hook, argumentsList);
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
