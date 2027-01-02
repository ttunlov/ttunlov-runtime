/**
 * Standard error classes, explicit resource management (`DisposableStack`, `AsyncDisposableStack`), promises, proxies (`Proxy`, `Reflect`), and weak references (`WeakRef`, `FinalizationRegistry`).
 *
 * @module globalThis/es-control
 * @category Globals
 */

// ---------------------------------------------------------------------------
// Error & Standard Error Subclasses
// ---------------------------------------------------------------------------

/**
 * Options dictionary accepted by `Error` and all standard error subclasses.
 */
interface ErrorOptions {
  /**
   * Arbitrary value attached as `error.cause` to preserve the original failure reason
   * across error boundaries.
   *
   * @example
   * ```ts
   * const opts: ErrorOptions = { cause: "timeout" };
   * const err = new Error("Operation aborted", opts);
   * console.log(err.cause); // "timeout"
   * ```
   */
  cause?: unknown;
}

/**
 * Base error class for runtime exceptions, supporting `cause` chaining, stack traces,
 * and cross-realm `Error.isError()` checks.
 */
interface Error {
  /**
   * Optional underlying value or error passed via `options.cause` when constructing the error.
   *
   * @example
   * ```ts
   * const err = new Error("Parse failed", { cause: new SyntaxError("Unexpected token") });
   * console.log(Error.isError(err.cause)); // true
   * ```
   */
  cause?: unknown;

  /**
   * Human-readable description of the error (`""` if omitted).
   *
   * @example
   * ```ts
   * const err = new Error("File not found");
   * console.log(err.message); // "File not found"
   * ```
   */
  message: string;

  /**
   * Error class name (defaults to `"Error"` on `Error.prototype` and the respective
   * subclass name on subclasses).
   *
   * @example
   * ```ts
   * const err = new RangeError("Index out of bounds");
   * console.log(err.name); // "RangeError"
   * ```
   */
  name: string;

  /**
   * Optional source-mapped stack trace string captured when the error was constructed.
   *
   * @example
   * ```ts
   * const err = new Error("Trace point");
   * console.log(typeof err.stack); // "string"
   * ```
   */
  stack?: string;
}

/**
 * Constructor for the global `Error` class, including `Error.isError()`.
 */
interface ErrorConstructor {
  /** Prototype object shared by all `Error` instances. */
  readonly prototype: Error;

  /**
   * Constructs a new `Error` instance.
   *
   * @param message Human-readable description of the error.
   * @param options `{ cause }` attaching the underlying cause.
   * @returns A new `Error` instance.
   * @example
   * ```ts
   * const root = new Error("Socket closed");
   * const wrapped = new Error("Request failed", { cause: root });
   * console.log(wrapped.message, Error.isError(wrapped.cause)); // "Request failed", true
   * ```
   */
  new (message?: string, options?: ErrorOptions): Error;

  /**
   * Creates a new `Error` instance when invoked without `new`.
   *
   * @param message Human-readable description of the error.
   * @param options `{ cause }` attaching the underlying cause.
   * @returns A new `Error` instance.
   */
  (message?: string, options?: ErrorOptions): Error;

  /**
   * Checks whether `arg` is a genuine `Error` instance (including built-in subclasses
   * and `DOMException`), ignoring plain objects with `name`/`message`.
   *
   * @param arg Unknown value to test.
   * @returns `true` if `arg` is an `Error`, or `false` otherwise.
   * @example
   * ```ts
   * function formatUnknownError(err: unknown): string {
   *   if (Error.isError(err)) {
   *     return `${err.name}: ${err.message}`;
   *   }
   *   return String(err);
   * }
   *
   * console.log(formatUnknownError(new TypeError("Bad input"))); // "TypeError: Bad input"
   * console.log(formatUnknownError({ name: "Error", message: "fake" })); // "[object Object]"
   * ```
   */
  isError(arg: unknown): arg is Error;
}

/**
 * Multiple errors grouped into a single `Error` instance, such as when
 * `Promise.any()` rejects.
 */
interface AggregateError extends Error {
  /**
   * Array containing the individual errors passed to the constructor.
   *
   * @example
   * ```ts
   * const agg = new AggregateError([new Error("First"), new Error("Second")], "Multiple failures");
   * for (const item of agg.errors) {
   *   if (Error.isError(item)) {
   *     console.log(item.message);
   *   }
   * }
   * ```
   */
  errors: any[];
}

/**
 * Constructor for the global `AggregateError` class.
 */
interface AggregateErrorConstructor {
  /** Prototype object shared by all `AggregateError` instances. */
  readonly prototype: AggregateError;

  /**
   * Constructs a new `AggregateError` instance wrapping an iterable of errors.
   *
   * @param errors Iterable of individual error values.
   * @param message Summary error message.
   * @param options `{ cause }` error chaining options.
   * @returns A new `AggregateError` instance.
   * @throws `TypeError` if `errors` is not iterable.
   * @example
   * ```ts
   * const agg = new AggregateError(
   *   [new TypeError("Invalid host"), new RangeError("Port out of range")],
   *   "Connection configuration failed",
   * );
   * console.log(agg.name, agg.errors.length); // "AggregateError", 2
   * ```
   */
  new (errors: Iterable<any>, message?: string, options?: ErrorOptions): AggregateError;

  /**
   * Creates a new `AggregateError` instance when invoked without `new`.
   *
   * @param errors Iterable of individual error values.
   * @param message Summary error message.
   * @param options `{ cause }` error chaining options.
   * @returns A new `AggregateError` instance.
   * @throws `TypeError` if `errors` is not iterable.
   */
  (errors: Iterable<any>, message?: string, options?: ErrorOptions): AggregateError;
}

/**
 * Standard `Error` subclass retained for ECMAScript evaluation-failure compatibility.
 */
interface EvalError extends Error {}

/**
 * Constructor for the global `EvalError` class.
 */
interface EvalErrorConstructor extends ErrorConstructor {
  /** Prototype object shared by all `EvalError` instances. */
  readonly prototype: EvalError;

  /**
   * Constructs a new `EvalError` instance.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `EvalError` instance.
   * @example
   * ```ts
   * const err = new EvalError("Evaluation not permitted");
   * console.log(err.name, err instanceof Error); // "EvalError", true
   * ```
   */
  new (message?: string, options?: ErrorOptions): EvalError;

  /**
   * Creates a new `EvalError` instance when invoked without `new`.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `EvalError` instance.
   */
  (message?: string, options?: ErrorOptions): EvalError;
}

/**
 * Error thrown when a numeric argument, array length, radix, or buffer offset is outside
 * its allowed range.
 */
interface RangeError extends Error {}

/**
 * Constructor for the global `RangeError` class.
 */
interface RangeErrorConstructor extends ErrorConstructor {
  /** Prototype object shared by all `RangeError` instances. */
  readonly prototype: RangeError;

