/**
 * Implements `RTCDataChannel` and event dispatch helpers for WebRTC host bridges.
 *
 * @module ttunlov:web/_webrtc/data-channel
 * @internal
 */

import { decodeBytes } from "ttunlov:encoding/hex";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { drainChannelEvents } from "ttunlov:web/_internal/channels";
import { decodeBinaryMessage, sendMessagePayload } from "ttunlov:web/_internal/messages";

import type { PeerInternalHandle, WebRTCEventRecord } from "./types.ts";
import { RTCErrorEventImpl, RTCErrorImpl } from "./types.ts";

export class RTCDataChannelImpl extends EventTarget {
  #channel: __TtunlovHostChannel;
  #channelId: number;
  #channelReadyState: RTCDataChannelState = "connecting";
  #onBytesSent: ((byteLength: number) => void) | null;
  #peerId: number;
  #serverId: number | null;
  binaryType: "blob" | "arraybuffer" = "arraybuffer";
  readonly bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  readonly id: number | null;
  readonly label: string;
  readonly maxPacketLifeTime: number | null;
  readonly maxRetransmits: number | null;
  readonly negotiated: boolean;
  onbufferedamountlow: ((this: RTCDataChannel, ev: Event) => unknown) | null = null;
  onclose: ((this: RTCDataChannel, ev: Event) => unknown) | null = null;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Web IDL RTCErrorEvent handler signature
  onerror: ((this: RTCDataChannel, ev: RTCErrorEvent) => unknown) | null = null;
  onmessage: ((this: RTCDataChannel, ev: MessageEvent) => unknown) | null = null;
  onopen: ((this: RTCDataChannel, ev: Event) => unknown) | null = null;
  readonly ordered: boolean;
  readonly protocol: string;

  constructor(
    channel: Readonly<__TtunlovHostChannel>,
    serverId: number | null,
    peerId: number,
    channelId: number,
    label: string,
    ordered: boolean,
    protocol: string,
    maxRetransmits: number | null,
    maxPacketLifeTime: number | null,
    negotiated: boolean,
    onBytesSent: ((byteLength: number) => void) | null = null,
  ) {
    super();
    this.#channel = channel;
    this.#serverId = serverId;
    this.#peerId = peerId;
    this.#channelId = channelId;
    this.id = channelId;
    this.label = label;
    this.ordered = ordered;
    this.protocol = protocol;
    this.maxRetransmits = maxRetransmits;
    this.maxPacketLifeTime = maxPacketLifeTime;
    this.negotiated = negotiated;
    this.#onBytesSent = onBytesSent;
  }

  #buildScopePayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      peerId: this.#peerId,
      channelId: this.#channelId,
    };
    if (this.#serverId !== null) {
      payload["serverId"] = this.#serverId;
    }
    return payload;
  }

  close(): void {
    if (this.#channelReadyState === "closed" || this.#channelReadyState === "closing") {
      return;
    }
    this.#channelReadyState = "closing";
    this.#channel.call("channel_close", this.#buildScopePayload());
  }

  markClosed(): void {
    if (this.#channelReadyState === "closed") {
      return;
    }
    this.#channelReadyState = "closed";
    $ttunlov_dispatch_event(this, new Event("close"));
  }

  markError(message: string): void {
    const rtcError = new RTCErrorImpl({ errorDetail: "data-channel-failure" }, message);
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- RTCErrorImpl is the polyfill backing RTCError
    $ttunlov_dispatch_event(this, new RTCErrorEventImpl("error", { error: rtcError }));
  }

  markMessage(isBinary: boolean, payload: string): void {
    const data = isBinary ? decodeBinaryMessage(decodeBytes(payload), this.binaryType) : payload;
    $ttunlov_dispatch_event(this, new MessageEvent("message", { data }));
  }

  markOpen(): void {
    if (this.#channelReadyState === "open") {
      return;
    }
    this.#channelReadyState = "open";
    $ttunlov_dispatch_event(this, new Event("open"));
  }

  get readyState(): RTCDataChannelState {
    return this.#channelReadyState;
  }

  send(data: string | Blob | ArrayBuffer | ArrayBufferView): void {
    if (this.#channelReadyState !== "open") {
      throw new DOMException("RTCDataChannel is not open", "InvalidStateError");
    }
    sendMessagePayload(data, {
      sendText: (text) => {
        const payload = this.#buildScopePayload();
        payload["text"] = text;
        this.#channel.call("channel_send_text", payload);
        this.#onBytesSent?.(encodeUTF8Text(text).byteLength);
      },
      sendBinary: (bytes) => {
        const payload = this.#buildScopePayload();
        this.#channel.callBinary("channel_send_binary", payload, bytes);
        this.#onBytesSent?.(bytes.byteLength);
      },
      isOpen: () => this.#channelReadyState === "open",
    });
  }
}

function dispatchSingleWebRTCEvent(
  eventRecord: WebRTCEventRecord,
  handle: PeerInternalHandle,
): void {
  if (eventRecord.type === "ice_candidate") {
    handle.onIceCandidate(
      eventRecord.candidate ?? null,
      eventRecord.sdpMid ?? null,
      eventRecord.sdpMLineIndex ?? null,
    );
  } else if (eventRecord.type === "ice_connection_state" && eventRecord.state !== undefined) {
    handle.onIceConnectionState(eventRecord.state);
  } else if (eventRecord.type === "connection_state" && eventRecord.state !== undefined) {
    handle.onConnectionState(eventRecord.state);
  } else if (eventRecord.type === "data_channel" && eventRecord.channelId !== undefined) {
    handle.onDataChannel(
      eventRecord.channelId,
      eventRecord.label ?? "",
      eventRecord.ordered !== false,
      eventRecord.protocol ?? "",
    );
  } else if (eventRecord.type === "channel_open" && eventRecord.channelId !== undefined) {
    handle.onChannelOpen(eventRecord.channelId, eventRecord.label ?? "");
  } else if (eventRecord.type === "channel_message" && eventRecord.channelId !== undefined) {
    const isBinary = eventRecord.messageType === "binary";
    handle.onChannelMessage(
      eventRecord.channelId,
      isBinary,
      isBinary ? (eventRecord.hex ?? "") : (eventRecord.text ?? ""),
    );
  } else if (eventRecord.type === "channel_close" && eventRecord.channelId !== undefined) {
    handle.onChannelClose(eventRecord.channelId);
  } else if (eventRecord.type === "channel_error" && eventRecord.channelId !== undefined) {
    handle.onChannelError(eventRecord.channelId, eventRecord.message ?? "RTCDataChannel error");
  }
}

export function dispatchWebRTCEventsForBridge(
  channel: Readonly<__TtunlovHostChannel>,
  peerMap: ReadonlyMap<number, PeerInternalHandle>,
): void {
  drainChannelEvents<WebRTCEventRecord>(channel, (eventRecord) => {
    const handle = peerMap.get(eventRecord.peerId);
    if (handle === undefined) {
      return;
    }
    dispatchSingleWebRTCEvent(eventRecord, handle);
  });
}
