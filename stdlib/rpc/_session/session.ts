/**
 * `ttunlov:rpc/_session/session`: Bidirectional object-capability RPC session
 * state machine with import/export tables, promise pipelining, remote `.map()`
 * evaluation, `AsyncContext` call scoping, and leak-free disposal.
 *
 * @module
 * @internal
 */
import type { RPCEncoding } from "ttunlov:rpc/codec";
import type {
  RPCCallContext,
  RPCPropertyPath,
  RPCSession,
  RPCSessionOptions,
  RPCStub,
  RPCTransport,
} from "ttunlov:rpc/types";
import type { RPCHook } from "ttunlov:rpc/_session/target";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import { RPC_ENCODING } from "ttunlov:rpc/codec";
import { RPCDisposedError, RPCSerializationError, RPCTransportError } from "ttunlov:rpc/errors";
import { createRPCProxy, recordRemoteMap } from "ttunlov:rpc/_session/proxy";
import {
  disposeValueSafely,
  invokePropertyPath,
  isPromiseLike,
  isRPCTarget,
  normalizeCloseReason,
} from "ttunlov:rpc/_session/target";
import {
  assertPropertyPath,
  DEFAULT_MAXIMUM_DEPTH,
  devalueRPCError,
  devalueRPCValue,
  evaluateRPCExpression,
} from "ttunlov:rpc/_session/value";
import { createListenerRegistry } from "ttunlov:shared/listeners";

const DEFAULT_MAXIMUM_EXPORTS = 10_000;
const DEFAULT_MAXIMUM_IMPORTS = 10_000;
const IDLE_SIGNAL: AbortSignal = /* #__PURE__ */ new AbortController().signal;
let nextSessionID = 1;

interface ExportEntry {
  readonly abortController?: AbortController;
  isPulled: boolean;
  isTarget: boolean;
  promise?: Readonly<Promise<unknown>>;
  resolved?: boolean;
  settledError?: unknown;
  value?: unknown;
}

interface ImportEntry {
  disposed: boolean;
  promise?: Promise<unknown>;
  pulled: boolean;
  reject?: (reason: unknown) => void;
  resolve?: (value: unknown) => void;
}

type CallContextRunner = <Result>(context: RPCCallContext, callback: () => Result) => Result;

interface SessionState {
  closeReason?: Error;
  readonly closeListeners: ListenerRegistry<(reason: Error | undefined) => void>;
  readonly encoding: RPCEncoding;
  readonly exportsTable: Map<number, ExportEntry>;
  readonly importsTable: Map<number, ImportEntry>;
  isDisposed: boolean;
  readonly maximumDepth: number;
  readonly maximumExports: number;
  readonly maximumImports: number;
  nextIncomingPushID: number;
  nextNegativeExportID: number;
  nextOutgoingPushID: number;
  readonly onSendError?: (error: unknown) => Error | void;
  readonly runInCallContext?: CallContextRunner;
  readonly sessionID: number;
  readonly transport: RPCTransport;
}

