/**
 * Installs the `AsyncContext` global (`AsyncContext.Variable` and
 * `AsyncContext.Snapshot`). Native `Promise` and `async`/`await` propagation
 * is hooked directly in Hermes's `01-Promise.js` via
 * `patches/hermes/propagate-async-context.patch`, while timer and scheduling
 * callbacks wrap via `AsyncContext.Snapshot.wrap`.
 *
 * @module ttunlov:js/async_context
 * @internal
 */

interface AsyncContextVariableOptions<Value> {
  readonly defaultValue?: Value;
  readonly name?: string;
}

class ContextMapping {
  private readonly entries: Map<Readonly<AsyncContextVariable>, unknown>;
  private isFrozenFlag: boolean;

  constructor(entries?: Readonly<ReadonlyMap<Readonly<AsyncContextVariable>, unknown>>) {
    this.entries =
      entries === undefined ? new Map<Readonly<AsyncContextVariable>, unknown>() : new Map(entries);
    this.isFrozenFlag = false;
  }

  delete<Value>(key: Readonly<AsyncContextVariable<Value>>): ContextMapping {
    const target = this.forkIfFrozen();
    target.entries.delete(key);
    return target;
  }

  freeze(): void {
    this.isFrozenFlag = true;
  }

  get<Value>(key: Readonly<AsyncContextVariable<Value>>): Value | undefined {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- heterogeneous Map is keyed by typed AsyncContextVariable<Value> instances
    return this.entries.get(key) as Value | undefined;
  }

  has<Value>(key: Readonly<AsyncContextVariable<Value>>): boolean {
    return this.entries.has(key);
  }

  isFrozen(): boolean {
    return this.isFrozenFlag;
  }

  set<Value>(key: Readonly<AsyncContextVariable<Value>>, value: Value): ContextMapping {
    const target = this.forkIfFrozen();
    target.entries.set(key, value);
    return target;
  }

  private forkIfFrozen(): ContextMapping {
    if (this.isFrozenFlag) {
      return new ContextMapping(this.entries);
    }
    return this;
  }
}

class FrozenContextRevert {
  private readonly savedMapping: ContextMapping;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- captures mutable ContextMapping reference for zero-allocation context snapshot restoration
  constructor(savedMapping: ContextMapping) {
    this.savedMapping = savedMapping;
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- implements ContextRevert restore contract over active ContextMapping
  restore(_currentMapping: ContextMapping): ContextMapping {
    return this.savedMapping;
  }
}

class MutableContextRevert<Value> {
  private readonly hadPreviousValue: boolean;
  private readonly key: Readonly<AsyncContextVariable<Value>>;
  private readonly previousValue: Value | undefined;

  constructor(mapping: Readonly<ContextMapping>, key: Readonly<AsyncContextVariable<Value>>) {
    this.key = key;
    this.hadPreviousValue = mapping.has(key);
    this.previousValue = mapping.get(key);
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates active ContextMapping in place to revert variable binding without Map allocation
  restore(currentMapping: ContextMapping): ContextMapping {
    if (this.hadPreviousValue) {
      return currentMapping.set(this.key, this.previousValue);
    }
    return currentMapping.delete(this.key);
  }
}

type ContextRevert<Value = unknown> = FrozenContextRevert | MutableContextRevert<Value>;

let currentMapping = new ContextMapping();

function storageHas<Value>(key: Readonly<AsyncContextVariable<Value>>): boolean {
  return currentMapping.has(key);
}

function storageGet<Value>(key: Readonly<AsyncContextVariable<Value>>): Value | undefined {
  return currentMapping.get(key);
}

function storageSet<Value>(
  key: Readonly<AsyncContextVariable<Value>>,
  value: Value,
): ContextRevert<Value> {
  const previous = currentMapping;
  const revert: ContextRevert<Value> = previous.isFrozen()
    ? new FrozenContextRevert(previous)
    : new MutableContextRevert(previous, key);
  currentMapping = currentMapping.set(key, value);
  return revert;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- executes revert state machine mutating active ContextMapping in place
function storageRestore<Value>(revert: ContextRevert<Value>): void {
  currentMapping = revert.restore(currentMapping);
}

function storageSnapshot(): FrozenContextRevert {
  currentMapping.freeze();
  return new FrozenContextRevert(currentMapping);
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- switches active ContextMapping via snapshot revert handle
function storageSwitch(snapshot: FrozenContextRevert): FrozenContextRevert {
  const previous = currentMapping;
  currentMapping = snapshot.restore(previous);
  return new FrozenContextRevert(previous);
}

function runWithSnapshot<Arguments extends readonly unknown[], Result>(
  callback: (...argumentsList: Arguments) => Result,
  receiver: unknown,
  argumentsList: Arguments,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- activates captured snapshot ContextMapping across callback execution
  snapshot: FrozenContextRevert,
): Result {
  const revert = storageSwitch(snapshot);
  try {
    return Reflect.apply<unknown, Arguments, Result>(callback, receiver, argumentsList);
  } finally {
    storageRestore(revert);
  }
}

class AsyncContextVariable<Value = unknown> {
  private readonly defaultValue: Value | undefined;
  private readonly variableName: string;

  constructor(options?: AsyncContextVariableOptions<Value>) {
    if (options !== undefined && options !== null) {
      this.variableName = "name" in options && options.name !== undefined ? options.name : "";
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

  run<Arguments extends readonly unknown[], Result>(
    value: Value,
    callback: (...argumentsList: Arguments) => Result,
    ...argumentsList: Arguments
  ): Result {
    if (typeof callback !== "function") {
      throw new TypeError("AsyncContext.Variable.prototype.run callback must be a function");
    }
    const revert = storageSet(this, value);
    try {
      return Reflect.apply<undefined, Arguments, Result>(callback, undefined, argumentsList);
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

  static wrap<Arguments extends readonly unknown[], Result>(
    callback: (...argumentsList: Arguments) => Result,
  ): (...argumentsList: Arguments) => Result {
    if (typeof callback !== "function") {
      throw new TypeError("AsyncContext.Snapshot.wrap callback must be a function");
    }
    const snapshot = storageSnapshot();
    function wrapped(this: unknown, ...argumentsList: Arguments): Result {
      return runWithSnapshot(callback, this, argumentsList, snapshot);
    }
    return wrapped;
  }

  run<Arguments extends readonly unknown[], Result>(
    callback: (...argumentsList: Arguments) => Result,
    ...argumentsList: Arguments
  ): Result {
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
  const existing: unknown = Reflect.get(globalThis, "AsyncContext");
  if (existing !== undefined) {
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

  Object.defineProperty(globalThis, "AsyncContext", {
    configurable: true,
    enumerable: false,
    value: asyncContextNamespace,
    writable: true,
  });
}
