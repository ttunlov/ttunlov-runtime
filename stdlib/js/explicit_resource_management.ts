/* oxlint-disable max-lines */
/**
 * Installs Explicit Resource Management globals (`Symbol.dispose`,
 * `Symbol.asyncDispose`, `SuppressedError`, `DisposableStack`, and
 * `AsyncDisposableStack`).
 *
 * @module ttunlov:js/explicit_resource_management
 * @internal
 */
type StackKind = "DisposableStack" | "AsyncDisposableStack";

interface DisposeRecord {
  receiver: unknown;
  disposeMethod: (this: unknown) => unknown;
}

interface StackState {
  entries: DisposeRecord[];
  isDisposed: boolean;
  kind: StackKind;
}

interface SuppressedErrorInstance {
  error: unknown;
  message: string;
  name: string;
  suppressed: unknown;
}

interface SuppressedErrorConstructor {
  prototype: SuppressedErrorInstance;
  new (error: unknown, suppressed: unknown, message?: string): Error;
  (error: unknown, suppressed: unknown, message?: string): Error;
}

interface ExplicitResourceManagementGlobal {
  readonly AsyncDisposableStack: unknown;
  readonly DisposableStack: unknown;
  readonly SuppressedError: new (error: unknown, suppressed: unknown, message?: string) => Error;
}

interface SymbolWithDispose {
  asyncDispose: symbol;
  dispose: symbol;
}

const STATE_SLOT = Symbol("ttunlov.disposableStackState");

function getGlobalNamespace(): ExplicitResourceManagementGlobal {
  return globalThis;
}

function getSymbolNamespace(): SymbolWithDispose {
  return Symbol;
}

