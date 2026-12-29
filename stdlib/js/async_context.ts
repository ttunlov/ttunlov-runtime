/* oxlint-disable max-classes-per-file */
/**
 * Installs the `AsyncContext` global (`AsyncContext.Variable` and
 * `AsyncContext.Snapshot`). Native `Promise` and `async`/`await` propagation
 * is hooked directly in Hermes's `01-Promise.js` via
 * `patches/hermes/propagate-async-context.patch`, while timer and scheduling
 * callbacks wrap via `AsyncContext.Snapshot.wrap`.
 *
 * @module
 * @internal
 */

type AnyFunction = (this: never, ...argumentsList: never[]) => unknown;

interface AsyncContextVariableOptions<Value> {
  readonly defaultValue?: Value;
  readonly name?: string;
}

interface AsyncContextGlobal {
  AsyncContext?: {
    readonly Snapshot: typeof AsyncContextSnapshot;
    readonly Variable: typeof AsyncContextVariable;
  };
}

class ContextMapping {
  private readonly entries: Map<AsyncContextVariable<unknown>, unknown>;
  private isFrozenFlag: boolean;

  constructor(entries: Map<AsyncContextVariable<unknown>, unknown>) {
    this.entries = entries;
    this.isFrozenFlag = false;
  }

  delete<Value>(key: AsyncContextVariable<Value>): ContextMapping {
    const target = this.forkIfFrozen();
    target.entries.delete(key as AsyncContextVariable<unknown>);
    return target;
  }

  freeze(): void {
    this.isFrozenFlag = true;
  }

  get<Value>(key: AsyncContextVariable<Value>): Value | undefined {
    return this.entries.get(key as AsyncContextVariable<unknown>) as Value | undefined;
  }

  has<Value>(key: AsyncContextVariable<Value>): boolean {
    return this.entries.has(key as AsyncContextVariable<unknown>);
  }

  isFrozen(): boolean {
    return this.isFrozenFlag;
  }

  set<Value>(key: AsyncContextVariable<Value>, value: Value): ContextMapping {
    const target = this.forkIfFrozen();
    target.entries.set(key as AsyncContextVariable<unknown>, value);
    return target;
  }

  private forkIfFrozen(): ContextMapping {
    if (this.isFrozenFlag) {
      return new ContextMapping(new Map(this.entries));
    }
    return this;
  }
}

class FrozenContextRevert {
  private readonly savedMapping: ContextMapping;

  constructor(savedMapping: ContextMapping) {
    this.savedMapping = savedMapping;
  }

  restore(_currentMapping: ContextMapping): ContextMapping {
    return this.savedMapping;
  }
}

class MutableContextRevert<Value> {
  private readonly hadPreviousValue: boolean;
  private readonly key: AsyncContextVariable<Value>;
  private readonly previousValue: Value | undefined;

  constructor(mapping: ContextMapping, key: AsyncContextVariable<Value>) {
    this.key = key;
    this.hadPreviousValue = mapping.has(key);
    this.previousValue = mapping.get(key);
  }

  restore(currentMapping: ContextMapping): ContextMapping {
    if (this.hadPreviousValue) {
      return currentMapping.set(this.key, this.previousValue);
    }
    return currentMapping.delete(this.key);
  }
}

type ContextRevert<Value = unknown> = FrozenContextRevert | MutableContextRevert<Value>;

let currentMapping = new ContextMapping(new Map());

function storageHas<Value>(key: AsyncContextVariable<Value>): boolean {
  return currentMapping.has(key);
}

function storageGet<Value>(key: AsyncContextVariable<Value>): Value | undefined {
  return currentMapping.get(key);
}

function storageSet<Value>(key: AsyncContextVariable<Value>, value: Value): ContextRevert<Value> {
  const previous = currentMapping;
  const revert: ContextRevert<Value> = previous.isFrozen()
    ? new FrozenContextRevert(previous)
    : new MutableContextRevert(previous, key);
  currentMapping = currentMapping.set(key, value);
  return revert;
}

function storageRestore<Value>(revert: ContextRevert<Value>): void {
  currentMapping = revert.restore(currentMapping);
}

