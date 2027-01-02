/**
 * Shared channel, broadcast, error, and message-handler types for
 * `ttunlov:runtime/channels`.
 *
 * @module ttunlov:runtime/_channels/types
 * @internal
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * Thrown when a `ttunlov:runtime/channels` operation fails (such as posting to
 * a disposed broadcast handle or invoking a channel operation on an unsupported
 * host).
 *
 * Inherited `Error` properties: `cause`, `message`, `name` (always
 * `"ChannelError"`), and `stack`.
 *
 * @example
 * ```ts
 * import { ChannelError, openBroadcast } from "ttunlov:runtime/channels";
 *
 * const broadcast = openBroadcast<string>("updates");
 * broadcast[Symbol.dispose]();
 * try {
 *   broadcast.postMessage("too late");
 * } catch (error: unknown) {
 *   if (error instanceof ChannelError) {
 *     console.error(error.message);
 *   }
 * }
 * ```
 */
export class ChannelError extends Error {
  /**
   * Creates a new `ChannelError` with `name === "ChannelError"`.
   *
   * @param message Optional diagnostic message.
   * @param options Optional standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "ChannelError";
  }
}

/**
 * Ownership-transfer options for `Channel.postMessage()`.
 *
 * @example
 * ```ts
 * import type { PostMessageOptions } from "ttunlov:runtime/channels";
 * import { createChannel } from "ttunlov:runtime/channels";
 *
 * const [sender, receiver] = createChannel<Uint8Array>();
 * using _sender = sender;
 * using _receiver = receiver;
 * const payload = new Uint8Array([1, 2, 3, 4]);
 * const options: PostMessageOptions = { transfer: [payload.buffer] };
 * sender.postMessage(payload, options);
 * ```
 */
export interface PostMessageOptions {
  /**
   * Ownership-transferred objects (`ArrayBuffer`, `Channel`, streams, etc.)
   * moved to the receiver and detached on the sender.
   */
  readonly transfer?: readonly unknown[];
}

/**
 * Message callback for `Channel.onMessage()`, `Broadcast.onMessage()`, and
 * `BroadcastOptions.onMessage`.
 *
 * @param message Decoded structured-clone payload.
 * @example
 * ```ts
 * import type { ChannelMessageHandler } from "ttunlov:runtime/channels";
 *
 * const handleMessage: ChannelMessageHandler<string> = (message) => {
 *   console.log("Received:", message);
 * };
 * ```
 */
export type ChannelMessageHandler<Message = unknown> = (message: Message) => void | Promise<void>;

/**
 * One endpoint of a point-to-point structured-clone channel returned by
 * `createChannel()`.
 *
 * Supports symmetric typing (`Channel<Message>`) or asymmetric request/response
 * typing (`Channel<Outgoing, Incoming>`). Disposing via `using` or
 * `[Symbol.dispose]()` closes the native endpoint idempotently.
 */
export interface Channel<Outgoing = unknown, Incoming = Outgoing> extends Disposable {
  /**
   * Subscribes `handler` to incoming messages on this endpoint.
   *
   * Adding the first listener activates delivery on the native endpoint and
   * drains any messages that were already queued.
   *
   * @param handler Callback invoked with each decoded message.
   * @returns Idempotent `Disposable` subscription handle.
   */
  onMessage(handler: ChannelMessageHandler<Incoming>): Disposable;
  /**
   * Sends a structured-clone-encoded message to the paired endpoint.
   *
   * @param message Payload to send.
   * @param options Optional ownership-transfer list (`{ transfer }`).
   * @throws `StructuredCloneError` When `message` or `options.transfer` is invalid.
   */
  postMessage(message: Outgoing, options?: PostMessageOptions): void;
}

/**
 * Options for `openBroadcast()`.
 *
 * @example
 * ```ts
 * import type { BroadcastOptions } from "ttunlov:runtime/channels";
 * import { openBroadcast } from "ttunlov:runtime/channels";
 *
 * const options: BroadcastOptions<string> = {
 *   onMessage(message) {
 *     console.log(message);
 *   },
 * };
 * using broadcast = openBroadcast("events", options);
 * ```
 */
export interface BroadcastOptions<Message = unknown> {
  /**
   * Optional message handler registered immediately when the broadcast handle
   * opens.
   */
  readonly onMessage?: ChannelMessageHandler<Message>;
}

/**
 * Named one-to-many broadcast handle returned by `openBroadcast()`.
 *
 * Messages posted on one handle are delivered to other open handles sharing the
 * same `name`. Disposing via `using` or `[Symbol.dispose]()` closes the native
 * handle idempotently.
 */
export interface Broadcast<Message = unknown> extends Disposable {
  /** Broadcast channel name. */
  readonly name: string;
  /**
   * Subscribes `handler` to incoming broadcast messages.
   *
   * @param handler Callback invoked with each decoded message.
   * @returns Idempotent `Disposable` subscription handle.
   */
  onMessage(handler: ChannelMessageHandler<Message>): Disposable;
  /**
   * Broadcasts a structured-clone-encoded message to other open handles with
   * the same `name`.
   *
   * @param message Payload to broadcast.
   * @throws `ChannelError` When this broadcast handle has already been disposed.
   * @throws `StructuredCloneError` When `message` cannot be structured cloned.
   */
  postMessage(message: Message): void;
}