  /**
   * Constructs a new `RangeError` instance.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `RangeError` instance.
   * @example
   * ```ts
   * function setPort(port: number): number {
   *   if (!Number.isInteger(port) || port < 1 || port > 65535) {
   *     throw new RangeError(`Port must be 1..65535, got ${port}`);
   *   }
   *   return port;
   * }
   *
   * console.log(setPort(8080)); // 8080
   * ```
   */
  new (message?: string, options?: ErrorOptions): RangeError;

  /**
   * Creates a new `RangeError` instance when invoked without `new`.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `RangeError` instance.
   */
  (message?: string, options?: ErrorOptions): RangeError;
}

/**
 * Error thrown when accessing an uninitialized binding (such as a temporal dead zone
 * variable) or a disposed `DisposableStack`.
 */
interface ReferenceError extends Error {}

/**
 * Constructor for the global `ReferenceError` class.
 */
interface ReferenceErrorConstructor extends ErrorConstructor {
  /** Prototype object shared by all `ReferenceError` instances. */
  readonly prototype: ReferenceError;

  /**
   * Constructs a new `ReferenceError` instance.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `ReferenceError` instance.
   * @example
   * ```ts
   * const err = new ReferenceError("Resource already disposed");
   * console.log(err.name, err.message); // "ReferenceError", "Resource already disposed"
   * ```
   */
  new (message?: string, options?: ErrorOptions): ReferenceError;

  /**
   * Creates a new `ReferenceError` instance when invoked without `new`.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `ReferenceError` instance.
   */
  (message?: string, options?: ErrorOptions): ReferenceError;
}

/**
 * Error thrown when parsing invalid syntax (for example in `JSON.parse()` or `new RegExp()`).
 */
interface SyntaxError extends Error {}

/**
 * Constructor for the global `SyntaxError` class.
 */
interface SyntaxErrorConstructor extends ErrorConstructor {
  /** Prototype object shared by all `SyntaxError` instances. */
  readonly prototype: SyntaxError;

  /**
   * Constructs a new `SyntaxError` instance.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `SyntaxError` instance.
   * @example
   * ```ts
   * try {
   *   JSON.parse("{invalid}");
   * } catch (error: unknown) {
   *   if (error instanceof SyntaxError) {
   *     console.log(`Caught SyntaxError: ${error.message}`);
   *   }
   * }
   * ```
   */
  new (message?: string, options?: ErrorOptions): SyntaxError;

  /**
   * Creates a new `SyntaxError` instance when invoked without `new`.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `SyntaxError` instance.
   */
  (message?: string, options?: ErrorOptions): SyntaxError;
}

/**
 * Error thrown when an operation receives a value of an unexpected or incompatible type.
 */
interface TypeError extends Error {}

/**
 * Constructor for the global `TypeError` class.
 */
interface TypeErrorConstructor extends ErrorConstructor {
  /** Prototype object shared by all `TypeError` instances. */
  readonly prototype: TypeError;

  /**
   * Constructs a new `TypeError` instance.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `TypeError` instance.
   * @example
   * ```ts
   * function requireString(value: unknown): string {
   *   if (typeof value !== "string") {
   *     throw new TypeError(`Expected string, got ${typeof value}`);
   *   }
   *   return value;
   * }
   *
   * console.log(requireString("ok")); // "ok"
   * ```
   */
  new (message?: string, options?: ErrorOptions): TypeError;

  /**
   * Creates a new `TypeError` instance when invoked without `new`.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `TypeError` instance.
   */
  (message?: string, options?: ErrorOptions): TypeError;
}

/**
 * Error thrown when global URI functions (`decodeURI`, `decodeURIComponent`, `encodeURI`,
 * `encodeURIComponent`) encounter malformed percent-encoding or lone UTF-16 surrogates.
 */
interface URIError extends Error {}

/**
 * Constructor for the global `URIError` class.
 */
interface URIErrorConstructor extends ErrorConstructor {
  /** Prototype object shared by all `URIError` instances. */
  readonly prototype: URIError;

  /**
   * Constructs a new `URIError` instance.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `URIError` instance.
   * @example
   * ```ts
   * try {
   *   decodeURIComponent("%E0%A4%A");
   * } catch (error: unknown) {
   *   if (error instanceof URIError) {
   *     console.log(`Malformed URI: ${error.message}`);
   *   }
   * }
   * ```
   */
  new (message?: string, options?: ErrorOptions): URIError;

  /**
   * Creates a new `URIError` instance when invoked without `new`.
   *
   * @param message Error message.
   * @param options `{ cause }` options.
   * @returns A new `URIError` instance.
   */
  (message?: string, options?: ErrorOptions): URIError;
}

/** Global `AggregateError` constructor for grouping multiple errors. */
declare var AggregateError: AggregateErrorConstructor;
/** Global base `Error` constructor with `cause` chaining and `Error.isError()`. */
declare var Error: ErrorConstructor;
/** Global `EvalError` constructor. */
declare var EvalError: EvalErrorConstructor;
/** Global `RangeError` constructor for out-of-range numeric or length arguments. */
declare var RangeError: RangeErrorConstructor;
/** Global `ReferenceError` constructor for invalid binding or disposed-resource access. */
declare var ReferenceError: ReferenceErrorConstructor;
/** Global `SyntaxError` constructor for parsing failures. */
declare var SyntaxError: SyntaxErrorConstructor;
/** Global `TypeError` constructor for incompatible operand or argument types. */
declare var TypeError: TypeErrorConstructor;
/** Global `URIError` constructor for malformed URI encoding or decoding inputs. */
declare var URIError: URIErrorConstructor;

// ---------------------------------------------------------------------------
// DisposableStack, AsyncDisposableStack & SuppressedError
// ---------------------------------------------------------------------------

/**
 * LIFO container that aggregates multiple synchronous or asynchronous disposables and
 * cleanup callbacks, executing them in reverse registration order when disposed via
 * `await using` or `disposeAsync()`.
 */
interface AsyncDisposableStack {
  /**
   * `true` once `disposeAsync()`, `[Symbol.asyncDispose]()`, or `move()` has been called,
   * or `false` otherwise.
   *
   * @example
   * ```ts
   * const stack = new AsyncDisposableStack();
   * console.log(stack.disposed); // false
   * await stack.disposeAsync();
   * console.log(stack.disposed); // true
   * ```
   */
  readonly disposed: boolean;

  /**
   * Well-known string tag `"AsyncDisposableStack"`.
   *
   * @example
   * ```ts
   * console.log(new AsyncDisposableStack()[Symbol.toStringTag]); // "AsyncDisposableStack"
   * ```
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Registers a non-disposable `value` along with an asynchronous cleanup callback
   * `onDisposeAsync(value)`.
   *
   * @param value Resource value to manage and return.
   * @param onDisposeAsync Cleanup callback receiving `value` upon stack disposal.
   * @returns The original `value`.
   * @throws `ReferenceError` if the stack is already disposed.
   * @throws `TypeError` if `onDisposeAsync` is not callable.
   * @example
   * ```ts
   * await using stack = new AsyncDisposableStack();
   * const buffer = stack.adopt({ closed: false }, async (handle) => {
   *   await Promise.resolve();
   *   handle.closed = true;
   * });
   * console.log(buffer.closed); // false
   * ```
   */
  adopt<T>(value: T, onDisposeAsync: (value: T) => PromiseLike<void> | void): T;

