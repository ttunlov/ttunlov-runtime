/**
 * `ttunlov:rpc/_session/target`: Target registration (`byReference`,
 * `isRPCTarget`) and internal stub/promise hook registry.
 *
 * @module
 * @internal
 */
import type { RPCPropertyPath, RPCTarget } from "ttunlov:rpc/types";
import { RPCMethodNotFoundError, RPCTransportError } from "ttunlov:rpc/errors";

const RPC_TARGETS = new WeakSet<object>();

/**
 * Internal hook backing every live `RPCStub` and `RPCPromise` proxy.
 */
export interface RPCHook {
  readonly disposed: boolean;
  readonly importID: number;
  readonly isPromise: boolean;
  readonly path: RPCPropertyPath;
  readonly sessionID: number;
  readonly call: (argumentsList: readonly unknown[]) => RPCHook;
  readonly dispose: () => void;
  readonly getProperty: (property: string | number) => RPCHook;
  readonly map: (callback: (item: unknown) => unknown) => RPCHook;
  readonly pull: () => Promise<unknown>;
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
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- attaches the phantom RPCTarget brand after registering target in RPC_TARGETS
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

function invokeDynamicFunction(
  callable: unknown,
  thisArgument: unknown,
  argumentsList: readonly unknown[],
): unknown {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- caller verified typeof === "function"; invoked with explicit arguments array
  return (callable as (...args: readonly unknown[]) => unknown).apply(thisArgument, [
    ...argumentsList,
  ]);
}

function readDynamicProperty(target: unknown, key: string | number): unknown {
  if (target === null || (typeof target !== "object" && typeof target !== "function")) {
    return undefined;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- dynamic RPC property traversal after non-null object/function check
  return (target as Record<string | number, unknown>)[key];
}

/**
 * Invokes `[Symbol.dispose]()` or `[Symbol.asyncDispose]()` on `value` if present.
 */
export function disposeValueSafely(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  if (Symbol.dispose in value) {
    const syncDispose = value[Symbol.dispose];
    if (typeof syncDispose === "function") {
      try {
        invokeDynamicFunction(syncDispose, value, []);
      } catch {
        // Ignore disposal errors during session teardown.
      }
      return;
    }
  }
  if (Symbol.asyncDispose in value) {
    const asyncDispose = value[Symbol.asyncDispose];
    if (typeof asyncDispose === "function") {
      try {
        const pending = invokeDynamicFunction(asyncDispose, value, []);
        if (pending instanceof Promise) {
          void pending.catch(() => {});
        }
      } catch {
        // Ignore disposal errors during session teardown.
      }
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
    current = readDynamicProperty(current, segment);
  }
  if (argumentsList === undefined) {
    return current;
  }
  if (typeof current !== "function") {
    const label = path.length > 0 ? path.join(".") : "<root>";
    throw new RPCMethodNotFoundError(`RPC target '${label}' is not callable`);
  }
  return invokeDynamicFunction(current, parent, argumentsList);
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
