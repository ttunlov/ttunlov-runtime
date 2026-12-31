/**
 * `ttunlov:rpc/_session/target`: Target registration (`byReference`,
 * `isRPCTarget`), `AsyncContext`-backed `getRPCCallContext()`, and internal
 * stub/promise hook registry.
 *
 * @module
 * @internal
 */
import type { RPCCallContext, RPCPropertyPath, RPCTarget } from "ttunlov:rpc/types";
import { RPCError, RPCMethodNotFoundError, RPCTransportError } from "ttunlov:rpc/errors";

const RPC_TARGETS = new WeakSet<object>();

const UNBOUND_CALL_CONTEXT = Symbol("ttunlov.rpc.unboundCallContext");
const CALL_CONTEXT_VARIABLE = new AsyncContext.Variable<
  RPCCallContext | typeof UNBOUND_CALL_CONTEXT
>({
  defaultValue: UNBOUND_CALL_CONTEXT,
  name: "ttunlov.rpc.callContext",
});

/**
 * Internal hook backing every live `RPCStub` and `RPCPromise` proxy.
 */
export interface RPCHook {
  readonly disposed: boolean;
  readonly importID: number;
  readonly isPromise: boolean;
  readonly path: RPCPropertyPath;
  readonly sessionID: number;
  call(argumentsList: readonly unknown[]): RPCHook;
  dispose(): void;
  getProperty(property: string | number): RPCHook;
  map(callback: (item: unknown) => unknown): RPCHook;
  pull(): Promise<unknown>;
}

const PROXY_HOOKS = new WeakMap<object, RPCHook>();

/**
 * Associates a proxy object with its backing `RPCHook`.
 */
export function registerProxyHook(proxy: object, hook: RPCHook): void {
  PROXY_HOOKS.set(proxy, hook);
}

/**
 * Looks up the backing `RPCHook` for a live `RPCStub` or `RPCPromise` proxy.
 */
export function getProxyHook(value: unknown): RPCHook | undefined {
  if ((typeof value === "object" && value !== null) || typeof value === "function") {
    return PROXY_HOOKS.get(value);
  }
  return undefined;
}

/**
 * Marks a plain object to be exported by reference as a server-pinned,
 * `Disposable` capability target rather than serialized by value.
 *
 * @param target Plain object whose methods and lifecycle remain on the exporting peer.
 * @returns The same object branded as `RPCTarget<Target>`.
 * @throws `TypeError` When `target` is not a non-null object.
 *
 * @example
 * ```ts
 * import { byReference } from "ttunlov:rpc/session";
 *
 * const counter = byReference({
 *   value: 0,
 *   increment() {
 *     this.value += 1;
 *     return this.value;
 *   },
 * });
 * console.log(counter.increment());
 * ```
 */
export function byReference<Target extends object>(target: Target): RPCTarget<Target> {
  if (typeof target !== "object" || target === null) {
    throw new TypeError("byReference() requires a non-null object");
  }
  RPC_TARGETS.add(target);
  return target as RPCTarget<Target>;
}

/**
 * Returns `true` when `value` was marked with `byReference()`.
 *
 * @param value Value to inspect.
 * @returns `true` if `value` is a registered `RPCTarget`.
 *
 * @example
 * ```ts
 * import { byReference, isRPCTarget } from "ttunlov:rpc/session";
 *
 * const target = byReference({ ping: () => "pong" });
 * console.log(isRPCTarget(target), isRPCTarget({ plain: true }));
 * ```
 */
export function isRPCTarget(value: unknown): value is RPCTarget<object> {
  return typeof value === "object" && value !== null && RPC_TARGETS.has(value);
}

/**
 * Reads the active `RPCCallContext` (`{ path, signal }`) from `AsyncContext`
 * inside an executing RPC handler.
 *
 * @returns Active `RPCCallContext` for the current RPC invocation.
 * @throws `RPCError` When called outside an active RPC invocation.
 *
 * @example
 * ```ts
 * import { getRPCCallContext } from "ttunlov:rpc/session";
 *
 * const api = {
 *   checkSignal() {
 *     return getRPCCallContext().signal.aborted;
 *   },
 * };
 * console.log(typeof api.checkSignal);
 * ```
 */
export function getRPCCallContext(): RPCCallContext {
  const current = CALL_CONTEXT_VARIABLE.get();
  if (current === UNBOUND_CALL_CONTEXT || current === undefined) {
    throw new RPCError("Cannot access RPCCallContext outside of an active RPC invocation");
  }
  return current;
}

/**
 * Runs `callback` inside an `AsyncContext` bound to `context`.
 */
export function runWithRPCCallContext<Result>(
  context: RPCCallContext,
  callback: () => Result,
): Result {
  return CALL_CONTEXT_VARIABLE.run(context, callback);
}

/**
 * Invokes `[Symbol.dispose]()` or `[Symbol.asyncDispose]()` on `value` if present.
 */
export function disposeValueSafely(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  const syncDispose = (value as { readonly [Symbol.dispose]?: unknown })[Symbol.dispose];
  if (typeof syncDispose === "function") {
    try {
      (syncDispose as () => void).call(value);
    } catch {
      // Ignore disposal errors during session teardown.
    }
    return;
  }
  const asyncDispose = (value as { readonly [Symbol.asyncDispose]?: unknown })[Symbol.asyncDispose];
  if (typeof asyncDispose === "function") {
    try {
      const pending = (asyncDispose as () => unknown).call(value);
      if (pending instanceof Promise) {
        void pending.catch(() => {});
      }
    } catch {
      // Ignore disposal errors during session teardown.
    }
  }
}

/**
 * Returns `true` when `value` is a Promise or thenable object.
 */
export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    typeof (value as { readonly then?: unknown }).then === "function"
  );
}

/**
 * Traverses `path` on `root`, optionally calling the resolved leaf with `argumentsList`.
 */
export function invokePropertyPath(
  root: unknown,
  path: RPCPropertyPath,
  argumentsList: readonly unknown[] | undefined,
): unknown {
  let parent: unknown;
  let current: unknown = root;
  for (const segment of path) {
    if (current === null || (typeof current !== "object" && typeof current !== "function")) {
      throw new RPCMethodNotFoundError(
        `Cannot traverse property '${String(segment)}' on non-object RPC target`,
      );
    }
    parent = current;
    current = (current as Record<string | number, unknown>)[segment];
  }
  if (argumentsList === undefined) {
    return current;
  }
  if (typeof current !== "function") {
    const label = path.length > 0 ? path.join(".") : "<root>";
    throw new RPCMethodNotFoundError(`RPC target '${label}' is not callable`);
  }
  return (current as (...args: readonly unknown[]) => unknown).apply(parent, [...argumentsList]);
}

/**
 * Normalizes an arbitrary transport error or close reason into an `Error`.
 */
export function normalizeCloseReason(reason: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }
  return new RPCTransportError(typeof reason === "string" ? reason : "RPC transport closed");
}
