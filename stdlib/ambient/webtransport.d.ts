/// <reference path="./core.d.ts" />
/// <reference path="./streams.d.ts" />

/**
 * Multiplexed HTTP/3 over QUIC `WebTransport` client supporting streams, unreliable datagrams, and `serverCertificateHashes`.
 *
 * @module globalThis/webtransport
 * @category Globals
 */

/** Congestion control preference for a `WebTransport` session. */
type WebTransportCongestionControl = "default" | "throughput" | "low-latency";
/** Origin of a `WebTransportError` (`"stream"` or `"session"`). */
type WebTransportErrorSource = "stream" | "session";

/** Application error code and reason for `WebTransport.prototype.close()`. */
interface WebTransportCloseInfo {
  /** Application-defined close code. */
  readonly closeCode?: number;
  /** Human-readable close reason. */
  readonly reason?: string;
}

/** Options (`source`, `streamErrorCode`) for `new WebTransportError()`. */
interface WebTransportErrorOptions {
  /** Error origin (`"stream"` or `"session"`). */
  readonly source?: WebTransportErrorSource;
  /** Application-level QUIC stream error code, if any. */
  readonly streamErrorCode?: number | null;
}

/**
 * Certificate hash (for example `{ algorithm: "sha-256", value: digestBytes }`)
 * used in `WebTransportOptions.serverCertificateHashes`.
 */
interface WebTransportHash {
  /** Digest algorithm name (e.g., `"sha-256"`). */
  readonly algorithm?: string;
  /** Raw certificate digest bytes. */
  readonly value?: BufferSource;
}

/** Session options for `new WebTransport()`. */
interface WebTransportOptions {
  /** Whether the session may share an underlying QUIC connection with other sessions. */
  readonly allowPooling?: boolean;
  /** Congestion control preference for the session. */
  readonly congestionControl?: WebTransportCongestionControl;
  /** When `true`, requires unreliable datagram support to establish the session. */
  readonly requireUnreliable?: boolean;
  /** SHA-256 certificate hashes accepted for self-signed server certificates. */
  readonly serverCertificateHashes?: readonly WebTransportHash[];
}

/** Stream creation options for `createBidirectionalStream()` and `createUnidirectionalStream()`. */
interface WebTransportSendStreamOptions {
  /** Relative scheduling priority for the outbound stream (higher values are prioritized). */
  readonly sendOrder?: number;
}

/**
 * HTTP/3 QUIC transport session supporting multiplexed streams and unreliable datagrams.
 *
 * @example
 * ```ts
 * const transport = new WebTransport("https://127.0.0.1:8443/wt");
 * await transport.ready;
 *
 * // 1. Send and receive an unreliable datagram
 * const dgWriter = transport.datagrams.writable.getWriter();
 * await dgWriter.write(new TextEncoder().encode("ping"));
 * dgWriter.releaseLock();
 *
 * const dgReader = transport.datagrams.readable.getReader();
 * const dgResult = await dgReader.read();
 * if (!dgResult.done) {
 *   console.log(`Datagram reply: ${new TextDecoder().decode(dgResult.value)}`);
 * }
 * dgReader.releaseLock();
 *
 * // 2. Open a bidirectional stream
 * const bi = await transport.createBidirectionalStream({ sendOrder: 1 });
 * const writer = bi.writable.getWriter();
 * await writer.write(new TextEncoder().encode("hello webtransport"));
 * await writer.close();
 *
 * const reader = bi.readable.getReader();
 * while (true) {
 *   const { value, done } = await reader.read();
 *   if (done) {
 *     break;
 *   }
 *   console.log(`Stream chunk: ${new TextDecoder().decode(value)}`);
 * }
 * reader.releaseLock();
 *
 * transport.close({ closeCode: 0, reason: "done" });
 * await transport.closed;
 * ```
 */