function requireStackState(stack: unknown, expectedKind: StackKind): StackState {
  if (stack === null || stack === undefined || typeof stack !== "object") {
    throw new TypeError("Invalid " + expectedKind + " receiver");
  }
  const state: unknown = Reflect.get(stack, STATE_SLOT);
  if (
    typeof state !== "object" ||
    state === null ||
    !("kind" in state) ||
    state.kind !== expectedKind
  ) {
    throw new TypeError("Invalid " + expectedKind + " receiver");
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- private non-enumerable STATE_SLOT symbol only stores StackState created by initializeStackState
  return state as StackState;
}

function initializeStackState(instance: object, kind: StackKind): void {
  const state: StackState = {
    kind,
    isDisposed: false,
    entries: [],
  };
  Object.defineProperty(instance, STATE_SLOT, {
    value: state,
    writable: false,
    enumerable: false,
    configurable: false,
  });
}

function installDisposeSymbols(): {
  readonly asyncDisposeSymbol: symbol;
  readonly disposeSymbol: symbol;
} {
  const disposeSymbol = Symbol("Symbol.dispose");
  const asyncDisposeSymbol = Symbol("Symbol.asyncDispose");
  Object.defineProperty(Symbol, "dispose", {
    value: disposeSymbol,
    writable: false,
    enumerable: false,
    configurable: false,
  });
  Object.defineProperty(Symbol, "asyncDispose", {
    value: asyncDisposeSymbol,
    writable: false,
    enumerable: false,
    configurable: false,
  });
  return {
    disposeSymbol,
    asyncDisposeSymbol,
  };
}

function installSuppressedError(globalObject: object): void {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- polyfill installs ES SuppressedError constructor function matching SuppressedErrorConstructor
  const SuppressedErrorConstructorFunction = function SuppressedError(
    this: unknown,
    error: unknown,
    suppressed: unknown,
    message?: string,
  ): SuppressedErrorInstance {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.create returns any; initializes SuppressedError instance
    const instance = (
      this instanceof SuppressedErrorConstructorFunction
        ? this
        : Object.create(SuppressedErrorConstructorFunction.prototype)
    ) as SuppressedErrorInstance;
    instance.name = "SuppressedError";
    instance.error = error;
    instance.suppressed = suppressed;
    if (message !== undefined) {
      instance.message = message;
    }
    const captureStackTrace: unknown = Reflect.get(Error, "captureStackTrace");
    if (typeof captureStackTrace === "function") {
      Reflect.apply(captureStackTrace, Error, [instance, SuppressedErrorConstructorFunction]);
    }
    return instance;
  } as unknown as SuppressedErrorConstructor;

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Object.create returns any; derives SuppressedError.prototype from Error.prototype
  SuppressedErrorConstructorFunction.prototype = Object.create(
    Error.prototype,
  ) as SuppressedErrorInstance;
  Reflect.set(
    SuppressedErrorConstructorFunction.prototype,
    "constructor",
    SuppressedErrorConstructorFunction,
  );
  SuppressedErrorConstructorFunction.prototype.name = "SuppressedError";
  SuppressedErrorConstructorFunction.prototype.message = "";
  Object.setPrototypeOf(SuppressedErrorConstructorFunction, Error);
  Reflect.set(globalObject, "SuppressedError", SuppressedErrorConstructorFunction);
}

function requireOpenStackState(stack: unknown, expectedKind: StackKind): StackState {
  const state = requireStackState(stack, expectedKind);
  if (state.isDisposed) {
    throw new ReferenceError(expectedKind + " has already been disposed");
  }
  return state;
}

function moveStackEntries<StackType extends object>(
  sourceStack: unknown,
  expectedKind: StackKind,
  createTargetStack: () => StackType,
): StackType {
  const state = requireOpenStackState(sourceStack, expectedKind);
  const nextStack = createTargetStack();
  const nextState = requireStackState(nextStack, expectedKind);
  nextState.entries = state.entries;
  state.entries = [];
  state.isDisposed = true;
  return nextStack;
}

function combineDisposalError(
  globalObject: Readonly<ExplicitResourceManagementGlobal>,
  hasError: boolean,
  currentError: unknown,
  nextError: unknown,
): unknown {
  if (!hasError) {
    return nextError;
  }
  return new globalObject.SuppressedError(
    nextError,
    currentError,
    "An error was suppressed during disposal",
  );
}

interface AsyncDisposalState {
  currentError: unknown;
  readonly globalObject: Readonly<ExplicitResourceManagementGlobal>;
  hasError: boolean;
  readonly pendingEntries: DisposeRecord[];
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- pops pendingEntries and accumulates error state in place for recursive async disposal
async function disposeRemainingAsyncEntries(state: AsyncDisposalState): Promise<void> {
  const entry = state.pendingEntries.pop();
  if (entry === undefined) {
    return;
  }
  try {
    await entry.disposeMethod.call(entry.receiver);
  } catch (error) {
    state.currentError = combineDisposalError(
      state.globalObject,
      state.hasError,
      state.currentError,
      error,
    );
    state.hasError = true;
  }
  await disposeRemainingAsyncEntries(state);
}

async function disposeAsyncEntriesSequentially(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- consumes caller-owned disposal stack entries in LIFO order via pop() without copying
  pendingEntries: DisposeRecord[],
  globalObject: Readonly<ExplicitResourceManagementGlobal>,
): Promise<void> {
  const state: AsyncDisposalState = {
    currentError: undefined,
    globalObject,
    hasError: false,
    pendingEntries,
  };
  await disposeRemainingAsyncEntries(state);
  if (state.hasError) {
    throw state.currentError;
  }
}

function pushUsed<T>(stack: unknown, kind: StackKind, value: T, isAsync: boolean): T {
  const state = requireOpenStackState(stack, kind);
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value !== "object" && typeof value !== "function") {
    throw new TypeError(kind + ".prototype.use requires an object or function");
  }
  const { dispose: disposeSymbol, asyncDispose: asyncDisposeSymbol } = getSymbolNamespace();
  let disposeMethod: unknown;
  if (isAsync) {
    disposeMethod = Reflect.get(value, asyncDisposeSymbol);
    if (disposeMethod === undefined || disposeMethod === null) {
      const synchronousDisposeMethod: unknown = Reflect.get(value, disposeSymbol);
      if (typeof synchronousDisposeMethod !== "function") {
        throw new TypeError(
          "Resource does not implement [Symbol.asyncDispose] or [Symbol.dispose]",
        );
      }
      disposeMethod = function (): void {
        Reflect.apply(synchronousDisposeMethod, value, []);
      };
    } else if (typeof disposeMethod !== "function") {
      throw new TypeError("[Symbol.asyncDispose] must be a function");
    }
  } else {
    disposeMethod = Reflect.get(value, disposeSymbol);
    if (typeof disposeMethod !== "function") {
      throw new TypeError("Resource does not implement [Symbol.dispose]");
    }
  }
  state.entries.push({
    receiver: value,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- validated [Symbol.dispose]/[Symbol.asyncDispose] callback invoked with original receiver
    disposeMethod: disposeMethod as (this: unknown) => unknown,
  });
  return value;
}

function pushAdopted<T>(
  stack: unknown,
  kind: StackKind,
  value: T,
  onDispose: (value: T) => unknown,
): T {
  const state = requireOpenStackState(stack, kind);
  if (typeof onDispose !== "function") {
    throw new TypeError(kind + ".prototype.adopt requires a function callback");
  }
  state.entries.push({
    receiver: undefined,
    disposeMethod: function (): unknown {
      return onDispose(value);
    },
  });
  return value;
}

function pushDeferred(stack: unknown, kind: StackKind, onDispose: () => unknown): void {
  const state = requireOpenStackState(stack, kind);
  if (typeof onDispose !== "function") {
    throw new TypeError(kind + ".prototype.defer requires a function callback");
  }
  state.entries.push({ receiver: undefined, disposeMethod: onDispose });
}

function installStackClass(
  globalObject: object,
  constructorFunction: { readonly prototype: object },
  disposeSymbol: symbol,
  tag: StackKind,
): void {
  if (typeof Reflect.get(globalObject, tag) === "function") {
    return;
  }
  const disposeMethodName = tag === "AsyncDisposableStack" ? "disposeAsync" : "dispose";
  const disposeMethod: unknown = Reflect.get(constructorFunction.prototype, disposeMethodName);
  Reflect.set(constructorFunction.prototype, disposeSymbol, disposeMethod);
  Object.defineProperty(constructorFunction.prototype, Symbol.toStringTag, {
    value: tag,
    writable: false,
    enumerable: false,
    configurable: true,
  });
  Reflect.set(globalObject, tag, constructorFunction);
}

class DisposableStack {
  constructor() {
    initializeStackState(this, "DisposableStack");
  }

  adopt<T>(value: T, onDispose: (value: T) => void): T {
    return pushAdopted(this, "DisposableStack", value, onDispose);
  }

  defer(onDispose: () => void): void {
    pushDeferred(this, "DisposableStack", onDispose);
  }

  dispose(): void {
    const state = requireStackState(this, "DisposableStack");
    if (state.isDisposed) {
      return;
    }
    state.isDisposed = true;
    const pendingEntries = state.entries;
    state.entries = [];

    const globalObject = getGlobalNamespace();
    let hasError = false;
    let currentError: unknown;
    while (pendingEntries.length > 0) {
      const entry = pendingEntries.pop();
      if (entry === undefined) {
        continue;
      }
      try {
        entry.disposeMethod.call(entry.receiver);
      } catch (error) {
        currentError = combineDisposalError(globalObject, hasError, currentError, error);
        hasError = true;
      }
    }
    if (hasError) {
      throw currentError;
    }
  }

  get disposed(): boolean {
    return requireStackState(this, "DisposableStack").isDisposed;
  }

  move(): DisposableStack {
    return moveStackEntries(this, "DisposableStack", () => new DisposableStack());
  }

  use<T>(value: T): T {
    return pushUsed(this, "DisposableStack", value, false);
  }
}

class AsyncDisposableStack {
  constructor() {
    initializeStackState(this, "AsyncDisposableStack");
  }

  adopt<T>(value: T, onDisposeAsync: (value: T) => void | PromiseLike<void>): T {
    return pushAdopted(this, "AsyncDisposableStack", value, onDisposeAsync);
  }

  defer(onDisposeAsync: () => void | PromiseLike<void>): void {
    pushDeferred(this, "AsyncDisposableStack", onDisposeAsync);
  }

  async disposeAsync(): Promise<void> {
    const state = requireStackState(this, "AsyncDisposableStack");
    if (state.isDisposed) {
      return;
    }
    // Mark disposed synchronously upon initiation before awaiting any disposer.
    state.isDisposed = true;
    const pendingEntries = state.entries;
    state.entries = [];
    await disposeAsyncEntriesSequentially(pendingEntries, getGlobalNamespace());
  }

  get disposed(): boolean {
    return requireStackState(this, "AsyncDisposableStack").isDisposed;
  }

  move(): AsyncDisposableStack {
    return moveStackEntries(this, "AsyncDisposableStack", () => new AsyncDisposableStack());
  }

  use<T>(value: T): T {
    return pushUsed(this, "AsyncDisposableStack", value, true);
  }
}

/**
 * Installs Explicit Resource Management globals (`Symbol.dispose`, `Symbol.asyncDispose`,
 * `SuppressedError`, `DisposableStack`, and `AsyncDisposableStack`).
 */
export function installExplicitResourceManagement(): void {
  const globalObject = getGlobalNamespace();
  const { disposeSymbol, asyncDisposeSymbol } = installDisposeSymbols();
  installSuppressedError(globalObject);
  installStackClass(globalObject, DisposableStack, disposeSymbol, "DisposableStack");
  installStackClass(globalObject, AsyncDisposableStack, asyncDisposeSymbol, "AsyncDisposableStack");
}