  /**
   * Registers a zero-argument asynchronous cleanup callback to run when the stack disposes.
   *
   * @param onDisposeAsync Cleanup callback.
   * @returns `void`.
   * @throws `ReferenceError` if the stack is already disposed.
   * @throws `TypeError` if `onDisposeAsync` is not callable.
   * @example
   * ```ts
   * await using stack = new AsyncDisposableStack();
   * stack.defer(async () => {
   *   await Promise.resolve();
   *   console.log("Deferred async cleanup ran");
   * });
   * ```
   */
  defer(onDisposeAsync: () => PromiseLike<void> | void): void;

  /**
   * Asynchronously disposes all registered resources in LIFO order. Idempotent on
   * subsequent calls. If multiple disposers throw or reject, chains them via `SuppressedError`.
   *
   * @returns `Promise<void>` resolving after all disposers finish.
   * @throws `SuppressedError` when multiple disposers fail. Otherwise rejects with the single thrown error.
   * @example
   * ```ts
   * const stack = new AsyncDisposableStack();
   * stack.defer(() => {
   *   console.log("Cleaned up");
   * });
   * await stack.disposeAsync();
   * await stack.disposeAsync(); // No-op
   * ```
   */
  disposeAsync(): Promise<void>;

  /**
   * Transfers ownership of all registered resources into a newly returned
   * `AsyncDisposableStack` and marks the original stack as `disposed = true` without
   * running its disposers.
   *
   * @returns A new `AsyncDisposableStack` owning the resources.
   * @throws `ReferenceError` if the stack is already disposed.
   * @example
   * ```ts
   * function createOwnedStack(): AsyncDisposableStack {
   *   using local = new DisposableStack();
   *   const asyncStack = new AsyncDisposableStack();
   *   asyncStack.defer(() => {
   *     console.log("Moved cleanup ran");
   *   });
   *   local.defer(() => {
   *     console.log("Local cleanup ran");
   *   });
   *   return asyncStack.move();
   * }
   *
   * await using owned = createOwnedStack();
   * console.log(owned.disposed); // false
   * ```
   */
  move(): AsyncDisposableStack;

  /**
   * Registers an object implementing `[Symbol.asyncDispose]()` or `[Symbol.dispose]()`
   * (or ignores `null`/`undefined`) and returns it.
   *
   * @param value Disposable resource, `null`, or `undefined`.
   * @returns The same `value`.
   * @throws `ReferenceError` if the stack is already disposed.
   * @throws `TypeError` if `value` is non-nullish and has neither `[Symbol.asyncDispose]` nor `[Symbol.dispose]`.
   * @example
   * ```ts
   * await using stack = new AsyncDisposableStack();
   * const resource = stack.use({
   *   async [Symbol.asyncDispose](): Promise<void> {
   *     await Promise.resolve();
   *   },
   * });
   * console.log(typeof resource[Symbol.asyncDispose]); // "function"
   * ```
   */
  use<T extends AsyncDisposable | Disposable | null | undefined>(value: T): T;

  /**
   * Alias of `disposeAsync()`, invoked automatically by `await using`.
   *
   * @returns `Promise<void>`.
   * @throws `SuppressedError` when multiple disposers fail. Otherwise rejects with the single thrown error.
   * @example
   * ```ts
   * const stack = new AsyncDisposableStack();
   * await stack[Symbol.asyncDispose]();
   * console.log(stack.disposed); // true
   * ```
   */
  [Symbol.asyncDispose](): Promise<void>;
}

/**
 * Constructor for the global `AsyncDisposableStack` class.
 */
interface AsyncDisposableStackConstructor {
  /** Prototype object shared by all `AsyncDisposableStack` instances. */
  readonly prototype: AsyncDisposableStack;

  /**
   * Creates an empty `AsyncDisposableStack` (`disposed === false`).
   *
   * @returns A new `AsyncDisposableStack`.
   * @example
   * ```ts
   * await using stack = new AsyncDisposableStack();
   * console.log(stack.disposed); // false
   * ```
   */
  new (): AsyncDisposableStack;
}

/**
 * LIFO container that aggregates multiple synchronous disposables and cleanup callbacks,
 * executing them in reverse registration order when disposed via `using` or `dispose()`.
 */
interface DisposableStack {
  /**
   * `true` once `dispose()`, `[Symbol.dispose]()`, or `move()` has been called, or `false` otherwise.
   *
   * @example
   * ```ts
   * const stack = new DisposableStack();
   * stack.dispose();
   * console.log(stack.disposed); // true
   * ```
   */
  readonly disposed: boolean;

  /**
   * Well-known string tag `"DisposableStack"`.
   *
   * @example
   * ```ts
   * console.log(new DisposableStack()[Symbol.toStringTag]); // "DisposableStack"
   * ```
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Registers a non-disposable `value` along with a synchronous cleanup callback `onDispose(value)`.
   *
   * @param value Resource value to manage and return.
   * @param onDispose Synchronous cleanup callback.
   * @returns The original `value`.
   * @throws `ReferenceError` if the stack is already disposed.
   * @throws `TypeError` if `onDispose` is not callable.
   * @example
   * ```ts
   * using stack = new DisposableStack();
   * const state = stack.adopt({ active: true }, (s) => {
   *   s.active = false;
   * });
   * console.log(state.active); // true
   * ```
   */
  adopt<T>(value: T, onDispose: (value: T) => void): T;

  /**
   * Registers a zero-argument synchronous cleanup callback to run when the stack disposes.
   *
   * @param onDispose Synchronous cleanup callback.
   * @returns `void`.
   * @throws `ReferenceError` if the stack is already disposed.
   * @throws `TypeError` if `onDispose` is not callable.
   * @example
   * ```ts
   * using stack = new DisposableStack();
   * stack.defer(() => {
   *   console.log("Deferred sync cleanup ran");
   * });
   * ```
   */
  defer(onDispose: () => void): void;

  /**
   * Synchronously disposes all registered resources in LIFO order. Idempotent on subsequent calls.
   *
   * @returns `void`.
   * @throws `SuppressedError` when multiple disposers fail. Otherwise throws the single error.
   * @example
   * ```ts
   * const stack = new DisposableStack();
   * stack.defer(() => {
   *   console.log("Released");
   * });
   * stack.dispose();
   * ```
   */
  dispose(): void;

  /**
   * Transfers ownership of all registered resources into a new `DisposableStack` and marks
   * the original stack as `disposed = true` without executing disposers.
   *
   * @returns A new `DisposableStack`.
   * @throws `ReferenceError` if the stack is already disposed.
   * @example
   * ```ts
   * function buildStack(): DisposableStack {
   *   using temp = new DisposableStack();
   *   temp.defer(() => {
   *     console.log("Transferred cleanup");
   *   });
   *   return temp.move();
   * }
   *
   * using finalStack = buildStack();
   * console.log(finalStack.disposed); // false
   * ```
   */
  move(): DisposableStack;

