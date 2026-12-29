/* oxlint-disable max-lines */
/**
 * `ttunlov:runtime/lifecycle`: Registers process exit, suspend, resume, memory-pressure, and OS signal hooks.
 */
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { Disposable } from "ttunlov:shared/types";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";
import { createListenerRegistry } from "ttunlov:shared/listeners";

interface LifecycleClosureBridge {
  call(operation: string, payloadJSON: string): string;
  setBeforeExitDispatcher(dispatcher: () => Promise<void>): void;
  setExitDispatcher(dispatcher: () => void): void;
  setMemoryWarningDispatcher(dispatcher: () => void): void;
  setResumeDispatcher(dispatcher: () => void): void;
  setSignalDispatcher(dispatcher: (subscriptionId: number) => void): void;
  setSuspendDispatcher(dispatcher: () => void): void;
}

declare const $ttunlov_runtime_lifecycle_bridge: LifecycleClosureBridge;

/**
 * Union of all OS signal names from `SIGNAL`.
 *
 * @example
 * ```ts
 * import type { Signal } from "ttunlov:runtime/lifecycle";
 * import { SIGNAL } from "ttunlov:runtime/lifecycle";
 *
 * const killSignal: Signal = SIGNAL.SIGKILL;
 * console.log(killSignal);
 * ```
 */
export type Signal = (typeof SIGNAL)[keyof typeof SIGNAL];

/**
 * Union of catchable OS signal names accepted by `onSignal()`:
 * `SIGNAL.SIGINT`, `SIGNAL.SIGTERM`, `SIGNAL.SIGHUP`, `SIGNAL.SIGUSR1`,
 * `SIGNAL.SIGUSR2`, and `SIGNAL.SIGBREAK`.
 *
 * @example
 * ```ts
 * import type { CatchableSignal } from "ttunlov:runtime/lifecycle";
 * import { exit, onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * function registerShutdownSignal(sig: CatchableSignal): void {
 *   try {
 *     using sub = onSignal(sig, () => {
 *       sub[Symbol.dispose]();
 *       exit(0);
 *     });
 *     console.log(`Registered ${sig} (active=${!sub.disposed})`);
 *   } catch (error: unknown) {
 *     if (error instanceof UnsupportedPlatformError) {
 *       console.log(`Signal ${sig} unsupported here`);
 *     } else {
 *       throw error;
 *     }
 *   }
 * }
 *
 * registerShutdownSignal(SIGNAL.SIGINT);
 * ```
 */
export type CatchableSignal =
  | typeof SIGNAL.SIGINT
  | typeof SIGNAL.SIGTERM
  | typeof SIGNAL.SIGHUP
  | typeof SIGNAL.SIGUSR1
  | typeof SIGNAL.SIGUSR2
  | typeof SIGNAL.SIGBREAK;

