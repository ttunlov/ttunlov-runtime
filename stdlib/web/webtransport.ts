/**
 * Installs `WebTransport` and companion globals backed by `__native.web_webtransport_call`
 * and push wake callback `__dispatch_web_webtransport_event`.
 *
 * Returns a factory used by `ttunlov:net/webtransport` to wrap server-accepted sessions
 * using the exact same `WebTransport` class hierarchy.
 *
 * @module
 * @internal
 */

import { bytesFromSource } from "ttunlov:bytes/codec";
import { parseNetworkURL } from "ttunlov:platform/url";
import { createControllerStream, requireWebChannel } from "ttunlov:web/_internal";

import type {
  TrackedPendingRequests,
  TransportInternalHandle,
  WebTransportEventRecord,
  WebTransportNativeBindings,
} from "./_webtransport/pending-requests";
import type { ControllerStreamChannel } from "./_webtransport/streams";
import {
  createTrackedPendingRequests,
  dispatchWebTransportEventsForBridge,
} from "./_webtransport/pending-requests";
import {
  buildWebTransportReceiveStream,
  buildWebTransportSendStream,
  closeWebTransportControllers,
  encodeServerCertificateHashes,
  WebTransportBidirectionalStreamImpl,
  WebTransportDatagramDuplexStreamImpl,
  WebTransportErrorImpl,
  WebTransportReceiveStreamImpl,
  WebTransportSendStreamImpl,
} from "./_webtransport/streams";

const webTransportClientTransports = new Map<number, TransportInternalHandle>();
const WEBTRANSPORT_ATTACH_TOKEN = Symbol("ttunlov_wt_attach");

let activeWebTransportClientChannel: __TtunlovHostChannel | null = null;

interface TransportLifecycleState {
  readonly bidiChannel: ControllerStreamChannel<WebTransportBidirectionalStream>;
  readonly datagramChannel: ControllerStreamChannel<Uint8Array>;
  readonly datagrams: WebTransportDatagramDuplexStream;
  isClosedSettled: boolean;
  isReadySettled: boolean;
  rejectReady: ((error: Error) => void) | null;
  resolveClosed: ((info: WebTransportCloseInfo) => void) | null;
  resolveReady: (() => void) | null;
  readonly uniChannel: ControllerStreamChannel<WebTransportReceiveStream>;
}

class WebTransportImpl {
  #channel: __TtunlovHostChannel;
  #isClosed = false;
  #pendingRequests: TrackedPendingRequests;
  #transportId: number;
  readonly closed: Promise<WebTransportCloseInfo>;
  readonly congestionControl: WebTransportCongestionControl;
  readonly datagrams: WebTransportDatagramDuplexStream;
  readonly incomingBidirectionalStreams: ReadableStream<WebTransportBidirectionalStream>;
  readonly incomingUnidirectionalStreams: ReadableStream<WebTransportReceiveStream>;
  readonly ready: Promise<void>;