  /**
   * Registers an object implementing `[Symbol.dispose]()` (or ignores `null`/`undefined`)
   * and returns it.
   *
   * @param value Disposable resource, `null`, or `undefined`.
   * @returns The same `value`.
   * @throws `ReferenceError` if the stack is already disposed.
   * @throws `TypeError` if `value` is non-nullish and lacks `[Symbol.dispose]`.
   * @example
   * ```ts
   * using stack = new DisposableStack();
   * const handle = stack.use({
   *   [Symbol.dispose](): void {
   *     console.log("Handle disposed");
   *   },
   * });
   * console.log(typeof handle[Symbol.dispose]); // "function"
   * ```
   */
  use<T extends Disposable | null | undefined>(value: T): T;

  /**
   * Alias of `dispose()`, invoked automatically by `using`.
   *
   * @returns `void`.
   * @throws `SuppressedError` when multiple disposers fail. Otherwise throws the single error.
   * @example
   * ```ts
   * const stack = new DisposableStack();
   * stack[Symbol.dispose]();
   * console.log(stack.disposed); // true
   * ```
   */
  [Symbol.dispose](): void;
}

/**
 * Constructor for the global `DisposableStack` class.
 */
interface DisposableStackConstructor {
  /** Prototype object shared by all `DisposableStack` instances. */
  readonly prototype: DisposableStack;

  /**
   * Creates an empty `DisposableStack` (`disposed === false`).
   *
   * @returns A new `DisposableStack`.
   * @example
   * ```ts
   * using stack = new DisposableStack();
   * console.log(stack.disposed); // false
   * ```
   */
  new (): DisposableStack;
}

/**
 * Error subclass thrown when a `using` / `await using` block or `DisposableStack` /
 * `AsyncDisposableStack` encounters an error during disposal while another error is
 * already active (or when multiple disposers fail).
 */
interface SuppressedError extends Error {
  /**
   * The new error thrown during resource disposal.
   *
   * @example
   * ```ts
   * const err = new SuppressedError(new Error("Close failed"), new Error("Read failed"));
   * console.log((err.error as Error).message); // "Close failed"
   * ```
   */
  error: any;

  /**
   * The earlier error that was active before the disposal error occurred.
   *
   * @example
   * ```ts
   * const err = new SuppressedError(new Error("Close failed"), new Error("Read failed"));
   * console.log((err.suppressed as Error).message); // "Read failed"
   * ```
   */
  suppressed: any;
}

/**
 * Constructor for the global `SuppressedError` class.
 */
interface SuppressedErrorConstructor extends ErrorConstructor {
  /** Prototype object shared by all `SuppressedError` instances. */
  readonly prototype: SuppressedError;

  /**
   * Creates a `SuppressedError` wrapping the new `error` and the earlier `suppressed` error.
   *
   * @param error The most recent error (from disposal).
   * @param suppressed The original error that was suppressed.
   * @param message Descriptive error message.
   * @returns A new `SuppressedError`.
   * @example
   * ```ts
   * const err = new SuppressedError(
   *   new Error("Cleanup failed"),
   *   new Error("Body failed"),
   *   "An error was suppressed during disposal",
   * );
   * console.log(err.name, err instanceof Error); // "SuppressedError", true
   * ```
   */
  new (error: any, suppressed: any, message?: string): SuppressedError;

  /**
   * Creates a `SuppressedError` when invoked without `new`.
   *
   * @param error The most recent error (from disposal).
   * @param suppressed The original error that was suppressed.
   * @param message Descriptive error message.
   * @returns A new `SuppressedError`.
   */
  (error: any, suppressed: any, message?: string): SuppressedError;
}

/** Global `AsyncDisposableStack` constructor for LIFO asynchronous resource cleanup. */
declare var AsyncDisposableStack: AsyncDisposableStackConstructor;
/** Global `DisposableStack` constructor for LIFO synchronous resource cleanup. */
declare var DisposableStack: DisposableStackConstructor;
/** Global `SuppressedError` constructor for chained disposal errors. */
declare var SuppressedError: SuppressedErrorConstructor;

// ---------------------------------------------------------------------------
// Promise
// ---------------------------------------------------------------------------

/**
 * Fulfilled outcome returned inside a `PromiseSettledResult<T>` array from `Promise.allSettled()`.
 */
interface PromiseFulfilledResult<T> {
  /** Discriminant indicating the promise fulfilled. */
  status: "fulfilled";
  /** The fulfilled value of the promise. */
  value: T;
}

/**
 * Rejected outcome returned inside a `PromiseSettledResult<T>` array from `Promise.allSettled()`.
 */
interface PromiseRejectedResult {
  /** The rejection reason of the promise. */
  reason: any;
  /** Discriminant indicating the promise rejected. */
  status: "rejected";
}

/**
 * Object returned by `Promise.withResolvers<T>()` pairing a new `Promise<T>` with its
 * `resolve` and `reject` functions.
 */
interface PromiseWithResolvers<T> {
  /** The newly created `Promise<T>`. */
  promise: Promise<T>;
  /** Rejects `promise` with an optional reason. */
  reject: (reason?: any) => void;
  /** Resolves `promise` with a value or thenable. */
  resolve: (value: T | PromiseLike<T>) => void;
}

/**
 * Represents an asynchronous operation whose eventual result is delivered via microtasks
 * (`then`, `catch`, `finally`, or `await`). Unhandled rejections trigger the
 * `"unhandledrejection"` `PromiseRejectionEvent` on `globalThis`, and attaching a rejection
 * handler later triggers `"rejectionhandled"`.
 */
interface Promise<T> {
  /**
   * Well-known string tag evaluating to `"Promise"`.
   */
  readonly [Symbol.toStringTag]: string;

  /**
   * Attaches a rejection callback, equivalent to `then(undefined, onrejected)`.
   *
   * @param onrejected Callback invoked when the promise is rejected.
   * @returns A `Promise` resolving to the original value or the rejection handler's return value.
   */
  catch<TResult = never>(
    onrejected?: ((reason: any) => TResult | PromiseLike<TResult>) | undefined | null,
  ): Promise<T | TResult>;

  /**
   * Attaches a callback executed when the promise settles regardless of fulfillment or
   * rejection, preserving the original settlement value or reason unless `onfinally` throws
   * or returns a rejected promise.
   *
   * @param onfinally Callback executed once the promise settles.
   * @returns A `Promise` that settles with the original value or reason after `onfinally` completes.
   */
  finally(onfinally?: (() => void) | undefined | null): Promise<T>;

  /**
   * Attaches fulfillment and optional rejection callbacks and returns a new `Promise`
   * resolving to the callback's return value.
   *
   * @param onfulfilled Callback invoked when the promise is fulfilled.
   * @param onrejected Callback invoked when the promise is rejected.
   * @returns A new `Promise` resolving to the return value of the invoked callback.
   * @example
   * ```ts
   * const results = await Promise.allSettled([
   *   Promise.resolve("ok"),
   *   Promise.reject(new Error("Timeout")),
   * ]);
   *
   * for (const result of results) {
   *   if (result.status === "fulfilled") {
   *     console.log(`Fulfilled: ${result.value}`);
   *   } else {
   *     console.log(`Rejected: ${String(result.reason)}`);
   *   }
   * }
   * ```
   */
  then<TResult1 = T, TResult2 = never>(
    onfulfilled?: ((value: T) => TResult1 | PromiseLike<TResult1>) | undefined | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | undefined | null,
  ): Promise<TResult1 | TResult2>;
}