/**
 * Frozen lookup of OS signal names.
 *
 * @example
 * ```ts
 * import { onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * try {
 *   using sub = onSignal(SIGNAL.SIGTERM, () => {
 *     console.log("SIGTERM received");
 *   });
 *   console.log(`SIGTERM active: ${!sub.disposed}`);
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.log("Signals unavailable on this platform");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export const SIGNAL = {
  SIGINT: "SIGINT",
  SIGTERM: "SIGTERM",
  SIGKILL: "SIGKILL",
  SIGHUP: "SIGHUP",
  SIGQUIT: "SIGQUIT",
  SIGABRT: "SIGABRT",
  SIGALRM: "SIGALRM",
  SIGPIPE: "SIGPIPE",
  SIGUSR1: "SIGUSR1",
  SIGUSR2: "SIGUSR2",
  SIGSEGV: "SIGSEGV",
  SIGBUS: "SIGBUS",
  SIGILL: "SIGILL",
  SIGBREAK: "SIGBREAK",
} as const;

type AsyncLifecycleHandler = () => void | Promise<void>;
type ExitLifecycleHandler = (exitCode: number) => void;

const beforeExitListeners: ListenerRegistry<AsyncLifecycleHandler> = createListenerRegistry();
const exitListeners: ListenerRegistry<ExitLifecycleHandler> = createListenerRegistry();
const suspendListeners: ListenerRegistry<AsyncLifecycleHandler> = createListenerRegistry();
const resumeListeners: ListenerRegistry<AsyncLifecycleHandler> = createListenerRegistry();
const memoryWarningListeners: ListenerRegistry<AsyncLifecycleHandler> = createListenerRegistry();
interface SignalSubscriptionGroup {
  readonly listeners: ListenerRegistry<AsyncLifecycleHandler>;
  readonly nativeSubscriptionId: number;
}

const signalGroupsByName = new Map<Signal, SignalSubscriptionGroup>();
const signalNamesByNativeId = new Map<number, Signal>();

let nextSubscriptionIdentifier = 1;
let hasDispatchedExit = false;
let hasStartedPowerMonitor = false;
let hasStartedMemoryMonitor = false;
let areDispatchersInstalled = false;

const lifecycleChannel = $ttunlov_create_host_channel($ttunlov_runtime_lifecycle_bridge, {
  defaultErrorName: "Error",
  errorConstructors: {
    Error,
    UnsupportedPlatformError,
  },
});

function runExitHandlersSynchronously(exitCode: number): void {
  if (hasDispatchedExit) {
    return;
  }
  hasDispatchedExit = true;
  exitListeners.notify(exitCode);
}

async function invokeListenersSequentially(
  listeners: readonly AsyncLifecycleHandler[],
  index: number,
): Promise<void> {
  const listener = listeners[index];
  if (listener === undefined) {
    return;
  }
  await listener();
  await invokeListenersSequentially(listeners, index + 1);
}

async function runBeforeExitHandlersSequentially(): Promise<void> {
  await invokeListenersSequentially(beforeExitListeners.snapshot(), 0);
}

function ensureDispatchersInstalled(): void {
  if (areDispatchersInstalled) {
    return;
  }
  areDispatchersInstalled = true;

  $ttunlov_runtime_lifecycle_bridge.setBeforeExitDispatcher(async (): Promise<void> => {
    try {
      await runBeforeExitHandlersSequentially();
    } finally {
      lifecycleChannel.call<boolean>("beforeExit.done");
    }
  });

  $ttunlov_runtime_lifecycle_bridge.setExitDispatcher((): void => {
    runExitHandlersSynchronously(0);
  });

  $ttunlov_runtime_lifecycle_bridge.setSignalDispatcher((subscriptionId: number): void => {
    const signalName = signalNamesByNativeId.get(subscriptionId);
    if (signalName === undefined) {
      return;
    }
    const group = signalGroupsByName.get(signalName);
    if (group === undefined) {
      return;
    }
    group.listeners.notify();
  });

  $ttunlov_runtime_lifecycle_bridge.setSuspendDispatcher((): void => {
    suspendListeners.notify();
  });

  $ttunlov_runtime_lifecycle_bridge.setResumeDispatcher((): void => {
    resumeListeners.notify();
  });

  $ttunlov_runtime_lifecycle_bridge.setMemoryWarningDispatcher((): void => {
    memoryWarningListeners.notify();
  });
}

function addLifecycleSubscription<Handler extends (...argumentsList: never[]) => void>(
  registry: ListenerRegistry<Handler>,
  handler: Handler,
  onEmpty?: () => void,
): Disposable {
  let isDisposed = false;
  const wrappedHandler = ((...argumentsList: Parameters<Handler>): unknown => {
    if (isDisposed) {
      return undefined;
    }
    return handler(...argumentsList);
  }) as Handler;
  const subscription = registry.add(wrappedHandler);

  return $ttunlov_create_disposable((): void => {
    isDisposed = true;
    subscription[Symbol.dispose]();
    if (registry.size() === 0 && onEmpty !== undefined) {
      onEmpty();
    }
  });
}

/**
 * Terminates immediately. Exits the process on the main runtime or `fork()`
 * child. In a `spawn()` worker, exits only that thread and passes `code` to
 * `worker.onExit`. Skips `onBeforeExit` and runs `onExit` synchronously.
 *
 * @param code Optional exit code.
 * @default 0
 * @supports native
 *
 * @example
 * ```ts
 * import { exit } from "ttunlov:runtime/lifecycle";
 * import { getArguments } from "ttunlov:runtime/process";
 *
 * if (args.length === 0) {
 *   console.log("Nothing to do.");
 *   exit(0);
 * }
 * ```
 */
