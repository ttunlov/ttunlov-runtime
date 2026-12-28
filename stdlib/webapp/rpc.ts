/**
 * `ttunlov:webapp/rpc`: End-to-end typed RPC route definitions
 * (`defineProcedure`, `defineAggregate`, `defineSubscription`,
 * `defineSubscriptionChannel`, `defineForm`) and zero-import type-driven client
 * proxy (`createRPCClient`) for `ttunlov:webapp/*`.
 *
 * @module
 */

export { createRPCClient } from "ttunlov:webapp/_rpc/client";
export {
  defineAggregate,
  defineForm,
  defineProcedure,
  defineSubscription,
  defineSubscriptionChannel,
} from "ttunlov:webapp/_rpc/server";
export { RPC_KIND, RPCError } from "ttunlov:webapp/_rpc/types";
export type {
  AggregateCallback,
  FormCallback,
  ProcedureCallback,
  RPCCallOptions,
  RPCClient,
  RPCClientOptions,
  RPCFormHandle,
  RPCKind,
  RPCRoute,
  SubscriptionCallback,
  SubscriptionChannelCallback,
  SubscriptionChannelControls,
} from "ttunlov:webapp/_rpc/types";
