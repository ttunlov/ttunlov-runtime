/**
 * Timers and microtask scheduling (`setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `queueMicrotask`).
 *
 * @module globalThis/timers
 * @category Globals
 */

/**
 * Cancels a repeating timer created by `setInterval()`. Passing `undefined` or an
 * already-cleared ID is a safe no-op.
 *
 * @param id Numeric timer identifier returned by `setInterval()`.
 * @returns `void`.
 * @example
 * ```ts
 * let count = 0;
 * const timerId = setInterval(() => {
 *   count += 1;
 *   console.log(`Tick ${count}`);
 *   if (count >= 3) {
 *     clearInterval(timerId);
 *   }
 * }, 20);
 * ```
 */
declare function clearInterval(id?: number): void;

/**
 * Cancels a pending one-shot timer created by `setTimeout()`. Passing `undefined` or an
 * already-fired/cleared ID is a safe no-op.
 *
 * @param id Numeric timer identifier returned by `setTimeout()`.
 * @returns `void`.
 * @example
 * ```ts
 * const timerId = setTimeout(() => {
 *   console.log("This will not run");
 * }, 500);
 *
 * clearTimeout(timerId);
 * ```
 */
declare function clearTimeout(id?: number): void;

/**
 * Enqueues `callback` to execute immediately after the current synchronous call stack
 * unwinds and before the event loop yields to timers or I/O callbacks.
 *
 * @param callback Zero-argument callback to run on the microtask queue.
 * @returns `void`.
 * @throws `TypeError` When `callback` is not a function.
 * @example
 * ```ts
 * const order: string[] = [];
 *
 * order.push("sync-1");
 * queueMicrotask(() => {
 *   order.push("microtask");
 *   console.log(order.join(" -> "));
 * });
 * order.push("sync-2");
 * ```
 */
declare function queueMicrotask(callback: () => void): void;

/**
 * Schedules `callback` to execute repeatedly every `delayMilliseconds` milliseconds
 * (clamped to `>= 0`, defaulting to `0`), forwarding any trailing `callbackArguments`.
 *
 * @param callback Function invoked on each interval tick.
 * @param delayMilliseconds Interval duration in milliseconds (defaults to `0`).
 * @param callbackArguments Optional arguments forwarded to `callback` on each invocation.
 * @returns Positive numeric timer ID that can be passed to `clearInterval()`.
 * @throws `TypeError` When `callback` is not a function.
 * @example
 * ```ts
 * let remaining = 2;
 * const id = setInterval(
 *   (label: string) => {
 *     console.log(`${label}: ${remaining}`);
 *     remaining -= 1;
 *     if (remaining <= 0) {
 *       clearInterval(id);
 *     }
 *   },
 *   25,
 *   "countdown",
 * );
 * ```
 */
declare function setInterval<TArgs extends unknown[]>(
  callback: (...callbackArguments: TArgs) => void,
  delayMilliseconds?: number,
  ...callbackArguments: TArgs
): number;

/**
 * Schedules `callback` to execute once after `delayMilliseconds` milliseconds
 * (clamped to `>= 0`, defaulting to `0`), forwarding any trailing `callbackArguments`.
 *
 * @param callback Function invoked when the timer expires.
 * @param delayMilliseconds Delay in milliseconds (defaults to `0`).
 * @param callbackArguments Optional arguments forwarded to `callback`.
 * @returns Positive numeric timer ID that can be passed to `clearTimeout()`.
 * @throws `TypeError` When `callback` is not a function.
 * @example
 * ```ts
 * const { promise, resolve } = Promise.withResolvers<string>();
 *
 * setTimeout(
 *   (greeting: string, target: string) => {
 *     resolve(`${greeting}, ${target}!`);
 *   },
 *   10,
 *   "Hello",
 *   "ttunlov",
 * );
 *
 * console.log(await promise);
 * ```
 */
declare function setTimeout<TArgs extends unknown[]>(
  callback: (...callbackArguments: TArgs) => void,
  delayMilliseconds?: number,
  ...callbackArguments: TArgs
): number;
