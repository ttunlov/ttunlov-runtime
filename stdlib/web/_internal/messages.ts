/**
 * `ttunlov:web/_internal/messages`: Shared binary message decoding and
 * outbound message payload dispatch helpers for WebSocket and RTCDataChannel.
 *
 * @module
 * @internal
 */

import { bytesFromSource } from "ttunlov:bytes/buffer";

/**
 * Callbacks for {@link sendMessagePayload} abstracting text vs binary send.
 */
export interface MessagePayloadSender {
  readonly sendText: (text: string) => void;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- passes Uint8Array directly to sendBinary
  readonly sendBinary: (bytes: Uint8Array) => void;
  readonly isOpen: () => boolean;
}

/**
 * Decodes inbound binary message bytes according to a WebSocket/RTCDataChannel
 * `binaryType` (`"arraybuffer"` vs `"blob"`).
 */
// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- Uint8Array input is sliced into a fresh ArrayBuffer or Blob
export function decodeBinaryMessage(bytes: Uint8Array, binaryType: string): ArrayBuffer | Blob {
  if (binaryType === "arraybuffer") {
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  return new Blob([bytes]);
}

/**
 * Dispatches an outbound WebSocket/RTCDataChannel message payload (`string`,
 * `Blob`, `ArrayBuffer`, or `ArrayBufferView`) through `sender`.
 */
export function sendMessagePayload(
  data: string | Blob | ArrayBuffer | ArrayBufferView,
  sender: MessagePayloadSender,
): void {
  if (typeof data === "string") {
    sender.sendText(data);
    return;
  }
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    void sendBlobPayload(data, sender);
    return;
  }
  if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
    sender.sendBinary(bytesFromSource(data));
  }
}

async function sendBlobPayload(blob: Blob, sender: MessagePayloadSender): Promise<void> {
  const buffer = await blob.arrayBuffer();
  if (sender.isOpen()) {
    sender.sendBinary(new Uint8Array(buffer));
  }
}
