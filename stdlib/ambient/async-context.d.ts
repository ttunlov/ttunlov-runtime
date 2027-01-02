/**
 * Propagates contextual values across asynchronous callbacks and task boundaries.
 *
 * @module globalThis/async-context
 * @category Globals
 */

declare namespace AsyncContext {
  /**
   * Configuration options for creating an `AsyncContext.Variable`.
   */
  interface VariableOptions<Value = unknown> {
    /**
     * Fallback value returned by `get()` when no value is bound in the current execution context.
     *
     * @default `undefined`
     */
    readonly defaultValue?: Value;
    /**
     * Optional label identifying this variable in diagnostics.
     *
     * @default `""`
     */
    readonly name?: string;
  }

  /**
   * Stores a contextual value scoped to a `run()` call and propagated automatically across asynchronous boundaries.
   *
   * @example
   * ```ts
   * const requestId = new AsyncContext.Variable<string>({
   *   name: "requestId",
   *   defaultValue: "anonymous",
   * });
   *
   * async function logOperation(): Promise<void> {
   *   await Promise.resolve();
   *   console.log(requestId.get());
   * }
   *
   * await requestId.run("req-42", logOperation);
   * console.log(requestId.get()); // "anonymous"
   * ```
   */
  class Variable<Value = unknown> {
    /** Diagnostic label for this variable. */
    readonly name: string;
    /**
     * Creates a new context variable.
     *
     * @param options Optional variable label and default value.
     */
    constructor(options?: VariableOptions<Value>);
    /**
     * Returns the value bound in the current execution context, or `defaultValue` if unset.
     *
     * @returns Current contextual value or `undefined`.
     */
    get(): Value | undefined;
    /**
     * Executes `callback` with `value` bound to this variable for its synchronous and asynchronous execution.
     *
     * @param value Value to bind for the duration of the call.
     * @param callback Function to invoke under the new binding.
     * @param argumentsList Arguments forwarded to `callback`.
     * @returns Return value of `callback`.
     */
    run<Callback extends (this: never, ...argumentsList: never[]) => unknown>(
      value: Value,
      callback: Callback,
      ...argumentsList: Parameters<Callback>
    ): ReturnType<Callback>;
  }

  /**
   * Captures the current values of all `AsyncContext.Variable` instances so callbacks can run under that snapshot later.
   *
   * @example
   * ```ts
   * const tenant = new AsyncContext.Variable<string>();
   *
   * let deferredLog = (): void => {};
   * tenant.run("acme", () => {
   *   deferredLog = AsyncContext.Snapshot.wrap(() => {
   *     console.log(tenant.get()); // "acme"
   *   });
   * });
   *
   * deferredLog();
   * ```
   */
  class Snapshot {
    /**
     * Wraps `callback` so every invocation executes inside a snapshot of the current context variables.
     *
     * @param callback Function to bind to the current snapshot.
     * @returns Wrapped function executing within the captured context.
     */
    static wrap<Callback extends (this: never, ...argumentsList: never[]) => unknown>(
      callback: Callback,
    ): Callback;
    /** Captures a snapshot of all current context variable bindings. */
    constructor();
    /**
     * Invokes `callback` inside this captured snapshot.
     *
     * @param callback Function to execute.
     * @param argumentsList Arguments forwarded to `callback`.
     * @returns Return value of `callback`.
     */
    run<Callback extends (this: never, ...argumentsList: never[]) => unknown>(
      callback: Callback,
      ...argumentsList: Parameters<Callback>
    ): ReturnType<Callback>;
  }
}