/**
 * Constructor and static combinators for the global `Promise` class, including
 * `Promise.try()` and `Promise.withResolvers()`.
 */
interface PromiseConstructor {
  /** Prototype object shared by all `Promise` instances. */
  readonly prototype: Promise<any>;

  /**
   * Creates a new `Promise` from a synchronous `executor(resolve, reject)` function.
   * Any synchronous throw inside `executor` rejects the constructed `Promise`.
   *
   * @param executor Synchronous callback receiving `resolve` and `reject`.
   * @returns A new `Promise<T>`.
   * @throws `TypeError` if `executor` is not callable or if called without `new`.
   */
  new <T>(
    executor: (
      resolve: (value: T | PromiseLike<T>) => void,
      reject: (reason?: any) => void,
    ) => void,
  ): Promise<T>;

  /**
   * Resolves with a tuple of fulfilled values in input order once all promises fulfill,
   * or rejects immediately with the reason of the first promise that rejects.
   *
   * @param values Tuple or array of promises or values.
   * @returns A `Promise` resolving to a tuple of awaited values.
   */
  all<T extends readonly unknown[] | []>(
    values: T,
  ): Promise<{ -readonly [P in keyof T]: Awaited<T[P]> }>;

  /**
   * Resolves with an array of fulfilled values in input order once all promises fulfill,
   * or rejects immediately with the reason of the first promise that rejects.
   *
   * @param values Iterable of promises or values.
   * @returns A `Promise` resolving to an array of awaited values.
   */
  all<T>(values: Iterable<T | PromiseLike<T>>): Promise<Awaited<T>[]>;

  /**
   * Resolves once all input promises have settled, returning a tuple of
   * `PromiseSettledResult` objects (`PromiseFulfilledResult<T> | PromiseRejectedResult`)
   * describing each outcome.
   *
   * @param values Tuple or array of promises or values.
   * @returns A `Promise` resolving to a tuple of `PromiseSettledResult` outcomes.
   */
  allSettled<T extends readonly unknown[] | []>(
    values: T,
  ): Promise<{ -readonly [P in keyof T]: PromiseSettledResult<Awaited<T[P]>> }>;

  /**
   * Resolves once all input promises have settled, returning an array of
   * `PromiseSettledResult` objects describing each outcome.
   *
   * @param values Iterable of promises or values.
   * @returns A `Promise` resolving to an array of `PromiseSettledResult` outcomes.
   */
  allSettled<T>(values: Iterable<T | PromiseLike<T>>): Promise<PromiseSettledResult<Awaited<T>>[]>;

  /**
   * Resolves with the value of the first input promise that fulfills, or rejects with an
   * `AggregateError` containing all rejection reasons if every input promise rejects
   * (or if the iterable is empty).
   *
   * @param values Tuple or array of promises or values.
   * @returns A `Promise` resolving to the first fulfilled value.
   */
  any<T extends readonly unknown[] | []>(values: T): Promise<Awaited<T[number]>>;

  /**
   * Resolves with the value of the first input promise that fulfills, or rejects with an
   * `AggregateError` containing all rejection reasons if every input promise rejects
   * (or if the iterable is empty).
   *
   * @param values Iterable of promises or values.
   * @returns A `Promise` resolving to the first fulfilled value.
   */
  any<T>(values: Iterable<T | PromiseLike<T>>): Promise<Awaited<T>>;

  /**
   * Returns a `Promise` that fulfills or rejects as soon as the first input promise settles.
   *
   * @param values Tuple or array of promises or values.
   * @returns A `Promise` settling with the first settled input.
   */
  race<T extends readonly unknown[] | []>(values: T): Promise<Awaited<T[number]>>;

  /**
   * Returns a `Promise` that fulfills or rejects as soon as the first input promise settles.
   *
   * @param values Iterable of promises or values.
   * @returns A `Promise` settling with the first settled input.
   */
  race<T>(values: Iterable<T | PromiseLike<T>>): Promise<Awaited<T>>;

  /**
   * Returns a `Promise` that is immediately rejected with `reason`.
   *
   * @param reason Rejection reason.
   * @returns A rejected `Promise<T>`.
   */
  reject<T = never>(reason?: any): Promise<T>;

  /**
   * Returns a `Promise` resolved with `undefined`.
   *
   * @returns A resolved `Promise<void>`.
   */
  resolve(): Promise<void>;

  /**
   * Returns a `Promise` resolved with `value` (or returns `value` directly if it is
   * already a `Promise` of the same constructor).
   *
   * @param value Value to resolve.
   * @returns A resolved `Promise<Awaited<T>>`.
   */
  resolve<T>(value: T): Promise<Awaited<T>>;

  /**
   * Returns a `Promise` resolved with `value` or unwrapping a `PromiseLike<T>`.
   *
   * @param value Value or thenable to resolve.
   * @returns A resolved `Promise<Awaited<T>>`.
   */
  resolve<T>(value: T | PromiseLike<T>): Promise<Awaited<T>>;

  /**
   * Invokes `callbackFn(...args)` synchronously and returns a `Promise` that resolves with
   * its return value (unwrapping returned promises/thenables) or rejects if `callbackFn`
   * throws synchronously.
   *
   * @param callbackFn Synchronous or asynchronous function to invoke immediately.
   * @param args Arguments forwarded to `callbackFn`.
   * @returns `Promise<Awaited<T>>`.
   * @example
   * ```ts
   * function parseJSONAsync(raw: string): Promise<unknown> {
   *   return Promise.try(() => JSON.parse(raw));
   * }
   *
   * try {
   *   await parseJSONAsync("{invalid");
   * } catch (error: unknown) {
   *   if (error instanceof SyntaxError) {
   *     console.log(`Caught JSON syntax error via Promise.try: ${error.message}`);
   *   }
   * }
   * ```
   */
  try<T, U extends readonly unknown[]>(
    callbackFn: (...args: U) => T | PromiseLike<T>,
    ...args: U
  ): Promise<Awaited<T>>;

  /**
   * Creates a `Promise` and returns `{ promise, resolve, reject }` directly.
   *
   * @returns `PromiseWithResolvers<T>`.
   * @example
   * ```ts
   * const { promise, resolve } = Promise.withResolvers<string>();
   *
   * setTimeout(() => {
   *   resolve("completed");
   * }, 10);
   *
   * console.log(await promise); // "completed"
   * ```
   */
  withResolvers<T>(): PromiseWithResolvers<T>;
}

/** Global `Promise` constructor for asynchronous computations. */
declare var Promise: PromiseConstructor;

// ---------------------------------------------------------------------------
// Proxy
// ---------------------------------------------------------------------------

