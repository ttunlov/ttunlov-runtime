/**
 * `ttunlov:runtime/channels`: Structured-clone point-to-point channels and
 * named broadcasts backed by the native runtime channels bridge.
 *
 * @module
 */

export { createChannel, openBroadcast } from "ttunlov:runtime/_channels/operations";
export type {
  Broadcast,
  BroadcastOptions,
  Channel,
  ChannelMessageHandler,
  PostMessageOptions,
} from "ttunlov:runtime/_channels/types";
export { ChannelError } from "ttunlov:runtime/_channels/types";
