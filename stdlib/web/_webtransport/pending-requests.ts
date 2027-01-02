/**
 * Defines WebTransport internal event types, pending-request tracking, and event dispatch helpers.
 *
 * @module ttunlov:web/_webtransport/pending-requests
 * @internal
 */

import { decodeBytes } from "ttunlov:encoding/hex";
import { drainChannelEvents } from "ttunlov:web/_internal/channels";

export interface WebTransportEventRecord {
  readonly closeCode?: number;
  readonly done?: boolean;
  readonly hex?: string;
  readonly maxDatagramSize?: number;
  readonly message?: string;
  readonly reason?: string;
  readonly recvStreamId?: number;
  readonly requestId?: number;
  readonly sendStreamId?: number;
  readonly streamId?: number;
  readonly transportId: number;
  readonly type: string;
}

export type WebTransportNativeBindings = {
  __dispatch_web_webtransport_event?: () => void;
  web_webtransport_binary_call?: (
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ) => ArrayBuffer;
  web_webtransport_call?: (operation: string, payloadJSON: string) => string;
};

type PendingRequests = ReturnType<typeof $ttunlov_create_pending_requests<WebTransportEventRecord>>;

export type TrackedPendingRequests = PendingRequests & {
  readonly rejectAll: (error: Error) => void;
  readonly rejectStream: (streamId: number, error: Error) => void;
  readonly trackStreamRequest: (streamId: number, requestId: number) => void;
};

export interface TransportInternalHandle {
  readonly onClosed: (closeCode: number, reason: string) => void;
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- callback receives newly decoded Uint8Array
  readonly onDatagram: (bytes: Uint8Array) => void;
  readonly onError: (message: string) => void;
  readonly onIncomingBidi: (sendStreamId: number, recvStreamId: number) => void;
  readonly onIncomingUni: (recvStreamId: number) => void;
  readonly onReady: (maxDatagramSize: number) => void;
  readonly onRequestError: (requestId: number, message: string) => void;
  readonly onRequestEvent: (event: WebTransportEventRecord) => void;
  readonly onStreamChunk: (streamId: number, requestId: number, hex: string, done: boolean) => void;
  readonly onStreamError: (streamId: number, message: string) => void;
}

function dispatchSingleWebTransportEvent(
  eventRecord: WebTransportEventRecord,
  handle: TransportInternalHandle,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- deletes closed transport entries in place
  transportMap: Map<number, TransportInternalHandle>,
): void {
  if (eventRecord.type === "ready") {
    handle.onReady(eventRecord.maxDatagramSize ?? 1200);
  } else if (
    eventRecord.type === "incoming_bidi" &&
    eventRecord.sendStreamId !== undefined &&
    eventRecord.recvStreamId !== undefined
  ) {
    handle.onIncomingBidi(eventRecord.sendStreamId, eventRecord.recvStreamId);
  } else if (eventRecord.type === "incoming_uni" && eventRecord.recvStreamId !== undefined) {
    handle.onIncomingUni(eventRecord.recvStreamId);
  } else if (eventRecord.type === "bidi_created" || eventRecord.type === "uni_created") {
    handle.onRequestEvent(eventRecord);
  } else if (eventRecord.type === "request_error" && eventRecord.requestId !== undefined) {
    handle.onRequestError(eventRecord.requestId, eventRecord.message ?? "WebTransport error");
  } else if (
    eventRecord.type === "stream_chunk" &&
    eventRecord.streamId !== undefined &&
    eventRecord.requestId !== undefined
  ) {
    handle.onStreamChunk(
      eventRecord.streamId,
      eventRecord.requestId,
      eventRecord.hex ?? "",
      eventRecord.done === true,
    );
  } else if (eventRecord.type === "stream_error" && eventRecord.streamId !== undefined) {
    handle.onStreamError(eventRecord.streamId, eventRecord.message ?? "Stream error");
  } else if (eventRecord.type === "datagram") {
    handle.onDatagram(decodeBytes(eventRecord.hex ?? ""));
  } else if (eventRecord.type === "closed") {
    transportMap.delete(eventRecord.transportId);
    handle.onClosed(eventRecord.closeCode ?? 0, eventRecord.reason ?? "");
  } else if (eventRecord.type === "error") {
    handle.onError(eventRecord.message ?? "WebTransport session error");
  }
}

export function dispatchWebTransportEventsForBridge(
  channel: Readonly<__TtunlovHostChannel>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- deletes closed transport entries in place
  transportMap: Map<number, TransportInternalHandle>,
): void {
  drainChannelEvents<WebTransportEventRecord>(channel, (eventRecord) => {
    const handle = transportMap.get(eventRecord.transportId);
    if (handle === undefined) {
      return;
    }
    dispatchSingleWebTransportEvent(eventRecord, handle, transportMap);
  });
}

export function createTrackedPendingRequests(): TrackedPendingRequests {
  const inner = $ttunlov_create_pending_requests<WebTransportEventRecord>();
  const requestStreams = new Map<number, number | null>();

  return {
    create() {
      const pending = inner.create();
      requestStreams.set(pending.requestId, null);
      return pending;
    },
    resolve(requestId: number, value: WebTransportEventRecord): boolean {
      requestStreams.delete(requestId);
      return inner.resolve(requestId, value);
    },
    reject(requestId: number, error: Error): boolean {
      requestStreams.delete(requestId);
      return inner.reject(requestId, error);
    },
    delete(requestId: number): boolean {
      requestStreams.delete(requestId);
      return inner.delete(requestId);
    },
    trackStreamRequest(streamId: number, requestId: number): void {
      requestStreams.set(requestId, streamId);
    },
    rejectStream(streamId: number, error: Error): void {
      const matchingRequestIds: number[] = [];
      requestStreams.forEach((trackedStreamId, requestId) => {
        if (trackedStreamId === streamId) {
          matchingRequestIds.push(requestId);
        }
      });
      for (let index = 0; index < matchingRequestIds.length; index += 1) {
        const requestId = matchingRequestIds[index];
        if (requestId !== undefined) {
          requestStreams.delete(requestId);
          inner.reject(requestId, error);
        }
      }
    },
    rejectAll(error: Error): void {
      const snapshot = Array.from(requestStreams.keys());
      for (let index = 0; index < snapshot.length; index += 1) {
        const requestId = snapshot[index];
        if (requestId !== undefined) {
          requestStreams.delete(requestId);
          inner.reject(requestId, error);
        }
      }
    },
  };
}