/**
 * Defines trap methods invoked when operations are performed on a `Proxy`. Each trap
 * must preserve ECMAScript object invariants (for example, non-configurable or
 * non-writable target properties cannot be reported differently).
 *
 * @example
 * ```ts
 * const scores: Record<string, number> = { alice: 10 };
 *
 * const validatedScores = new Proxy(scores, {
 *   set(target, prop, value, receiver): boolean {
 *     if (typeof value !== "number" || value < 0) {
 *       throw new RangeError(`Score for ${String(prop)} must be a non-negative number`);
 *     }
 *     return Reflect.set(target, prop, value, receiver);
 *   },
 * });
 *
 * validatedScores["bob"] = 25;
 * console.log(validatedScores["bob"]); // 25
 * ```
 */
interface ProxyHandler<T extends object> {
  /**
   * Intercepts function calls (`proxy(...args)`, `Function.prototype.apply`,
   * `Function.prototype.call`, `Reflect.apply`).
   *
   * @param target The target callable object.
   * @param thisArg The `this` value provided for the call.
   * @param argArray Array of call arguments.
   * @returns The return value of the intercepted call.
   */
  apply?(target: T, thisArg: any, argArray: any[]): any;

  /**
   * Intercepts the `new` operator (`new proxy(...args)`, `Reflect.construct`).
   *
   * @param target The target constructor function.
   * @param argArray Array of constructor arguments.
   * @param newTarget The constructor originally invoked.
   * @returns The constructed object.
   * @throws `TypeError` if the trap returns a non-object value.
   */
  construct?(target: T, argArray: any[], newTarget: Function): object;

  /**
   * Intercepts `Object.defineProperty()` and `Reflect.defineProperty()`.
   *
   * @param target The target object.
   * @param property Property key being defined.
   * @param attributes Property descriptor.
   * @returns `true` if the property was successfully defined.
   */
  defineProperty?(target: T, property: string | symbol, attributes: PropertyDescriptor): boolean;

  /**
   * Intercepts `delete proxy[prop]` and `Reflect.deleteProperty()`.
   *
   * @param target The target object.
   * @param p Property key being deleted.
   * @returns `true` if the property was deleted.
   */
  deleteProperty?(target: T, p: string | symbol): boolean;

  /**
   * Intercepts property reads (`proxy[prop]`, `Reflect.get()`).
   *
   * @param target The target object.
   * @param p Property key being read.
   * @param receiver The proxy or an object that inherits from the proxy.
   * @returns The property value.
   */
  get?(target: T, p: string | symbol, receiver: any): any;

  /**
   * Intercepts `Object.getOwnPropertyDescriptor()` and `Reflect.getOwnPropertyDescriptor()`.
   *
   * @param target The target object.
   * @param p Property key being inspected.
   * @returns `PropertyDescriptor | undefined`.
   */
  getOwnPropertyDescriptor?(target: T, p: string | symbol): PropertyDescriptor | undefined;

  /**
   * Intercepts `Object.getPrototypeOf()` and `Reflect.getPrototypeOf()`.
   *
   * @param target The target object.
   * @returns `object | null`.
   */
  getPrototypeOf?(target: T): object | null;

  /**
   * Intercepts the `in` operator (`prop in proxy`) and `Reflect.has()`.
   *
   * @param target The target object.
   * @param p Property key being tested.
   * @returns `boolean`.
   */
  has?(target: T, p: string | symbol): boolean;

  /**
   * Intercepts `Object.isExtensible()` and `Reflect.isExtensible()`.
   *
   * @param target The target object.
   * @returns Must match `Object.isExtensible(target)`.
   */
  isExtensible?(target: T): boolean;

  /**
   * Intercepts `Object.keys()`, `Object.getOwnPropertyNames()`,
   * `Object.getOwnPropertySymbols()`, and `Reflect.ownKeys()`.
   *
   * @param target The target object.
   * @returns Array-like list of string and symbol keys.
   */
  ownKeys?(target: T): ArrayLike<string | symbol>;

  /**
   * Intercepts `Object.preventExtensions()` and `Reflect.preventExtensions()`.
   *
   * @param target The target object.
   * @returns `boolean`.
   */
  preventExtensions?(target: T): boolean;

  /**
   * Intercepts property writes (`proxy[prop] = value`, `Reflect.set()`).
   *
   * @param target The target object.
   * @param p Property key being written.
   * @param newValue New value being assigned.
   * @param receiver The object to which assignment was originally directed.
   * @returns `true` if assignment succeeded (in strict mode, returning `false` throws `TypeError`).
   */
  set?(target: T, p: string | symbol, newValue: any, receiver: any): boolean;

  /**
   * Intercepts `Object.setPrototypeOf()` and `Reflect.setPrototypeOf()`.
   *
   * @param target The target object.
   * @param v New prototype object or `null`.
   * @returns `boolean`.
   */
  setPrototypeOf?(target: T, v: object | null): boolean;
}

/**
 * Object returned by `Proxy.revocable()` pairing a `proxy` instance with its `revoke()` function.
 */
interface RevocableProxy<T extends object> {
  /** The revocable proxy instance. */
  readonly proxy: T;

  /**
   * Revokes `proxy`, causing all subsequent trapped operations on it to throw `TypeError`.
   * Calling `revoke()` multiple times is a safe no-op.
   */
  revoke(): void;
}

/**
 * Constructor for `Proxy` objects that wrap a target object or function to intercept
 * operations via `ProxyHandler` traps. Any operation without a corresponding trap on
 * `handler` forwards directly to `target`.
 */
interface ProxyConstructor {
  /**
   * Wraps `target` with `handler` traps.
   *
   * @param target Object or function to wrap.
   * @param handler Object implementing any subset of `ProxyHandler<T>` traps.
   * @returns The proxied object `T`.
   * @throws `TypeError` if `target` or `handler` is not an object, or if called without `new`.
   */
  new <T extends object>(target: T, handler: ProxyHandler<T>): T;

  /**
   * Creates a proxy that can be permanently disabled by calling `revoke()`. After
   * `revoke()` is invoked, any trapped operation on `proxy` throws a `TypeError`.
   * Calling `revoke()` multiple times is a safe no-op.
   *
   * @param target Object or function to wrap.
   * @param handler Object implementing `ProxyHandler<T>` traps.
   * @returns `{ proxy, revoke }` matching `RevocableProxy<T>`.
   * @throws `TypeError` if `target` or `handler` is not an object.
   * @example
   * ```ts
   * interface Config {
   *   host: string;
   *   port: number;
   * }
   *
   * const { proxy, revoke } = Proxy.revocable<Config>(
   *   { host: "127.0.0.1", port: 8080 },
   *   {
   *     get(target, prop, receiver): unknown {
   *       console.log(`Reading ${String(prop)}`);
   *       return Reflect.get(target, prop, receiver);
   *     },
   *   },
   * );
   *
   * console.log(`${proxy.host}:${proxy.port}`);
   * revoke();
   *
   * try {
   *   console.log(proxy.host);
   * } catch (error: unknown) {
   *   if (error instanceof TypeError) {
   *     console.log("Proxy was revoked");
   *   }
   * }
   * ```
   */
  revocable<T extends object>(
    target: T,
    handler: ProxyHandler<T>,
  ): { proxy: T; revoke: () => void };
}

