/**
 * `ttunlov:runtime/channels`: Structured-clone message channel pairs and named
 * broadcast channels backed by the native runtime channels bridge.
 *
 * @module
 */

export { createChannelPair, openBroadcastChannel } from "ttunlov:runtime/_channels/operations";
export type {
  BroadcastChannelHandle,
  ChannelPair,
  MessageChannelPort,
} from "ttunlov:runtime/_channels/types";