export function exit(code?: number): never {
  ensureDispatchersInstalled();
  const numericCode = code === undefined ? 0 : Math.trunc(Number(code));
  const normalizedCode = Number.isNaN(numericCode) ? 0 : numericCode;
  runExitHandlersSynchronously(normalizedCode);
  const didRequestCooperativeExit = lifecycleChannel.call<boolean>("exit.now", {
    code: normalizedCode,
  });
  if (didRequestCooperativeExit) {
    // Inside a `spawn()` worker thread, `exit.now` sets the thread-local cooperative exit flag
    // instead of calling `std::process::exit`, so returning lets the event loop unwind cleanly.
    return undefined as never;
  }
  throw new Error("Process exit did not terminate runtime");
}

/**
 * Passive hook fired when the event loop naturally drains (skipped on
 * `exit()`). Awaits async handlers, and scheduling new work resumes the loop.
 *
 * @param handler Callback run before natural exit.
 * @returns `Disposable` subscription.
 * @supports native
 * @example
 * ```ts
 * import { onBeforeExit } from "ttunlov:runtime/lifecycle";
 *
 * using beforeExitSub = onBeforeExit(async () => {
 *   await Promise.resolve();
 *   console.log("Completed async flush before natural exit.");
 * });
 * console.log(`onBeforeExit registered: ${!beforeExitSub.disposed}`);
 * ```
 */
export function onBeforeExit(handler: AsyncLifecycleHandler): Disposable {
  ensureDispatchersInstalled();
  if (beforeExitListeners.size() === 0) {
    lifecycleChannel.call<boolean>("beforeExit.set", { enabled: true });
  }
  return addLifecycleSubscription(beforeExitListeners, handler, (): void => {
    lifecycleChannel.call<boolean>("beforeExit.set", { enabled: false });
  });
}

/**
 * Passive synchronous hook fired immediately before exit (natural drain or
 * `exit(code)`). Returned promises are not awaited.
 *
 * @param handler Synchronous callback receiving `exitCode`.
 * @returns `Disposable` subscription.
 * @supports native
 * @example
 * ```ts
 * import { onExit } from "ttunlov:runtime/lifecycle";
 *
 * using exitSub = onExit((code: number) => {
 *   console.log(`Exiting runtime with status ${code}`);
 * });
 * console.log(`onExit registered: ${!exitSub.disposed}`);
 * ```
 */
export function onExit(handler: ExitLifecycleHandler): Disposable {
  ensureDispatchersInstalled();
  if (exitListeners.size() === 0) {
    lifecycleChannel.call<boolean>("exit.set", { enabled: true });
  }
  return addLifecycleSubscription(exitListeners, handler, (): void => {
    lifecycleChannel.call<boolean>("exit.set", { enabled: false });
  });
}

/**
 * Passive hook fired on mobile background entry or desktop sleep.
 *
 * @param handler Suspend callback.
 * @returns `Disposable` subscription.
 * @supports native
 * @example
 * ```ts
 * import { onSuspend } from "ttunlov:runtime/lifecycle";
 *
 * using suspendSub = onSuspend(() => {
 *   console.log("Runtime suspended.");
 * });
 * console.log(`Suspend hook active: ${!suspendSub.disposed}`);
 * ```
 */