/** Global `Proxy` constructor for intercepting object operations via custom traps. */
declare var Proxy: ProxyConstructor;

// ---------------------------------------------------------------------------
// Reflect
// ---------------------------------------------------------------------------

/**
 * Ambient global `Reflect` namespace on `globalThis` with 13 metaprogramming functions
 * providing functional equivalents for interceptable object operations (lookup, assignment,
 * definition, deletion, prototypes, calls, and construction).
 */
declare namespace Reflect {
  /**
   * Invokes `target` with `this` bound to `thisArgument` and arguments unpacked from
   * `argumentsList`.
   *
   * @param target Callable function to invoke.
   * @param thisArgument Value bound to `this` during the call.
   * @param argumentsList Array-like list of arguments.
   * @returns Return value of `target`.
   * @throws `TypeError` if `target` is not callable or `argumentsList` is not an object.
   * @example
   * ```ts
   * const sum = Reflect.apply(Math.max, undefined, [4, 19, 7]);
   * console.log(sum);
   * ```
   */
  function apply<T, A extends readonly any[], R>(
    target: (this: T, ...args: A) => R,
    thisArgument: T,
    argumentsList: Readonly<A>,
  ): R;

  /**
   * Invokes `target` with `this` bound to `thisArgument` and arguments unpacked from
   * `argumentsList`.
   *
   * @param target Callable function to invoke.
   * @param thisArgument Value bound to `this` during the call.
   * @param argumentsList Array-like list of arguments.
   * @returns Return value of `target`.
   * @throws `TypeError` if `target` is not callable or `argumentsList` is not an object.
   */
  function apply(target: Function, thisArgument: any, argumentsList: ArrayLike<any>): any;

  /**
   * Acts like `new target(...argumentsList)`, optionally overriding `new.target` with `newTarget`.
   *
   * @param target Constructor function to invoke.
   * @param argumentsList Arguments passed to the constructor.
   * @param newTarget Optional constructor whose `.prototype` is used for the created instance.
   * @returns Newly constructed instance.
   * @throws `TypeError` if `target` or `newTarget` is not a constructor.
   * @example
   * ```ts
   * const created = Reflect.construct(Date, [2026, 5, 10]);
   * console.log(created.toISOString());
   * ```
   */
  function construct<A extends readonly any[], R>(
    target: new (...args: A) => R,
    argumentsList: Readonly<A>,
    newTarget?: new (...args: any) => any,
  ): R;

  /**
   * Acts like `new target(...argumentsList)`, optionally overriding `new.target` with `newTarget`.
   *
   * @param target Constructor function to invoke.
   * @param argumentsList Arguments passed to the constructor.
   * @param newTarget Optional constructor whose `.prototype` is used for the created instance.
   * @returns Newly constructed instance.
   * @throws `TypeError` if `target` or `newTarget` is not a constructor.
   */
  function construct(target: Function, argumentsList: ArrayLike<any>, newTarget?: Function): any;

  /**
   * Defines or updates an own property on `target`, returning `true` if successful or
   * `false` if the property could not be defined.
   *
   * @param target Target object.
   * @param propertyKey Property name or `symbol`.
   * @param attributes Property descriptor (`value`, `writable`, `enumerable`, `configurable`, `get`, `set`).
   * @returns `boolean` indicating whether the definition succeeded.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const record: { id?: number } = {};
   * const ok = Reflect.defineProperty(record, "id", {
   *   value: 101,
   *   writable: false,
   *   enumerable: true,
   * });
   * console.log(ok, record.id);
   * ```
   */
  function defineProperty(
    target: object,
    propertyKey: PropertyKey,
    attributes: PropertyDescriptor & ThisType<any>,
  ): boolean;

  /**
   * Deletes `propertyKey` from `target` (equivalent to the `delete` operator as a function).
   *
   * @param target Target object.
   * @param propertyKey Property name or `symbol` to delete.
   * @returns `true` if deleted or absent, or `false` if non-configurable.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const bag: { temp?: string } = { temp: "ephemeral" };
   * const deleted = Reflect.deleteProperty(bag, "temp");
   * console.log(deleted, Reflect.has(bag, "temp"));
   * ```
   */
  function deleteProperty(target: object, propertyKey: PropertyKey): boolean;

  /**
   * Retrieves the value of `propertyKey` from `target`, binding `this` to `receiver`
   * if the property is a getter.
   *
   * @param target Object to read from.
   * @param propertyKey Property name or `symbol`.
   * @param receiver Optional `this` value when invoking an accessor getter.
   * @returns The property value.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const box = {
   *   value: 21,
   *   get doubled(): number {
   *     return this.value * 2;
   *   },
   * };
   *
   * console.log(Reflect.get(box, "doubled", { value: 50 }));
   * ```
   */
  function get<T extends object, P extends PropertyKey>(
    target: T,
    propertyKey: P,
    receiver?: unknown,
  ): P extends keyof T ? T[P] : any;

  /**
   * Returns the property descriptor for an own property of `target`, or `undefined` if
   * it does not exist.
   *
   * @param target Target object.
   * @param propertyKey Property name or `symbol`.
   * @returns `TypedPropertyDescriptor` or `undefined`.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const obj = { name: "ttunlov" };
   * const desc = Reflect.getOwnPropertyDescriptor(obj, "name");
   * console.log(desc?.writable, desc?.enumerable);
   * ```
   */
  function getOwnPropertyDescriptor<T extends object, P extends PropertyKey>(
    target: T,
    propertyKey: P,
  ): TypedPropertyDescriptor<P extends keyof T ? T[P] : any> | undefined;

  /**
   * Returns the prototype (`[[Prototype]]`) of `target`, or `null` if it has no prototype.
   *
   * @param target Target object.
   * @returns `object | null`.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const map = new Map<string, number>();
   * console.log(Reflect.getPrototypeOf(map) === Map.prototype);
   * ```
   */
  function getPrototypeOf(target: object): object | null;

  /**
   * Checks whether `propertyKey` exists on `target` or its prototype chain (equivalent to
   * the `in` operator).
   *
   * @param target Target object.
   * @param propertyKey Property name or `symbol`.
   * @returns `boolean`.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const item = { id: 1 };
   * console.log(Reflect.has(item, "id"), Reflect.has(item, "toString"));
   * ```
   */
  function has(target: object, propertyKey: PropertyKey): boolean;

  /**
   * Determines whether new properties can be added to `target`.
   *
   * @param target Target object.
   * @returns `boolean`.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const sealed = Object.seal({ version: 1 });
   * console.log(Reflect.isExtensible(sealed));
   * ```
   */
  function isExtensible(target: object): boolean;

  /**
   * Returns an array of `target`'s own property keys (both enumerable and non-enumerable
   * string keys and symbol keys).
   *
   * @param target Target object.
   * @returns `(string | symbol)[]`.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const tag = Symbol("tag");
   * const entry = { id: 7, [tag]: "internal" };
   * console.log(Reflect.ownKeys(entry).length);
   * ```
   */
  function ownKeys(target: object): (string | symbol)[];