  constructor(
    url: string | URL,
    options?: WebTransportOptions,
    attachContext?: {
      readonly channel: __TtunlovHostChannel;
      readonly maxDatagramSize: number;
      readonly token: symbol;
      readonly transportId: number;
      readonly registerHandle: (transportId: number, handle: TransportInternalHandle) => void;
    },
  ) {
    this.#pendingRequests = createTrackedPendingRequests();
    let initialMaxDatagramSize = 1200;
    let registerHandle: (transportId: number, handle: TransportInternalHandle) => void;

    if (attachContext !== undefined && attachContext.token === WEBTRANSPORT_ATTACH_TOKEN) {
      this.congestionControl = "default";
      this.#channel = attachContext.channel;
      this.#transportId = attachContext.transportId;
      initialMaxDatagramSize = attachContext.maxDatagramSize;
      registerHandle = attachContext.registerHandle;
    } else {
      const parsed = parseNetworkURL(url, {
        allowedProtocols: ["https:"],
        secureProtocols: ["https:"],
        createError: (message) => new DOMException(message, "SyntaxError"),
      });
      this.congestionControl = options?.congestionControl ?? "default";
      this.#channel = requireWebChannel(activeWebTransportClientChannel, "WebTransport");

      const hashes = encodeServerCertificateHashes(options?.serverCertificateHashes);
      const payload: Record<string, unknown> = {
        host: parsed.hostname,
        port: parsed.port,
        pathAndQuery: parsed.pathAndQuery,
      };
      if (hashes.length > 0) {
        payload["serverCertificateHashes"] = hashes;
      }

      const connected = this.#channel.call<{ readonly transportId: number }>("connect", payload);
      this.#transportId = connected.transportId;
      registerHandle = (transportId, handle) => {
        webTransportClientTransports.set(transportId, handle);
      };
    }

    const controllers = this.#initStreamsAndPromises(initialMaxDatagramSize);
    this.datagrams = controllers.datagrams;
    this.incomingBidirectionalStreams = controllers.incomingBidirectionalStreams;
    this.incomingUnidirectionalStreams = controllers.incomingUnidirectionalStreams;
    this.ready = controllers.ready;
    this.closed = controllers.closed;
    registerHandle(this.#transportId, controllers.handle);
  }

  #buildInternalHandle(state: TransportLifecycleState): TransportInternalHandle {
    return {
      onReady: (maxDatagramSize: number) => {
        (state.datagrams as { maxDatagramSize: number }).maxDatagramSize = maxDatagramSize;
        if (!state.isReadySettled && state.resolveReady !== null) {
          state.isReadySettled = true;
          state.resolveReady();
        }
      },
      onIncomingBidi: (sendStreamId: number, recvStreamId: number) => {
        this.#handleIncomingBidi(state.bidiChannel, sendStreamId, recvStreamId);
      },
      onIncomingUni: (recvStreamId: number) => {
        this.#handleIncomingUni(state.uniChannel, recvStreamId);
      },
      onRequestEvent: (eventRecord: WebTransportEventRecord) => {
        if (eventRecord.requestId !== undefined) {
          this.#pendingRequests.resolve(eventRecord.requestId, eventRecord);
        }
      },
      onRequestError: (requestId: number, message: string) => {
        this.#pendingRequests.reject(
          requestId,
          new WebTransportErrorImpl(message, { source: "stream" }),
        );
      },
      onStreamChunk: (streamId: number, requestId: number, hex: string, done: boolean) => {
        this.#resolveStreamChunk(streamId, requestId, hex, done);
      },
      onStreamError: (streamId: number, message: string) => {
        this.#pendingRequests.rejectStream(
          streamId,
          new WebTransportErrorImpl(message, { source: "stream" }),
        );
      },
      onDatagram: (bytes: Uint8Array) => {
        this.#enqueueDatagram(state.datagramChannel, bytes);
      },
      onClosed: (closeCode: number, reason: string) => {
        this.#handleTransportClosed(state, closeCode, reason);
      },
      onError: (message: string) => {
        if (!state.isReadySettled && state.rejectReady !== null) {
          state.isReadySettled = true;
          state.rejectReady(new WebTransportErrorImpl(message, { source: "session" }));
        }
      },
    };
  }

  #createDatagramStream(
    initialMaxDatagramSize: number,
    datagramChannel: ControllerStreamChannel<Uint8Array>,
  ): WebTransportDatagramDuplexStream {
    const datagramWritable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        this.#channel.callBinary(
          "send_datagram",
          { transportId: this.#transportId },
          bytesFromSource(chunk),
        );
      },
    });
    return new WebTransportDatagramDuplexStreamImpl(
      initialMaxDatagramSize,
      datagramChannel.stream,
      datagramWritable,
    ) as unknown as WebTransportDatagramDuplexStream;
  }

  #enqueueDatagram(datagramChannel: ControllerStreamChannel<Uint8Array>, bytes: Uint8Array): void {
    const datagramController = datagramChannel.getController();
    if (datagramController === null) {
      return;
    }
    try {
      datagramController.enqueue(bytes);
    } catch {
      // Ignore if closed.
    }
  }

  #handleIncomingBidi(
    bidiChannel: ControllerStreamChannel<WebTransportBidirectionalStream>,
    sendStreamId: number,
    recvStreamId: number,
  ): void {
    const bidiController = bidiChannel.getController();
    if (bidiController === null) {
      return;
    }
    const readable = buildWebTransportReceiveStream(
      this.#channel,
      this.#transportId,
      recvStreamId,
      this.#pendingRequests,
    );
    const writable = buildWebTransportSendStream(this.#channel, sendStreamId, 0);
    bidiController.enqueue(
      new WebTransportBidirectionalStreamImpl(
        readable,
        writable,
      ) as unknown as WebTransportBidirectionalStream,
    );
  }

  #handleIncomingUni(
    uniChannel: ControllerStreamChannel<WebTransportReceiveStream>,
    recvStreamId: number,
  ): void {
    const uniController = uniChannel.getController();
    if (uniController === null) {
      return;
    }
    uniController.enqueue(
      buildWebTransportReceiveStream(
        this.#channel,
        this.#transportId,
        recvStreamId,
        this.#pendingRequests,
      ),
    );
  }

  #handleTransportClosed(state: TransportLifecycleState, closeCode: number, reason: string): void {
    this.#isClosed = true;
    const closedError = new WebTransportErrorImpl("WebTransport session closed", {
      source: "session",
    });
    this.#pendingRequests.rejectAll(closedError);
    closeWebTransportControllers([
      state.datagramChannel.getController(),
      state.bidiChannel.getController(),
      state.uniChannel.getController(),
    ]);
    if (!state.isReadySettled && state.rejectReady !== null) {
      state.isReadySettled = true;
      state.rejectReady(
        new WebTransportErrorImpl("WebTransport session closed before ready", {
          source: "session",
        }),
      );
    }
    if (!state.isClosedSettled && state.resolveClosed !== null) {
      state.isClosedSettled = true;
      state.resolveClosed({ closeCode, reason });
    }
  }

  #initStreamsAndPromises(initialMaxDatagramSize: number): {
    readonly closed: Promise<WebTransportCloseInfo>;
    readonly datagrams: WebTransportDatagramDuplexStream;
    readonly handle: TransportInternalHandle;
    readonly incomingBidirectionalStreams: ReadableStream<WebTransportBidirectionalStream>;
    readonly incomingUnidirectionalStreams: ReadableStream<WebTransportReceiveStream>;
    readonly ready: Promise<void>;
  } {
    const datagramChannel = createControllerStream<Uint8Array>();
    const bidiChannel = createControllerStream<WebTransportBidirectionalStream>();
    const uniChannel = createControllerStream<WebTransportReceiveStream>();
    const datagrams = this.#createDatagramStream(initialMaxDatagramSize, datagramChannel);

    const state: TransportLifecycleState = {
      datagrams,
      datagramChannel,
      bidiChannel,
      uniChannel,
      resolveReady: null,
      rejectReady: null,
      isReadySettled: false,
      resolveClosed: null,
      isClosedSettled: false,
    };

    const ready = new Promise<void>((resolve, reject) => {
      state.resolveReady = resolve;
      state.rejectReady = reject;
    });
    const closed = new Promise<WebTransportCloseInfo>((resolve) => {
      state.resolveClosed = resolve;
    });

    return {
      datagrams,
      incomingBidirectionalStreams: bidiChannel.stream,
      incomingUnidirectionalStreams: uniChannel.stream,
      ready,
      closed,
      handle: this.#buildInternalHandle(state),
    };
  }

  #requestTransportEvent(operation: string): Promise<WebTransportEventRecord> {
    const pending = this.#pendingRequests.create();
    this.#channel.call<unknown>(operation, {
      transportId: this.#transportId,
      requestId: pending.requestId,
    });
    return pending.promise;
  }

  #resolveStreamChunk(streamId: number, requestId: number, hex: string, done: boolean): void {
    this.#pendingRequests.resolve(requestId, {
      type: "stream_chunk",
      transportId: this.#transportId,
      streamId,
      requestId,
      hex,
      done,
    });
  }

  close(closeInfo?: WebTransportCloseInfo): void {
    if (this.#isClosed) {
      return;
    }
    this.#isClosed = true;
    const payload: Record<string, unknown> = { transportId: this.#transportId };
    if (closeInfo?.closeCode !== undefined) {
      payload["closeCode"] = closeInfo.closeCode;
    }
    if (closeInfo?.reason !== undefined) {
      payload["reason"] = closeInfo.reason;
    }
    this.#channel.call<unknown>("close", payload);
  }

  static createAttached(
    channel: __TtunlovHostChannel,
    transportId: number,
    maxDatagramSize: number,
    registerHandle: (transportId: number, handle: TransportInternalHandle) => void,
  ): WebTransportImpl {
    return new WebTransportImpl("", undefined, {
      token: WEBTRANSPORT_ATTACH_TOKEN,
      channel,
      transportId,
      maxDatagramSize,
      registerHandle,
    });
  }

  async createBidirectionalStream(
    options?: WebTransportSendStreamOptions,
  ): Promise<WebTransportBidirectionalStream> {
    const eventRecord = await this.#requestTransportEvent("create_bidi_stream");
    const readable = buildWebTransportReceiveStream(
      this.#channel,
      this.#transportId,
      eventRecord.recvStreamId ?? 0,
      this.#pendingRequests,
    );
    const writable = buildWebTransportSendStream(
      this.#channel,
      eventRecord.sendStreamId ?? 0,
      options?.sendOrder ?? 0,
    );
    return new WebTransportBidirectionalStreamImpl(
      readable,
      writable,
    ) as unknown as WebTransportBidirectionalStream;
  }

  async createUnidirectionalStream(
    options?: WebTransportSendStreamOptions,
  ): Promise<WebTransportSendStream> {
    const eventRecord = await this.#requestTransportEvent("create_uni_stream");
    return buildWebTransportSendStream(
      this.#channel,
      eventRecord.sendStreamId ?? 0,
      options?.sendOrder ?? 0,
    );
  }
}

