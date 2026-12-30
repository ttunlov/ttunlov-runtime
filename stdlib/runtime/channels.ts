/**
 * `ttunlov:runtime/channels`: Creates structured-clone point-to-point channels
 * and named broadcasts.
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