declare class WebTransport {
  /** Resolves when the session closes cleanly or rejects with `WebTransportError` on failure. */
  readonly closed: Promise<WebTransportCloseInfo>;
  /** Active congestion control mode. */
  readonly congestionControl: WebTransportCongestionControl;
  /** Duplex unreliable datagram interface. */
  readonly datagrams: WebTransportDatagramDuplexStream;
  /** Stream of peer-initiated bidirectional streams. */
  readonly incomingBidirectionalStreams: ReadableStream<WebTransportBidirectionalStream>;
  /** Stream of peer-initiated unidirectional receive streams. */
  readonly incomingUnidirectionalStreams: ReadableStream<WebTransportReceiveStream>;
  /** Resolves once the HTTP/3 WebTransport handshake succeeds, or rejects if connection setup fails. */
  readonly ready: Promise<void>;

  /**
   * Creates a new `WebTransport` session to `url`.
   *
   * @param url `https://` endpoint URL.
   * @param options Session configuration, including `serverCertificateHashes` for self-signed certificates.
   * @throws `DOMException` When `url` is invalid or not `https:` (`"SyntaxError"`).
   */
  constructor(url: string | URL, options?: WebTransportOptions);

  /**
   * Closes the WebTransport session with an optional `{ closeCode, reason }`.
   *
   * @param closeInfo Optional application error code and reason.
   */
  close(closeInfo?: WebTransportCloseInfo): void;
  /**
   * Opens a new client-initiated bidirectional stream.
   *
   * @param options Optional stream priority options.
   * @returns Promise resolving to the new `WebTransportBidirectionalStream`.
   */
  createBidirectionalStream(
    options?: WebTransportSendStreamOptions,
  ): Promise<WebTransportBidirectionalStream>;
  /**
   * Opens a new client-initiated unidirectional send stream.
   *
   * @param options Optional stream priority options.
   * @returns Promise resolving to the new `WebTransportSendStream`.
   */
  createUnidirectionalStream(
    options?: WebTransportSendStreamOptions,
  ): Promise<WebTransportSendStream>;
}

/**
 * Pair of a `WebTransportReceiveStream` and a `WebTransportSendStream` sharing a single
 * QUIC bidirectional stream.
 */
declare class WebTransportBidirectionalStream {
  /** Inbound byte stream. */
  readonly readable: WebTransportReceiveStream;
  /** Outbound byte stream. */
  readonly writable: WebTransportSendStream;
}

/** Provides unreliable, unordered QUIC datagram I/O for a `WebTransport` session. */
declare class WebTransportDatagramDuplexStream {
  /** Maximum queued incoming datagrams. */
  incomingHighWaterMark: number;
  /** Maximum lifetime in milliseconds for queued incoming datagrams. */
  incomingMaxAge: number | null;
  /** Maximum payload size in bytes for a single datagram. */
  readonly maxDatagramSize: number;
  /** Maximum queued outgoing datagrams. */
  outgoingHighWaterMark: number;
  /** Maximum lifetime in milliseconds for queued outgoing datagrams. */
  outgoingMaxAge: number | null;
  /** Incoming datagram stream. */
  readonly readable: ReadableStream<Uint8Array>;
  /** Outgoing datagram stream. */
  readonly writable: WritableStream<Uint8Array>;
}

/** `DOMException` subclass representing a WebTransport session or stream error. */
declare class WebTransportError extends DOMException {
  /** Error origin (`"stream"` or `"session"`). */
  readonly source: WebTransportErrorSource;
  /** Application-level QUIC stream error code, if any. */
  readonly streamErrorCode: number | null;

  /**
   * Creates a new `WebTransportError`.
   *
   * @param message Optional error message.
   * @param options Optional `{ source, streamErrorCode }`.
   */
  constructor(message?: string, options?: WebTransportErrorOptions);
}

/** `ReadableStream<Uint8Array>` subclass representing an inbound WebTransport byte stream. */
declare class WebTransportReceiveStream extends ReadableStream<Uint8Array> {}

/** `WritableStream<Uint8Array>` subclass representing an outbound WebTransport byte stream. */
declare class WebTransportSendStream extends WritableStream<Uint8Array> {
  /** Relative scheduling priority for this stream (higher values are prioritized). */
  sendOrder: number;
}