/**
 * Installs `WebTransport` and companion globals onto `globalThis` and returns
 * server-side transport attachment and event dispatch helpers.
 *
 * @param nativeBindings Native host bindings providing `web_webtransport_call` and `web_webtransport_binary_call`
 */
export function installWebTransport(nativeBindings: unknown): {
  readonly attachServerTransport: (
    channel: __TtunlovHostChannel,
    transportId: number,
    maxDatagramSize: number,
    registerHandle: (transportId: number, handle: TransportInternalHandle) => void,
  ) => WebTransport;
  readonly dispatchEventsForBridge: (
    channel: __TtunlovHostChannel,
    transportMap: Map<number, TransportInternalHandle>,
  ) => void;
} {
  const native = nativeBindings as WebTransportNativeBindings;
  const clientChannel = __ttunlov_bind_host_channel(
    native as unknown as Readonly<Record<string, unknown>>,
    "web_webtransport",
    { defaultErrorName: "WebTransportError" },
  );
  activeWebTransportClientChannel = clientChannel;

  // oxlint-disable-next-line no-underscore-dangle
  native.__dispatch_web_webtransport_event = () => {
    dispatchWebTransportEventsForBridge(clientChannel, webTransportClientTransports);
  };

  __ttunlov_define_global(globalThis, "WebTransport", WebTransportImpl);
  __ttunlov_define_global(
    globalThis,
    "WebTransportBidirectionalStream",
    WebTransportBidirectionalStreamImpl,
  );
  __ttunlov_define_global(
    globalThis,
    "WebTransportDatagramDuplexStream",
    WebTransportDatagramDuplexStreamImpl,
  );
  __ttunlov_define_global(globalThis, "WebTransportError", WebTransportErrorImpl);
  __ttunlov_define_global(globalThis, "WebTransportReceiveStream", WebTransportReceiveStreamImpl);
  __ttunlov_define_global(globalThis, "WebTransportSendStream", WebTransportSendStreamImpl);

  return {
    attachServerTransport: (channel, transportId, maxDatagramSize, registerHandle) => {
      return WebTransportImpl.createAttached(
        channel,
        transportId,
        maxDatagramSize,
        registerHandle,
      ) as unknown as WebTransport;
    },
    dispatchEventsForBridge: dispatchWebTransportEventsForBridge,
  };
}