  /**
   * Prevents new properties from ever being added to `target`.
   *
   * @param target Target object.
   * @returns `true` if `target` is now non-extensible.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const config = { port: 3000 };
   * Reflect.preventExtensions(config);
   * console.log(Reflect.isExtensible(config));
   * ```
   */
  function preventExtensions(target: object): boolean;

  /**
   * Assigns `value` to `propertyKey` on `target`, binding `this` to `receiver` when
   * invoking a setter, and returns whether the assignment succeeded.
   *
   * @param target Target object.
   * @param propertyKey Property name or `symbol`.
   * @param value Value to assign.
   * @param receiver Optional `this` value for accessor setters.
   * @returns `boolean`.
   * @throws `TypeError` if `target` is not an object.
   * @example
   * ```ts
   * const state = { count: 0 };
   * const updated = Reflect.set(state, "count", 5);
   * console.log(updated, state.count);
   * ```
   */
  function set<T extends object, P extends PropertyKey>(
    target: T,
    propertyKey: P,
    value: P extends keyof T ? T[P] : any,
    receiver?: any,
  ): boolean;

  /**
   * Assigns `value` to `propertyKey` on `target`, binding `this` to `receiver` when
   * invoking a setter, and returns whether the assignment succeeded.
   *
   * @param target Target object.
   * @param propertyKey Property name or `symbol`.
   * @param value Value to assign.
   * @param receiver Optional `this` value for accessor setters.
   * @returns `boolean`.
   * @throws `TypeError` if `target` is not an object.
   */
  function set(target: object, propertyKey: PropertyKey, value: any, receiver?: any): boolean;

  /**
   * Changes the prototype of `target` to `proto` (or `null`), returning `true` if the
   * update succeeded.
   *
   * @param target Target object.
   * @param proto New prototype object or `null`.
   * @returns `boolean`.
   * @throws `TypeError` if `target` is not an object or `proto` is neither an object nor `null`.
   * @example
   * ```ts
   * const proto = {
   *   greet(): string {
   *     return "hello";
   *   },
   * };
   * const instance = {};
   * Reflect.setPrototypeOf(instance, proto);
   * console.log((instance as typeof proto).greet());
   * ```
   */
  function setPrototypeOf(target: object, proto: object | null): boolean;
}

// ---------------------------------------------------------------------------
// FinalizationRegistry & WeakRef
// ---------------------------------------------------------------------------

/**
 * Registers objects or unregistered symbols (`WeakKey`) so that a user-supplied cleanup
 * callback runs after a registered target is garbage-collected. Cleanup callbacks are
 * scheduled asynchronously and are not guaranteed to run at a deterministic time or before
 * process exit. For deterministic resource cleanup, use `using` / `await using` with
 * `[Symbol.dispose]()` or `[Symbol.asyncDispose]()`.
 */
interface FinalizationRegistry<T> {
  /**
   * Well-known string tag evaluating to `"FinalizationRegistry"`.
   */
  readonly [Symbol.toStringTag]: "FinalizationRegistry";

  /**
   * Registers `target` with `heldValue` for cleanup notification.
   *
   * @param target Object or unregistered symbol (`WeakKey`) to observe for garbage collection.
   * @param heldValue Value passed to `cleanupCallback` when `target` is reclaimed. Must not be strictly equal to `target` (otherwise `target` would be kept alive).
   * @param unregisterToken Optional token that can later be passed to `unregister()` to cancel cleanup.
   * @returns `void`.
   * @throws `TypeError` if `target` is not a valid weak key, if `heldValue === target`, or if `unregisterToken` is provided and not a valid weak key.
   */
  register(target: WeakKey, heldValue: T, unregisterToken?: WeakKey): void;

  /**
   * Cancels all pending cleanup registrations associated with `unregisterToken`.
   *
   * @param unregisterToken The token originally passed to `register()`.
   * @returns `true` if at least one registration was removed, or `false` otherwise.
   * @throws `TypeError` if `unregisterToken` is not a valid weak key.
   * @example
   * ```ts
   * const registry = new FinalizationRegistry<string>((resourceId: string) => {
   *   console.log(`Reclaimed cache entry: ${resourceId}`);
   * });
   *
   * const token = {};
   * let payload: { data: string } | null = { data: "cached-value" };
   * registry.register(payload, "entry-1", token);
   *
   * // Cancel if explicitly evicted before GC
   * const removed = registry.unregister(token);
   * console.log(`Unregistered: ${removed}`);
   * payload = null;
   * ```
   */
  unregister(unregisterToken: WeakKey): boolean;
}

/**
 * Constructor for the global `FinalizationRegistry` class.
 */
interface FinalizationRegistryConstructor {
  /** Prototype object shared by all `FinalizationRegistry` instances. */
  readonly prototype: FinalizationRegistry<any>;

  /**
   * Creates a `FinalizationRegistry` with the given cleanup callback.
   *
   * @param cleanupCallback Function invoked with `heldValue` after a registered target is reclaimed.
   * @returns A new `FinalizationRegistry<T>`.
   * @throws `TypeError` if `cleanupCallback` is not callable or if called without `new`.
   */
  new <T>(cleanupCallback: (heldValue: T) => void): FinalizationRegistry<T>;
}

/**
 * Holds a weak reference to a target object or unregistered symbol (`WeakKey`) without
 * preventing the garbage collector from reclaiming it.
 */
interface WeakRef<T extends WeakKey> {
  /**
   * Well-known string tag evaluating to `"WeakRef"`.
   */
  readonly [Symbol.toStringTag]: "WeakRef";

  /**
   * Returns the referenced target object if it has not been garbage-collected, or
   * `undefined` if it has been reclaimed.
   *
   * @returns `T | undefined`.
   * @example
   * ```ts
   * interface CacheItem {
   *   readonly id: number;
   *   readonly label: string;
   * }
   *
   * const item: CacheItem = { id: 1, label: "ephemeral" };
   * const weakItem = new WeakRef(item);
   *
   * const current = weakItem.deref();
   * if (current !== undefined) {
   *   console.log(`Still alive: ${current.label}`);
   * }
   * ```
   */
  deref(): T | undefined;
}

/**
 * Constructor for the global `WeakRef` class.
 */
interface WeakRefConstructor {
  /** Prototype object shared by all `WeakRef` instances. */
  readonly prototype: WeakRef<any>;

  /**
   * Creates a `WeakRef` for a target object or unregistered symbol (`WeakKey`).
   *
   * @param target Object or unregistered symbol to reference weakly.
   * @returns A new `WeakRef<T>`.
   * @throws `TypeError` if `target` is not a valid weak key or if called without `new`.
   */
  new <T extends WeakKey>(target: T): WeakRef<T>;
}

/** Global `FinalizationRegistry` constructor for garbage-collection cleanup callbacks. */
declare var FinalizationRegistry: FinalizationRegistryConstructor;
/** Global `WeakRef` constructor for non-retaining object references. */
declare var WeakRef: WeakRefConstructor;