function storageSnapshot(): FrozenContextRevert {
  currentMapping.freeze();
  return new FrozenContextRevert(currentMapping);
}

function storageSwitch(snapshot: FrozenContextRevert): FrozenContextRevert {
  const previous = currentMapping;
  currentMapping = snapshot.restore(previous);
  return new FrozenContextRevert(previous);
}

function runWithSnapshot<Callback extends AnyFunction>(
  callback: Callback,
  receiver: unknown,
  argumentsList: readonly unknown[],
  snapshot: FrozenContextRevert,
): ReturnType<Callback> {
  const revert = storageSwitch(snapshot);
  try {
    return Reflect.apply(callback, receiver, argumentsList) as ReturnType<Callback>;
  } finally {
    storageRestore(revert);
  }
}

class AsyncContextVariable<Value = unknown> {
  private readonly defaultValue: Value | undefined;
  private readonly variableName: string;

  constructor(options?: AsyncContextVariableOptions<Value>) {
    if (options !== undefined && options !== null) {
      this.variableName =
        "name" in options && options.name !== undefined ? String(options.name) : "";
      this.defaultValue = options.defaultValue;
    } else {
      this.variableName = "";
      this.defaultValue = undefined;
    }
  }

  get name(): string {
    return this.variableName;
  }

  get(): Value | undefined {
    return storageHas(this) ? storageGet(this) : this.defaultValue;
  }

  run<Callback extends AnyFunction>(
    value: Value,
    callback: Callback,
    ...argumentsList: Parameters<Callback>
  ): ReturnType<Callback> {
    if (typeof callback !== "function") {
      throw new TypeError("AsyncContext.Variable.prototype.run callback must be a function");
    }
    const revert = storageSet(this, value);
    try {
      return Reflect.apply(callback, undefined, argumentsList) as ReturnType<Callback>;
    } finally {
      storageRestore(revert);
    }
  }
}

Object.defineProperty(AsyncContextVariable.prototype, Symbol.toStringTag, {
  configurable: true,
  enumerable: false,
  value: "AsyncContext.Variable",
  writable: false,
});

class AsyncContextSnapshot {
  private readonly capturedSnapshot: FrozenContextRevert;

  constructor() {
    this.capturedSnapshot = storageSnapshot();
  }

  static wrap<Callback extends AnyFunction>(callback: Callback): Callback {
    if (typeof callback !== "function") {
      throw new TypeError("AsyncContext.Snapshot.wrap callback must be a function");
    }
    const snapshot = storageSnapshot();
    function wrapped(this: unknown, ...argumentsList: Parameters<Callback>): ReturnType<Callback> {
      return runWithSnapshot(callback, this, argumentsList, snapshot);
    }
    return wrapped as unknown as Callback;
  }

  run<Callback extends AnyFunction>(
    callback: Callback,
    ...argumentsList: Parameters<Callback>
  ): ReturnType<Callback> {
    if (typeof callback !== "function") {
      throw new TypeError("AsyncContext.Snapshot.prototype.run callback must be a function");
    }
    return runWithSnapshot(callback, undefined, argumentsList, this.capturedSnapshot);
  }
}

Object.defineProperty(AsyncContextSnapshot.prototype, Symbol.toStringTag, {
  configurable: true,
  enumerable: false,
  value: "AsyncContext.Snapshot",
  writable: false,
});

/**
 * Installs `globalThis.AsyncContext` (`Variable` and `Snapshot`).
 */
export function installAsyncContext(): void {
  const globalObject = globalThis as unknown as AsyncContextGlobal;
  if (globalObject.AsyncContext !== undefined) {
    return;
  }

  const asyncContextNamespace = {
    Snapshot: AsyncContextSnapshot,
    Variable: AsyncContextVariable,
  };
  Object.defineProperty(asyncContextNamespace, Symbol.toStringTag, {
    configurable: true,
    enumerable: false,
    value: "AsyncContext",
    writable: false,
  });

  Object.defineProperty(globalObject, "AsyncContext", {
    configurable: true,
    enumerable: false,
    value: asyncContextNamespace,
    writable: true,
  });
}
