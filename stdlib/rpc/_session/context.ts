/**
 * `ttunlov:rpc/_session/context`: Server/native `AsyncContext`-backed
 * `getRPCCallContext()` and `createRPCSession()` wrapper.
 *
 * @module
 * @internal
 */
import type {
  RPCCallContext,
  RPCSession,
  RPCSessionOptions,
  RPCTransport,
} from "ttunlov:rpc/types";
import { createRPCSession as createBaseRPCSession } from "ttunlov:rpc/_session/session";
import { RPCError } from "ttunlov:rpc/errors";

const UNBOUND_CALL_CONTEXT = Symbol("ttunlov.rpc.unboundCallContext");
const CALL_CONTEXT_VARIABLE = /* #__PURE__ */ new AsyncContext.Variable<
  RPCCallContext | typeof UNBOUND_CALL_CONTEXT
>({
  defaultValue: UNBOUND_CALL_CONTEXT,
  name: "ttunlov.rpc.callContext",
});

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
 * Creates a bidirectional RPC session over any logical `RPCTransport` with
 * `AsyncContext`-backed `getRPCCallContext()` scoping for incoming calls.
 *
 * @param transport Message-level transport (`send`, `receive`, optional `abort`).
 * @param options Optional `local` target, safety `limits`, and `onSendError` hook.
 * @returns Active `AsyncDisposable` `RPCSession<Remote>`.
 *
 * @example
 * ```ts
 * import type { RPCTransport } from "ttunlov:rpc/types";
 * import { RPC_ENCODING } from "ttunlov:rpc/codec";
 * import { createRPCSession } from "ttunlov:rpc/session";
 *
 * const transport: RPCTransport = {
 *   encoding: RPC_ENCODING.structured,
 *   send() {},
 *   receive: () => new Promise(() => {}),
 * };
 * await using session = createRPCSession<{ ping(): string }>(transport, {
 *   local: { ping: () => "pong" },
 * });
 * console.log(session.disposed);
 * ```
 */
export function createRPCSession<Remote = unknown>(
  transport: RPCTransport,
  options?: RPCSessionOptions,
): RPCSession<Remote> {
  return createBaseRPCSession<Remote>(transport, options, runWithRPCCallContext);
}
