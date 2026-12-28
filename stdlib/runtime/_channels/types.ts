/**
 * Shared channel port, channel pair, and broadcast channel interfaces.
 *
 * @module
 * @internal
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * One endpoint of a bidirectional channel pair returned by `createChannelPair()`.
 *
 * Messages are serialized with `ttunlov:serialize/structured-clone`. Calling
 * `close()` or `[Symbol.dispose]()` releases the native endpoint idempotently.
 */
export interface MessageChannelPort<Message = unknown> extends Disposable {
  /** Native identifier of this port endpoint. */
  readonly portId: number;
  /**
   * Closes this port endpoint and detaches all message listeners.
   */
  close(): void;
  /**
   * Subscribes `listener` to incoming messages on this port.
   *
   * Adding the first listener activates delivery on the native endpoint and
   * drains any messages that were already queued.
   *
   * @param listener Callback invoked with each decoded message and any transferred ports.
   * @returns Idempotent `Disposable` subscription handle.
   */
  onMessage(listener: (message: Message, ports: readonly MessageChannelPort[]) => void): Disposable;
  /**
   * Sends a structured-clone-encoded message to the paired endpoint.
   *
   * @param message Payload to send.
   * @param transfer Optional transferable objects (such as `ArrayBuffer` or `MessageChannelPort`).
   * @throws `StructuredCloneError` When `message` or `transfer` is invalid.
   */
  send(message: Message, transfer?: readonly unknown[]): void;
}

/**
 * Bidirectional pair of linked `MessageChannelPort` endpoints.
 */
export interface ChannelPair<Message = unknown> {
  /** First endpoint of the channel pair. */
  readonly firstChannel: MessageChannelPort<Message>;
  /** Second endpoint of the channel pair. */
  readonly secondChannel: MessageChannelPort<Message>;
}

/**
 * Named broadcast channel handle returned by `openBroadcastChannel()`.
 *
 * Messages sent on one handle are delivered to other open handles sharing the
 * same channel `name`. Calling `close()` or `[Symbol.dispose]()` releases the
 * native handle idempotently.
 */
export interface BroadcastChannelHandle<Message = unknown> extends Disposable {
  /** Broadcast channel name. */
  readonly name: string;
  /**
   * Closes this broadcast handle and detaches all message listeners.
   */
  close(): void;
  /**
   * Subscribes `listener` to incoming broadcast messages.
   *
   * @param listener Callback invoked with each decoded message.
   * @returns Idempotent `Disposable` subscription handle.
   */
  onMessage(listener: (message: Message) => void): Disposable;
  /**
   * Broadcasts a structured-clone-encoded message to other open handles with
   * the same `name`.
   *
   * @param message Payload to broadcast.
   * @throws `Error` When this handle has already been closed.
   * @throws `StructuredCloneError` When `message` cannot be structured cloned.
   */
  send(message: Message): void;
}
