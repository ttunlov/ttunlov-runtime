/**
 * `ttunlov:rpc/session`: Bidirectional object-capability RPC sessions,
 * `byReference()` target registration, and `AsyncContext`-backed
 * `getRPCCallContext()`.
 *
 * @module
 */
export { createRPCSession, getRPCCallContext } from "ttunlov:rpc/_session/context";
export { byReference, isRPCTarget } from "ttunlov:rpc/_session/target";
