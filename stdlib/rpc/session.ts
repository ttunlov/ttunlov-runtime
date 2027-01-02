/**
 * Bidirectional object-capability RPC sessions,
 * `byReference()` target registration, and `AsyncContext`-backed
 * `getRPCCallContext()`.
 *
 * @module ttunlov:rpc/session
 */
export { createRPCSession, getRPCCallContext } from "ttunlov:rpc/_session/context";
export { byReference, isRPCTarget } from "ttunlov:rpc/_session/target";
