/**
 * Installs `WebTransport` and companion globals backed by `__native.web_webtransport_call`
 * and push wake callback `__dispatch_web_webtransport_event`.
 *
 * Returns a factory used by `ttunlov:net/webtransport` to wrap server-accepted sessions
 * using the exact same `WebTransport` class hierarchy.
 *
 * @module ttunlov:web/webtransport
 * @internal
 */

import type { ControllerStreamChannel } from "ttunlov:web/_internal/streams";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { parseNetworkURL } from "ttunlov:platform/url";
import { compactPayload, requireWebChannel } from "ttunlov:web/_internal/channels";
import { createControllerStream } from "ttunlov:web/_internal/streams";

import type {
  TrackedPendingRequests,
  TransportInternalHandle,
  WebTransportEventRecord,
  WebTransportNativeBindings,
} from "./_webtransport/pending-requests.ts";
import {
  createTrackedPendingRequests,
  dispatchWebTransportEventsForBridge,
} from "./_webtransport/pending-requests.ts";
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
} from "./_webtransport/streams.ts";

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
      readonly channel: Readonly<__TtunlovHostChannel>;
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
      const payload = compactPayload({
        host: parsed.hostname,
        port: parsed.port,
        pathAndQuery: parsed.pathAndQuery,
        serverCertificateHashes: hashes.length > 0 ? hashes : undefined,
      });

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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates transport lifecycle settlement state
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
      // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- callback receives newly decoded Uint8Array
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
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- WebTransportDatagramDuplexStreamImpl is the polyfill backing WebTransportDatagramDuplexStream
    return new WebTransportDatagramDuplexStreamImpl(
      initialMaxDatagramSize,
      datagramChannel.stream,
      datagramWritable,
    );
  }

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- enqueues newly decoded Uint8Array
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
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- WebTransportBidirectionalStreamImpl is the polyfill backing WebTransportBidirectionalStream
    bidiController.enqueue(new WebTransportBidirectionalStreamImpl(readable, writable));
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

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates transport lifecycle settlement state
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

    const readyDeferred = Promise.withResolvers<void>();
    const closedDeferred = Promise.withResolvers<WebTransportCloseInfo>();
    const state: TransportLifecycleState = {
      datagrams,
      datagramChannel,
      bidiChannel,
      uniChannel,
      resolveReady: readyDeferred.resolve,
      rejectReady: readyDeferred.reject,
      isReadySettled: false,
      resolveClosed: closedDeferred.resolve,
      isClosedSettled: false,
    };

    return {
      datagrams,
      incomingBidirectionalStreams: bidiChannel.stream,
      incomingUnidirectionalStreams: uniChannel.stream,
      ready: readyDeferred.promise,
      closed: closedDeferred.promise,
      handle: this.#buildInternalHandle(state),
    };
  }

  #requestTransportEvent(operation: string): Promise<WebTransportEventRecord> {
    const pending = this.#pendingRequests.create();
    this.#channel.call(operation, {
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
    this.#channel.call(
      "close",
      compactPayload({
        transportId: this.#transportId,
        closeCode: closeInfo?.closeCode,
        reason: closeInfo?.reason,
      }),
    );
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
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- WebTransportBidirectionalStreamImpl is the polyfill backing WebTransportBidirectionalStream
    return new WebTransportBidirectionalStreamImpl(readable, writable);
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
    channel: Readonly<__TtunlovHostChannel>,
    transportId: number,
    maxDatagramSize: number,
    registerHandle: (transportId: number, handle: TransportInternalHandle) => void,
  ) => WebTransport;
  readonly dispatchEventsForBridge: (
    channel: Readonly<__TtunlovHostChannel>,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- deletes closed transport entries in place
    transportMap: Map<number, TransportInternalHandle>,
  ) => void;
} {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native host bindings passed by runtime bootstrap
  const native = nativeBindings as WebTransportNativeBindings;
  const clientChannel = $ttunlov_bind_host_channel(native, "web_webtransport", {
    defaultErrorName: "WebTransportError",
  });
  activeWebTransportClientChannel = clientChannel;

  Reflect.set(native, "__dispatch_web_webtransport_event", () => {
    dispatchWebTransportEventsForBridge(clientChannel, webTransportClientTransports);
  });

  $ttunlov_define_global(globalThis, "WebTransport", WebTransportImpl);
  $ttunlov_define_global(
    globalThis,
    "WebTransportBidirectionalStream",
    WebTransportBidirectionalStreamImpl,
  );
  $ttunlov_define_global(
    globalThis,
    "WebTransportDatagramDuplexStream",
    WebTransportDatagramDuplexStreamImpl,
  );
  $ttunlov_define_global(globalThis, "WebTransportError", WebTransportErrorImpl);
  $ttunlov_define_global(globalThis, "WebTransportReceiveStream", WebTransportReceiveStreamImpl);
  $ttunlov_define_global(globalThis, "WebTransportSendStream", WebTransportSendStreamImpl);

  return {
    attachServerTransport: (channel, transportId, maxDatagramSize, registerHandle) => {
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- WebTransportImpl is the polyfill backing WebTransport
      return new WebTransportImpl("", undefined, {
        token: WEBTRANSPORT_ATTACH_TOKEN,
        channel,
        transportId,
        maxDatagramSize,
        registerHandle,
      });
    },
    dispatchEventsForBridge: dispatchWebTransportEventsForBridge,
  };
}