function shutdownSession(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates internal SessionState in place during teardown
  state: SessionState,
  reason: Error | undefined,
  shouldNotifyPeer: boolean,
): void {
  if (state.isDisposed) {
    return;
  }
  if (shouldNotifyPeer && reason !== undefined) {
    try {
      void state.transport.send(["abort", devalueRPCError(reason, state.onSendError)]);
    } catch {
      // Ignore send errors while aborting.
    }
  }
  state.isDisposed = true;
  if (reason !== undefined) {
    state.closeReason = reason;
  }

  const rejectionReason = reason ?? new RPCTransportError("RPC session closed");
  for (const entry of state.importsTable.values()) {
    entry.disposed = true;
    entry.reject?.(rejectionReason);
  }
  state.importsTable.clear();

  for (const entry of state.exportsTable.values()) {
    entry.abortController?.abort(rejectionReason);
    if (entry.isTarget) {
      disposeValueSafely(entry.value);
    }
  }
  state.exportsTable.clear();

  state.transport.abort?.(reason);
  state.closeListeners.notify(reason);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes mutable SessionState to shutdownSession on transport failure
function sendRawMessage(state: SessionState, message: unknown): void {
  if (state.isDisposed) {
    return;
  }
  try {
    const result = state.transport.send(message);
    if (result instanceof Promise) {
      void result.catch((error: unknown) => {
        shutdownSession(state, normalizeCloseReason(error), false);
      });
    }
  } catch (error: unknown) {
    shutdownSession(state, normalizeCloseReason(error), false);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- allocates negative export ID and inserts into SessionState.exportsTable in place
function exportLocalValue(state: SessionState, value: unknown, isTarget: boolean): number {
  if (state.exportsTable.size >= state.maximumExports) {
    throw new RPCSerializationError(
      `RPC session exceeded maximum export count of ${String(state.maximumExports)}`,
    );
  }
  const exportID = state.nextNegativeExportID;
  state.nextNegativeExportID -= 1;
  state.exportsTable.set(exportID, { isPulled: false, isTarget, value });
  return exportID;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds SessionState export table mutators for zero-allocation serialization
function devalueForSession(state: SessionState, value: unknown): unknown {
  return devalueRPCValue(value, {
    encoding: state.encoding,
    exportFunction: (fn) => exportLocalValue(state, fn, false),
    exportTarget: (target) => exportLocalValue(state, target, true),
    maximumDepth: state.maximumDepth,
    ...(state.onSendError === undefined ? {} : { onSendError: state.onSendError }),
    sessionID: state.sessionID,
  });
}

interface ReadonlyExportsView {
  readonly exportsTable: ReadonlyMap<number, Readonly<ExportEntry>>;
  readonly runInCallContext?: CallContextRunner;
}

function resolveExportValue(
  exportsTable: ReadonlyMap<number, Readonly<ExportEntry>>,
  exportID: number,
): unknown {
  const entry = exportsTable.get(exportID);
  if (entry === undefined) {
    throw new RPCDisposedError(`RPC export ${String(exportID)} is not available`);
  }
  return entry.promise ?? entry.value;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- inserts new import entry into SessionState.importsTable in place
function createImportEntry(state: SessionState, importID: number): ImportEntry {
  const existing = state.importsTable.get(importID);
  if (existing !== undefined) {
    return existing;
  }
  if (state.importsTable.size >= state.maximumImports) {
    throw new RPCSerializationError(
      `RPC session exceeded maximum import count of ${String(state.maximumImports)}`,
    );
  }
  const entry: ImportEntry = { disposed: false, pulled: false };
  state.importsTable.set(importID, entry);
  return entry;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances SessionState.nextOutgoingPushID and registers import entry in place
function pushMessage(state: SessionState, message: readonly unknown[]): RPCHook {
  const pushID = state.nextOutgoingPushID;
  state.nextOutgoingPushID += 1;
  createImportEntry(state, pushID);
  sendRawMessage(state, message);
  return createSessionHook(state, pushID, [], true);
}

function createSessionHook(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds SessionState mutators into RPCHook without extra wrapper allocations
  state: SessionState,
  importID: number,
  path: RPCPropertyPath,
  isPromise: boolean,
): RPCHook {
  let hookDisposed = false;
  return {
    get disposed(): boolean {
      return (
        hookDisposed || state.isDisposed || (state.importsTable.get(importID)?.disposed ?? true)
      );
    },
    importID,
    isPromise,
    path,
    sessionID: state.sessionID,
    call(argumentsList: readonly unknown[]): RPCHook {
      if (hookDisposed || state.isDisposed) {
        throw new RPCDisposedError("Cannot invoke a method on a disposed RPC stub");
      }
      const encodedArguments = [
        argumentsList.map((argument) => devalueForSession(state, argument)),
      ];
      return pushMessage(state, ["push", ["pipeline", importID, [...path], encodedArguments]]);
    },
    dispose(): void {
      if (hookDisposed) {
        return;
      }
      hookDisposed = true;
      if (path.length > 0 || importID === 0) {
        return;
      }
      const entry = state.importsTable.get(importID);
      if (entry === undefined || entry.disposed) {
        return;
      }
      entry.disposed = true;
      state.importsTable.delete(importID);
      sendRawMessage(state, ["release", importID]);
    },
    getProperty(property: string | number): RPCHook {
      return createSessionHook(state, importID, [...path, property], isPromise);
    },
    map(callback: (item: unknown) => unknown): RPCHook {
      if (hookDisposed || state.isDisposed) {
        throw new RPCDisposedError("Cannot call map() on a disposed RPC promise");
      }
      const recorded = recordRemoteMap(
        state.sessionID,
        state.encoding,
        state.maximumDepth,
        callback,
      );
      return pushMessage(state, [
        "remap",
        importID,
        [...path],
        recorded.captures,
        recorded.instructions,
      ]);
    },
    pull(): Promise<unknown> {
      if (hookDisposed || state.isDisposed) {
        return Promise.reject(
          state.closeReason ?? new RPCDisposedError("Cannot await a disposed RPC promise"),
        );
      }
      if (path.length > 0) {
        return pushMessage(state, ["push", ["pipeline", importID, [...path]]]).pull();
      }
      const entry = state.importsTable.get(importID);
      if (entry === undefined) {
        return Promise.reject(new RPCDisposedError("RPC import is no longer active"));
      }
      entry.promise ??= new Promise<unknown>((resolve, reject) => {
        entry.resolve = resolve;
        entry.reject = reject;
      });
      if (!entry.pulled) {
        entry.pulled = true;
        sendRawMessage(state, ["pull", importID]);
      }
      return entry.promise;
    },
  };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers import entry on SessionState.importsTable in place
function createImportProxy(state: SessionState, exportID: number): unknown {
  createImportEntry(state, exportID);
  return createRPCProxy(createSessionHook(state, exportID, [], false));
}

function runScopedCall<Result>(
  runInCallContext: CallContextRunner | undefined,
  context: RPCCallContext,
  callback: () => Result,
): Result {
  return runInCallContext === undefined ? callback() : runInCallContext(context, callback);
}

function executePipelineCall(
  state: ReadonlyExportsView,
  importID: number,
  path: RPCPropertyPath,
  argumentsList: readonly unknown[] | undefined,
  signal: AbortSignal,
): unknown {
  const target = resolveExportValue(state.exportsTable, importID);
  if (isPromiseLike(target)) {
    return Promise.resolve(target).then((resolved) =>
      runScopedCall(state.runInCallContext, { path, signal }, () =>
        invokePropertyPath(resolved, path, argumentsList),
      ),
    );
  }
  return runScopedCall(state.runInCallContext, { path, signal }, () =>
    invokePropertyPath(target, path, argumentsList),
  );
}

async function evaluateRemapForElement(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers imported stubs in SessionState during remap evaluation
  state: SessionState,
  element: unknown,
  resolvedCaptures: readonly unknown[],
  instructions: readonly unknown[],
  signal: AbortSignal,
): Promise<unknown> {
  const slots: unknown[] = [element];
  for (const instruction of instructions) {
    const stepValue = evaluateRPCExpression(instruction, {
      encoding: state.encoding,
      executePipeline(slotID, path, argumentsList) {
        const base = slotID < 0 ? resolvedCaptures[-slotID - 1] : slots[slotID];
        return runScopedCall(state.runInCallContext, { path, signal }, () =>
          invokePropertyPath(base, path, argumentsList),
        );
      },
      importStub: (exportID) => createImportProxy(state, exportID),
      lookupExport: (slotID) => (slotID < 0 ? resolvedCaptures[-slotID - 1] : slots[slotID]),
      maximumDepth: state.maximumDepth,
    });
    // oxlint-disable-next-line no-await-in-loop -- sequential remap instruction slots
    slots.push(await stepValue);
  }
  return slots.at(-1);
}

async function executeRemapCall(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- executes remap against SessionState export/import tables in place
  state: SessionState,
  importID: number,
  path: RPCPropertyPath,
  captures: readonly number[],
  instructions: readonly unknown[],
  signal: AbortSignal,
): Promise<unknown> {
  const targetValue = await executePipelineCall(state, importID, path, undefined, signal);
  if (targetValue === null || targetValue === undefined) {
    return targetValue;
  }
  const resolvedCaptures = await Promise.all(
    captures.map((captureID) => Promise.resolve(resolveExportValue(state.exportsTable, captureID))),
  );
  if (Array.isArray(targetValue)) {
    return Promise.all(
      targetValue.map((element) =>
        evaluateRemapForElement(state, element, resolvedCaptures, instructions, signal),
      ),
    );
  }
  return evaluateRemapForElement(state, targetValue, resolvedCaptures, instructions, signal);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- evaluates incoming expression against SessionState tables
function evaluateIncoming(state: SessionState, expression: unknown, signal: AbortSignal): unknown {
  return evaluateRPCExpression(expression, {
    encoding: state.encoding,
    executePipeline: (importID, path, argumentsList) =>
      executePipelineCall(state, importID, path, argumentsList, signal),
    importStub: (exportID) => createImportProxy(state, exportID),
    lookupExport: (importID) => resolveExportValue(state.exportsTable, importID),
    maximumDepth: state.maximumDepth,
  });
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates SessionState and ExportEntry.isTarget in place upon settlement
function sendSettlement(state: SessionState, exportID: number, entry: ExportEntry): void {
  if (!entry.isPulled || entry.resolved === undefined) {
    return;
  }
  if (entry.resolved) {
    try {
      const encoded = devalueForSession(state, entry.value);
      entry.isTarget = false;
      sendRawMessage(state, ["resolve", exportID, encoded]);
    } catch (serializationError: unknown) {
      sendRawMessage(state, [
        "reject",
        exportID,
        devalueRPCError(serializationError, state.onSendError),
      ]);
    }
  } else {
    sendRawMessage(state, [
      "reject",
      exportID,
      devalueRPCError(entry.settledError, state.onSendError),
    ]);
  }
}

function startIncomingExport(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers incoming export and updates SessionState.nextIncomingPushID in place
  state: SessionState,
  evaluate: (signal: AbortSignal) => unknown,
): void {
  if (state.exportsTable.size >= state.maximumExports) {
    shutdownSession(
      state,
      new RPCSerializationError(
        `RPC session exceeded maximum export count of ${String(state.maximumExports)}`,
      ),
      true,
    );
    return;
  }
  const exportID = state.nextIncomingPushID;
  state.nextIncomingPushID += 1;
  const abortController = new AbortController();
  const entry: ExportEntry = { abortController, isPulled: false, isTarget: false };
  state.exportsTable.set(exportID, entry);

  const finalizeSuccess = (value: unknown): void => {
    entry.resolved = true;
    entry.value = value;
    if (isRPCTarget(value)) {
      entry.isTarget = true;
    }
    sendSettlement(state, exportID, entry);
  };
  const finalizeFailure = (error: unknown): void => {
    entry.resolved = false;
    entry.settledError = error;
    sendSettlement(state, exportID, entry);
  };

  try {
    const evaluated = evaluate(abortController.signal);
    if (isPromiseLike(evaluated)) {
      entry.promise = Promise.resolve(evaluated);
      void entry.promise.then(finalizeSuccess, finalizeFailure);
    } else {
      finalizeSuccess(evaluated);
    }
  } catch (error: unknown) {
    finalizeFailure(error);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- starts incoming remap export on SessionState in place
function handleRemapMessage(state: SessionState, message: readonly unknown[]): void {
  if (typeof message[1] !== "number" || !Array.isArray(message[3]) || !Array.isArray(message[4])) {
    throw new RPCSerializationError("Invalid remap message");
  }
  const importID = message[1];
  const path = message[2] === undefined ? [] : assertPropertyPath(message[2]);
  const captures = message[3] as readonly number[];
  for (const captureID of captures) {
    if (typeof captureID !== "number") {
      throw new RPCSerializationError("Invalid remap capture ID");
    }
  }
  const instructions = message[4] as readonly unknown[];
  startIncomingExport(state, (signal) =>
    executeRemapCall(state, importID, path, captures, instructions, signal),
  );
}

function handleSettlementMessage(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- settles and deletes import entry from SessionState.importsTable in place
  state: SessionState,
  importID: unknown,
  expression: unknown,
  isResolve: boolean,
): void {
  if (typeof importID !== "number") {
    throw new RPCSerializationError("Invalid settlement message import ID");
  }
  const entry = state.importsTable.get(importID);
  if (entry === undefined) {
    return;
  }
  state.importsTable.delete(importID);
  sendRawMessage(state, ["release", importID]);
  try {
    const evaluated = evaluateIncoming(state, expression, IDLE_SIGNAL);
    if (isResolve) {
      entry.resolve?.(evaluated);
    } else {
      entry.reject?.(evaluated);
    }
  } catch (error: unknown) {
    entry.reject?.(error);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- dispatches protocol message and mutates SessionState tables in place
function handleIncomingMessage(state: SessionState, message: unknown): void {
  if (!Array.isArray(message) || typeof message[0] !== "string") {
    throw new RPCSerializationError("Malformed RPC protocol message");
  }
  switch (message[0]) {
    case "push":
      startIncomingExport(state, (signal) => evaluateIncoming(state, message[1], signal));
      return;
    case "remap":
      handleRemapMessage(state, message);
      return;
    case "pull": {
      if (typeof message[1] !== "number") {
        throw new RPCSerializationError("Invalid pull message export ID");
      }
      const entry = state.exportsTable.get(message[1]);
      if (entry !== undefined) {
        entry.isPulled = true;
        if (entry.resolved !== undefined) {
          sendSettlement(state, message[1], entry);
        }
      }
      return;
    }
    case "resolve":
      handleSettlementMessage(state, message[1], message[2], true);
      return;
    case "reject":
      handleSettlementMessage(state, message[1], message[2], false);
      return;
    case "release": {
      if (typeof message[1] !== "number") {
        throw new RPCSerializationError("Invalid release message");
      }
      const entry = state.exportsTable.get(message[1]);
      if (entry !== undefined) {
        state.exportsTable.delete(message[1]);
        entry.abortController?.abort(new RPCDisposedError("RPC call released by peer"));
        if (entry.isTarget) {
          disposeValueSafely(entry.value);
        }
      }
      return;
    }
    case "abort": {
      const remoteReason = evaluateIncoming(state, message[1], IDLE_SIGNAL);
      shutdownSession(state, normalizeCloseReason(remoteReason), false);
      return;
    }
    default:
      throw new RPCSerializationError(`Unknown RPC message type '${message[0]}'`);
  }
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- drives sequential transport receive loop over mutable SessionState
async function runReceiveLoop(state: SessionState): Promise<void> {
  while (!state.isDisposed) {
    let message: unknown;
    try {
      // oxlint-disable-next-line no-await-in-loop -- sequential transport receive loop
      message = await state.transport.receive();
    } catch (error: unknown) {
      if (!state.isDisposed) {
        shutdownSession(
          state,
          error === undefined ? undefined : normalizeCloseReason(error),
          false,
        );
      }
      return;
    }
    if (state.isDisposed) {
      return;
    }
    try {
      handleIncomingMessage(state, message);
    } catch (error: unknown) {
      shutdownSession(state, normalizeCloseReason(error), true);
      return;
    }
  }
}

/**
 * Creates a browser-safe core RPC session without `AsyncContext` coupling.
 * Callers that want `AsyncContext`-backed `getRPCCallContext()` pass `runInCallContext`.
 */
export function createRPCSession<Remote = unknown>(
  transport: RPCTransport,
  options?: RPCSessionOptions,
  runInCallContext?: CallContextRunner,
): RPCSession<Remote> {
  const sessionID = nextSessionID;
  nextSessionID += 1;

  const state: SessionState = {
    closeListeners: createListenerRegistry<(reason: Error | undefined) => void>(),
    encoding: transport.encoding ?? RPC_ENCODING.json,
    exportsTable: new Map<number, ExportEntry>(),
    importsTable: new Map<number, ImportEntry>(),
    isDisposed: false,
    maximumDepth: options?.limits?.maximumDepth ?? DEFAULT_MAXIMUM_DEPTH,
    maximumExports: options?.limits?.maximumExports ?? DEFAULT_MAXIMUM_EXPORTS,
    maximumImports: options?.limits?.maximumImports ?? DEFAULT_MAXIMUM_IMPORTS,
    nextIncomingPushID: 1,
    nextNegativeExportID: -1,
    nextOutgoingPushID: 1,
    ...(options?.onSendError === undefined ? {} : { onSendError: options.onSendError }),
    ...(runInCallContext === undefined ? {} : { runInCallContext }),
    sessionID,
    transport,
  };

  if (options?.local !== undefined) {
    state.exportsTable.set(0, {
      isPulled: false,
      isTarget: true,
      value: options.local,
    });
  }
  state.importsTable.set(0, { disposed: false, pulled: false });

  void runReceiveLoop(state);

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- RPC proxy dynamically forwards arbitrary Remote interface members over the session hook
  const remoteProxy = createRPCProxy(createSessionHook(state, 0, [], false)) as RPCStub<Remote>;

  return {
    get disposed(): boolean {
      return state.isDisposed;
    },
    remote: remoteProxy,
    onClose: (handler) => state.closeListeners.add(handler),
    [Symbol.asyncDispose](): Promise<void> {
      shutdownSession(state, undefined, false);
      return Promise.resolve();
    },
  };
}