export function onSuspend(handler: AsyncLifecycleHandler): Disposable {
  ensureDispatchersInstalled();
  if (!hasStartedPowerMonitor) {
    hasStartedPowerMonitor = true;
    lifecycleChannel.call<boolean>("power.start");
  }
  return addLifecycleSubscription(suspendListeners, handler);
}

/**
 * Passive hook fired on mobile foreground return or desktop wake from sleep.
 *
 * @param handler Resume callback.
 * @returns `Disposable` subscription.
 * @supports native
 * @example
 * ```ts
 * import { onResume } from "ttunlov:runtime/lifecycle";
 *
 * using resumeSub = onResume(() => {
 *   console.log("Runtime resumed.");
 * });
 * console.log(`Resume hook active: ${!resumeSub.disposed}`);
 * ```
 */
export function onResume(handler: AsyncLifecycleHandler): Disposable {
  ensureDispatchersInstalled();
  if (!hasStartedPowerMonitor) {
    hasStartedPowerMonitor = true;
    lifecycleChannel.call<boolean>("power.start");
  }
  return addLifecycleSubscription(resumeListeners, handler);
}

/**
 * Passive hook fired on OS memory pressure.
 *
 * @param handler Callback to release caches or buffers.
 * @returns `Disposable` subscription.
 * @supports native
 * @example
 * ```ts
 * import { onMemoryWarning } from "ttunlov:runtime/lifecycle";
 *
 * const transientBuffers = new Map<string, Uint8Array>();
 *
 * using memSub = onMemoryWarning(() => {
 *   transientBuffers.clear();
 *   console.log("Evicted transient buffers on OS memory pressure.");
 * });
 * console.log(`Memory warning hook active: ${!memSub.disposed}`);
 * ```
 */
export function onMemoryWarning(handler: AsyncLifecycleHandler): Disposable {
  ensureDispatchersInstalled();
  if (!hasStartedMemoryMonitor) {
    hasStartedMemoryMonitor = true;
    lifecycleChannel.call<boolean>("memory.start");
  }
  return addLifecycleSubscription(memoryWarningListeners, handler);
}

/**
 * Desktop OS signal listener. Keeps the event loop alive while active.
 *
 * @param signal Catchable signal from `SIGNAL`.
 * @param handler Signal callback.
 * @returns `Disposable` subscription.
 * @throws `UnsupportedPlatformError` On unsupported platforms, inside `spawn()`
 *   worker threads (`isWorker === true`), on `macos` or `linux` for
 *   `SIGNAL.SIGBREAK`, or on `windows` for `SIGNAL.SIGHUP`, `SIGNAL.SIGUSR1`,
 *   or `SIGNAL.SIGUSR2` (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { exit, onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 *
 * try {
 *   using sigint = onSignal(SIGNAL.SIGINT, () => {
 *     sigint[Symbol.dispose]();
 *     exit(0);
 *   });
 *   console.log(`SIGINT registered (disposed=${sigint.disposed})`);
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.log("Signal handling unsupported in this context.");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function onSignal(signal: CatchableSignal, handler: AsyncLifecycleHandler): Disposable {
  ensureDispatchersInstalled();
  let group = signalGroupsByName.get(signal);
  if (group === undefined) {
    const nativeSubscriptionId = nextSubscriptionIdentifier;
    nextSubscriptionIdentifier += 1;
    lifecycleChannel.call<boolean>("signal.subscribe", { signal, id: nativeSubscriptionId });
    group = {
      nativeSubscriptionId,
      listeners: createListenerRegistry(),
    };
    signalGroupsByName.set(signal, group);
    signalNamesByNativeId.set(nativeSubscriptionId, signal);
  }

  const activeGroup = group;
  return addLifecycleSubscription(activeGroup.listeners, handler, (): void => {
    if (signalGroupsByName.get(signal) === activeGroup) {
      signalGroupsByName.delete(signal);
      signalNamesByNativeId.delete(activeGroup.nativeSubscriptionId);
      lifecycleChannel.call<boolean>("signal.unsubscribe", {
        id: activeGroup.nativeSubscriptionId,
      });
    }
  });
}
