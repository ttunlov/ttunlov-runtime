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
    // oxlint-disable-next-line typescript/no-explicit-any
    run<Callback extends (...argumentsList: any[]) => any>(
      value: Value,
      callback: Callback,
      ...argumentsList: Parameters<Callback>
    ): ReturnType<Callback>;
  }

  class Snapshot {
    // oxlint-disable-next-line typescript/no-explicit-any
    static wrap<Callback extends (...argumentsList: any[]) => any>(callback: Callback): Callback;
    constructor();
    // oxlint-disable-next-line typescript/no-explicit-any
    run<Callback extends (...argumentsList: any[]) => any>(
      callback: Callback,
      ...argumentsList: Parameters<Callback>
    ): ReturnType<Callback>;
  }
}
