/**
 * `ttunlov:rpc/session`: Bidirectional object-capability RPC sessions,
 * `byReference()` target registration, and `AsyncContext`-backed
 * `getRPCCallContext()`.
 *
 * @module
 */
export { createRPCSession } from "ttunlov:rpc/_session/session";
export { byReference, getRPCCallContext, isRPCTarget } from "ttunlov:rpc/_session/target";
