/**
 * Installs HTML timer globals (`setTimeout`, `setInterval`, `clearTimeout`,
 * `clearInterval`, and `queueMicrotask`) backed by the native timer bridge.
 *
 * @module ttunlov:web/timers
 * @internal
 */
import { wrapWithAsyncContext } from "ttunlov:web/_internal/runtime";

/** Native host bridge contract for HTML timer scheduling calls. */
export interface TimersNativeBridge {
  __dispatch_timer?: (timerId: number) => void;
  timer_cancel(timerId: number): void;
  timer_schedule(delayMilliseconds: number, isRepeatingFlag: number): number;
}

interface TimerRecord {
  callbackArguments: readonly unknown[];
  isRepeating: boolean;
  callback: (...callbackArguments: readonly unknown[]) => void;
}

interface TimersGlobal {
  clearInterval: (timerId?: number) => void;
  clearTimeout: (timerId?: number) => void;
  queueMicrotask: (callback: () => void) => void;
  setInterval: (
    callback: (...callbackArguments: readonly unknown[]) => void,
    delay?: number,
    ...callbackArguments: readonly unknown[]
  ) => number;
  setTimeout: (
    callback: (...callbackArguments: readonly unknown[]) => void,
    delay?: number,
    ...callbackArguments: readonly unknown[]
  ) => number;
}

function clampDelayMilliseconds(delay: unknown): number {
  if (delay === undefined) {
    return 0;
  }
  const delayMilliseconds = Number(delay);
  if (!Number.isFinite(delayMilliseconds) || delayMilliseconds <= 0) {
    return 0;
  }
  return Math.trunc(delayMilliseconds);
}

function enqueueMicrotask(task: () => void): void {
  if (typeof task !== "function") {
    throw new TypeError("queueMicrotask callback must be a function");
  }
  void Promise.resolve().then(function runMicrotask(): null {
    task();
    return null;
  });
}

function scheduleNativeTimer(
  __native: Readonly<TimersNativeBridge>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers scheduled timer in place
  activeTimers: Map<number, TimerRecord>,
  callback: unknown,
  delay: unknown,
  callbackArguments: readonly unknown[],
  isRepeating: boolean,
): number {
  if (typeof callback !== "function") {
    throw new TypeError("Timer callback must be a function");
  }
  const delayMilliseconds = clampDelayMilliseconds(delay);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- guarded by typeof callback === "function"
  const rawCallback = callback as (...innerArguments: readonly unknown[]) => void;
  const wrappedCallback = wrapWithAsyncContext(rawCallback);
  const timerId = __native.timer_schedule(delayMilliseconds, isRepeating ? 1 : 0);
  activeTimers.set(timerId, {
    callback: wrappedCallback,
    callbackArguments,
    isRepeating,
  });
  return timerId;
}

function cancelNativeTimer(
  __native: Readonly<TimersNativeBridge>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes cancelled timer in place
  activeTimers: Map<number, TimerRecord>,
  timerId: unknown,
): void {
  if (timerId === undefined || timerId === null) {
    return;
  }
  const numericTimerId = Number(timerId);
  if (!Number.isFinite(numericTimerId) || numericTimerId <= 0) {
    return;
  }
  activeTimers.delete(numericTimerId);
  __native.timer_cancel(numericTimerId);
}

/**
 * Installs `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`, and `queueMicrotask`
 * onto `globalThis`.
 *
 * @param __native Native host bridge implementing timer schedule and cancel calls
 */
export function installTimers(__native: Readonly<TimersNativeBridge>): void {
  const activeTimers = new Map<number, TimerRecord>();
  Reflect.set(__native, "__dispatch_timer", function dispatchTimer(timerId: number): void {
    const timerRecord = activeTimers.get(timerId);
    if (timerRecord === undefined) {
      return;
    }
    if (!timerRecord.isRepeating) {
      activeTimers.delete(timerId);
    }
    timerRecord.callback(...timerRecord.callbackArguments);
  });

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- installs timer globals onto globalThis
  const globalObject = globalThis as unknown as TimersGlobal;
  globalObject.setTimeout = function setTimeout(
    callback: (...callbackArguments: readonly unknown[]) => void,
    delay?: number,
    ...callbackArguments: readonly unknown[]
  ): number {
    return scheduleNativeTimer(__native, activeTimers, callback, delay, callbackArguments, false);
  };
  globalObject.setInterval = function setInterval(
    callback: (...callbackArguments: readonly unknown[]) => void,
    delay?: number,
    ...callbackArguments: readonly unknown[]
  ): number {
    return scheduleNativeTimer(__native, activeTimers, callback, delay, callbackArguments, true);
  };
  globalObject.clearTimeout = function clearTimeout(timerId?: number): void {
    cancelNativeTimer(__native, activeTimers, timerId);
  };
  globalObject.clearInterval = function clearInterval(timerId?: number): void {
    cancelNativeTimer(__native, activeTimers, timerId);
  };
  globalObject.queueMicrotask = enqueueMicrotask;
}
