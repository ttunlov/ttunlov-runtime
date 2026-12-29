/**
 * `globalThis/async-context`: Ambient `AsyncContext` declarations (`AsyncContext.Variable` and `AsyncContext.Snapshot`).
 */

declare namespace AsyncContext {
  interface VariableOptions<Value = unknown> {
    readonly defaultValue?: Value;
    readonly name?: string;
  }

  class Variable<Value = unknown> {
    readonly name: string;
    constructor(options?: VariableOptions<Value>);
    get(): Value | undefined;
    run<Callback extends (this: never, ...argumentsList: never[]) => unknown>(
      value: Value,
      callback: Callback,
      ...argumentsList: Parameters<Callback>
    ): ReturnType<Callback>;
  }

  class Snapshot {
    static wrap<Callback extends (this: never, ...argumentsList: never[]) => unknown>(
      callback: Callback,
    ): Callback;
    constructor();
    run<Callback extends (this: never, ...argumentsList: never[]) => unknown>(
      callback: Callback,
      ...argumentsList: Parameters<Callback>
    ): ReturnType<Callback>;
  }
}
