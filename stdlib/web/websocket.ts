/* oxlint-disable max-lines */
/**
 * Installs `WebSocket` and `WebSocketStream` globals backed by
 * `__native.web_websocket_call` and push wake callback `__dispatch_web_websocket_event`.
 *
 * Returns a factory used by `ttunlov:net/websocket` to wrap server-upgraded sockets
 * using the exact same `WebSocket` implementation and event semantics.
 *
 * @module ttunlov:web/websocket
 * @internal
 */

import { encodeBytes } from "ttunlov:encoding/base64";
import { decodeBytes } from "ttunlov:encoding/hex";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { parseNetworkURL } from "ttunlov:platform/url";
import {
  compactPayload,
  drainChannelEvents,
  requireWebChannel,
} from "ttunlov:web/_internal/channels";
import { decodeBinaryMessage, sendMessagePayload } from "ttunlov:web/_internal/messages";
import { safeCloseController } from "ttunlov:web/_internal/streams";

interface WebSocketEventRecord {
  readonly code?: number;
  readonly extensions?: string;
  readonly hex?: string;
  readonly httpVersion?: string;
  readonly message?: string;
  readonly messageType?: string;
  readonly protocol?: string;
  readonly reason?: string;
  readonly socketId: number;
  readonly text?: string;
  readonly type: string;
  readonly wasClean?: boolean;
}

interface WebSocketInternalHandle {
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- callback receives newly decoded Uint8Array
  readonly onBinaryMessage: (bytes: Uint8Array) => void;
  readonly onClose: (code: number, reason: string, wasClean: boolean) => void;
  readonly onError: (message: string) => void;
  readonly onOpen: (protocol: string, extensions: string) => void;
  readonly onTextMessage: (text: string) => void;
}

type WebSocketNativeBindings = {
  __dispatch_web_websocket_event?: () => void;
  crypto_random_binary_call?: (
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ) => ArrayBuffer;
  crypto_random_call?: (operation: string, payloadJSON: string) => string;
  web_websocket_binary_call?: (
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ) => ArrayBuffer;
  web_websocket_call?: (operation: string, payloadJSON: string) => string;
};

type AttachedWebSocketFactory = (
  url: string,
  protocol: string,
  channel: Readonly<__TtunlovHostChannel>,
  socketId: number,
  registerHandle: (socketId: number, handle: WebSocketInternalHandle) => void,
) => WebSocket;

const webSocketClientSockets = new Map<number, WebSocketInternalHandle>();
const WEBSOCKET_ATTACH_TOKEN = Symbol("ttunlov_ws_attach");

let activeWebSocketClientChannel: __TtunlovHostChannel | null = null;
let activeCryptoRandomChannel: __TtunlovHostChannel | null = null;

interface ParsedWebSocketUrl {
  readonly authority: string;
  readonly host: string;
  readonly href: string;
  readonly httpUri: string;
  readonly isTls: boolean;
  readonly pathAndQuery: string;
  readonly port: number;
}

function parseWebSocketUrl(rawUrl: string | URL): ParsedWebSocketUrl {
  const parsed = parseNetworkURL(rawUrl, {
    allowedProtocols: ["ws:", "wss:"],
    createError: (message) => new DOMException(message, "SyntaxError"),
    rejectHash: true,
    requireHost: true,
    secureProtocols: ["wss:"],
  });
  const httpScheme = parsed.isSecure ? "https" : "http";
  return {
    href: parsed.href,
    host: parsed.hostname,
    port: parsed.port,
    isTls: parsed.isSecure,
    pathAndQuery: parsed.pathAndQuery,
    authority: parsed.hostHeader,
    httpUri: `${httpScheme}://${parsed.hostHeader}${parsed.pathAndQuery}`,
  };
}

function generateSecWebSocketKey(): string {
  const randomChannel = requireWebChannel(activeCryptoRandomChannel, "WebSocket");
  const nonceBytes = randomChannel.callBinary("get_random_values", { length: 16 });
  return encodeBytes(nonceBytes);
}

function normalizeWebSocketProtocols(protocols: string | readonly string[] | undefined): string[] {
  if (protocols === undefined) {
    return [];
  }
  const list = typeof protocols === "string" ? [protocols] : Array.from(protocols);
  const seen = new Set<string>();
  for (let index = 0; index < list.length; index += 1) {
    const protocol = list[index];
    if (protocol === undefined || protocol.length === 0 || protocol.includes(" ")) {
      throw new DOMException("Invalid WebSocket subprotocol", "SyntaxError");
    }
    if (seen.has(protocol)) {
      throw new DOMException("Duplicate WebSocket subprotocol", "SyntaxError");
    }
    seen.add(protocol);
  }
  return list;
}

function validateWebSocketCloseArguments(
  code: number | undefined,
  reason: string | undefined,
): void {
  if (code !== undefined && code !== 1000 && (code < 3000 || code > 4999)) {
    throw new DOMException(
      "The close code must be either 1000, or between 3000 and 4999",
      "InvalidAccessError",
    );
  }
  if (reason !== undefined) {
    const encodedLength = encodeUTF8Text(reason).byteLength;
    if (encodedLength > 123) {
      throw new DOMException(
        "The close reason must not be greater than 123 UTF-8 bytes",
        "SyntaxError",
      );
    }
  }
}

function dispatchWebSocketEventsForBridge(
  channel: Readonly<__TtunlovHostChannel>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- deletes closed socket entries in place
  socketMap: Map<number, WebSocketInternalHandle>,
): void {
  drainChannelEvents<WebSocketEventRecord>(channel, (eventRecord) => {
    const handle = socketMap.get(eventRecord.socketId);
    if (handle === undefined) {
      return;
    }
    if (eventRecord.type === "open") {
      handle.onOpen(eventRecord.protocol ?? "", eventRecord.extensions ?? "");
    } else if (eventRecord.type === "message") {
      if (eventRecord.messageType === "binary") {
        handle.onBinaryMessage(decodeBytes(eventRecord.hex ?? ""));
      } else {
        handle.onTextMessage(eventRecord.text ?? "");
      }
    } else if (eventRecord.type === "close") {
      socketMap.delete(eventRecord.socketId);
      handle.onClose(
        eventRecord.code ?? 1005,
        eventRecord.reason ?? "",
        eventRecord.wasClean === true,
      );
    } else if (eventRecord.type === "error") {
      handle.onError(eventRecord.message ?? "WebSocket error");
    }
  });
}

class WebSocketImpl extends EventTarget {
  static readonly CLOSED = 3;
  static readonly CLOSING = 2;
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;

  #channel: __TtunlovHostChannel;
  #queuedBufferedAmount = 0;
  #selectedExtensions = "";
  #selectedProtocol = "";
  #socketId: number;
  #socketReadyState = 0;
  #socketUrl: string;
  binaryType: BinaryType = "blob";
  onclose: ((this: WebSocket, ev: CloseEvent) => unknown) | null = null;
  onerror: ((this: WebSocket, ev: Event) => unknown) | null = null;
  onmessage: ((this: WebSocket, ev: MessageEvent) => unknown) | null = null;
  onopen: ((this: WebSocket, ev: Event) => unknown) | null = null;

  constructor(
    url: string | URL,
    protocols?: string | readonly string[],
    attachContext?: {
      readonly channel: Readonly<__TtunlovHostChannel>;
      readonly protocol: string;
      readonly socketId: number;
      readonly token: symbol;
      readonly registerHandle: (socketId: number, handle: WebSocketInternalHandle) => void;
    },
  ) {
    super();
    if (attachContext !== undefined && attachContext.token === WEBSOCKET_ATTACH_TOKEN) {
      this.#socketUrl = typeof url === "string" ? url : url.href;
      this.#selectedProtocol = attachContext.protocol;
      this.#channel = attachContext.channel;
      this.#socketId = attachContext.socketId;
      attachContext.registerHandle(this.#socketId, this.#createHandle());
      return;
    }
    const parsedUrl = parseWebSocketUrl(url);
    this.#socketUrl = parsedUrl.href;
    const protocolList = normalizeWebSocketProtocols(protocols);
    this.#channel = requireWebChannel(activeWebSocketClientChannel, "WebSocket");
    const connected = this.#channel.call<{ readonly socketId: number }>("connect", {
      host: parsedUrl.host,
      port: parsedUrl.port,
      isTls: parsedUrl.isTls,
      pathAndQuery: parsedUrl.pathAndQuery,
      authority: parsedUrl.authority,
      httpUri: parsedUrl.httpUri,
      secWebSocketKey: generateSecWebSocketKey(),
      protocols: protocolList,
    });
    this.#socketId = connected.socketId;
    webSocketClientSockets.set(this.#socketId, this.#createHandle());
  }

  #createHandle(): WebSocketInternalHandle {
    return {
      onOpen: (protocol: string, extensions: string) => {
        if (this.#socketReadyState !== 0) {
          return;
        }
        this.#socketReadyState = 1;
        this.#selectedProtocol = protocol;
        this.#selectedExtensions = extensions;
        $ttunlov_dispatch_event(this, new Event("open"));
      },
      onTextMessage: (text: string) => {
        $ttunlov_dispatch_event(this, new MessageEvent("message", { data: text }));
      },
      // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- callback receives newly decoded Uint8Array
      onBinaryMessage: (bytes: Uint8Array) => {
        const payload = decodeBinaryMessage(bytes, this.binaryType);
        $ttunlov_dispatch_event(this, new MessageEvent("message", { data: payload }));
      },
      onClose: (code: number, reason: string, wasClean: boolean) => {
        if (this.#socketReadyState === 3) {
          return;
        }
        this.#socketReadyState = 3;
        $ttunlov_dispatch_event(this, new CloseEvent("close", { code, reason, wasClean }));
      },
      onError: () => {
        $ttunlov_dispatch_event(this, new Event("error"));
      },
    };
  }

  get bufferedAmount(): number {
    return this.#queuedBufferedAmount;
  }

  close(code?: number, reason?: string): void {
    validateWebSocketCloseArguments(code, reason);
    if (this.#socketReadyState >= 2) {
      return;
    }
    this.#socketReadyState = 2;
    this.#channel.call("close", compactPayload({ socketId: this.#socketId, code, reason }));
  }

  get extensions(): string {
    return this.#selectedExtensions;
  }

  get protocol(): string {
    return this.#selectedProtocol;
  }

  get readyState(): number {
    return this.#socketReadyState;
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    if (this.#socketReadyState === 0) {
      throw new DOMException("WebSocket is still in CONNECTING state", "InvalidStateError");
    }
    if (this.#socketReadyState >= 2) {
      return;
    }
    sendMessagePayload(data, {
      sendText: (text) => {
        this.#channel.call("send_text", {
          socketId: this.#socketId,
          text,
        });
      },
      sendBinary: (bytes) => {
        this.#channel.callBinary("send_binary", { socketId: this.#socketId }, bytes);
      },
      isOpen: () => this.#socketReadyState === 1,
    });
  }

  get url(): string {
    return this.#socketUrl;
  }
}

class WebSocketStreamImpl {
  #detachAbortListener: (() => void) | null = null;
  #socket: WebSocketImpl;
  readonly closed: Promise<WebSocketCloseInfo>;
  readonly opened: Promise<WebSocketOpenInfo>;
  readonly url: string;

  constructor(url: string | URL, options?: WebSocketStreamOptions) {
    this.url = parseWebSocketUrl(url).href;
    const protocolList =
      options?.protocols === undefined ? undefined : Array.from(options.protocols);
    this.#socket = new WebSocketImpl(this.url, protocolList);
    this.#socket.binaryType = "arraybuffer";

    const lifecycle = this.#initializeStreams();
    this.opened = lifecycle.opened;
    this.closed = lifecycle.closed;
    this.#attachAbortSignal(options?.signal);
  }

  #attachAbortSignal(signal: AbortSignal | undefined): void {
    if (signal === undefined) {
      return;
    }
    if (signal.aborted) {
      this.close({ closeCode: 1000, reason: "Aborted" });
      return;
    }
    const onAbort = (): void => {
      this.#detachAbortListener = null;
      this.close({ closeCode: 1000, reason: "Aborted" });
    };
    signal.addEventListener("abort", onAbort, { once: true });
    this.#detachAbortListener = (): void => {
      signal.removeEventListener("abort", onAbort);
      this.#detachAbortListener = null;
    };
  }

  #attachMessageListener(
    getController: () => ReadableStreamDefaultController<Uint8Array | string> | null,
  ): void {
    this.#socket.addEventListener("message", (event: Event) => {
      const controller = getController();
      if (controller === null) {
        return;
      }
      if (!(event instanceof MessageEvent)) {
        return;
      }
      if (typeof event.data === "string") {
        controller.enqueue(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        controller.enqueue(new Uint8Array(event.data));
      }
    });
  }

  #createClosedPromise(
    getController: () => ReadableStreamDefaultController<Uint8Array | string> | null,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates settledState.isSettled in place
    settledState: { isSettled: boolean },
  ): Promise<WebSocketCloseInfo> {
    return new Promise<WebSocketCloseInfo>((resolve, reject) => {
      this.#socket.addEventListener("close", (event: Event) => {
        if (!(event instanceof CloseEvent)) {
          return;
        }
        this.#detachAbortListener?.();
        safeCloseController(getController());
        if (!settledState.isSettled) {
          settledState.isSettled = true;
          reject(new DOMException("WebSocket closed before opening", "NetworkError"));
          return;
        }
        resolve({
          closeCode: event.code,
          reason: event.reason,
        });
      });
    });
  }

  #createOpenedPromise(
    readable: ReadableStream<Uint8Array | string>,
    writable: WritableStream<Uint8Array | string>,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates settledState.isSettled in place
    settledState: { isSettled: boolean },
  ): Promise<WebSocketOpenInfo> {
    return new Promise<WebSocketOpenInfo>((resolve, reject) => {
      this.#socket.addEventListener("open", () => {
        settledState.isSettled = true;
        resolve({
          readable,
          writable,
          protocol: this.#socket.protocol,
          extensions: this.#socket.extensions,
        });
      });
      this.#socket.addEventListener("error", () => {
        if (!settledState.isSettled) {
          settledState.isSettled = true;
          reject(new DOMException("WebSocket connection failed", "NetworkError"));
        }
      });
    });
  }

  #initializeStreams(): {
    readonly closed: Promise<WebSocketCloseInfo>;
    readonly opened: Promise<WebSocketOpenInfo>;
  } {
    let readableController: ReadableStreamDefaultController<Uint8Array | string> | null = null;
    const readable = new ReadableStream<Uint8Array | string>({
      start: (controller) => {
        readableController = controller;
      },
      cancel: () => {
        this.close();
      },
    });
    const writable = new WritableStream<Uint8Array | string>({
      write: (chunk) => {
        this.#socket.send(chunk);
      },
      close: () => {
        this.close();
      },
      abort: () => {
        this.close();
      },
    });

    const settledState = { isSettled: false };
    const opened = this.#createOpenedPromise(readable, writable, settledState);
    const closed = this.#createClosedPromise(() => readableController, settledState);
    this.#attachMessageListener(() => readableController);
    return { opened, closed };
  }

  close(closeInfo?: WebSocketCloseInfo): void {
    this.#socket.close(closeInfo?.closeCode, closeInfo?.reason);
  }
}

/**
 * Installs `WebSocket` and `WebSocketStream` onto `globalThis` and returns
 * server-socket attachment and event dispatch helpers.
 *
 * @param nativeBindings Native host bindings providing `web_websocket_call` and `web_websocket_binary_call`
 */
export function installWebSocket(nativeBindings: unknown): {
  readonly attachServerSocket: AttachedWebSocketFactory;
  readonly dispatchEventsForBridge: (
    channel: Readonly<__TtunlovHostChannel>,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- deletes closed socket entries in place
    socketMap: Map<number, WebSocketInternalHandle>,
  ) => void;
} {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native host bindings passed by runtime bootstrap
  const native = nativeBindings as WebSocketNativeBindings;
  const clientChannel = $ttunlov_bind_host_channel(native, "web_websocket", {
    defaultErrorName: "DOMException",
  });
  activeWebSocketClientChannel = clientChannel;
  activeCryptoRandomChannel = $ttunlov_bind_host_channel(native, "crypto_random", {
    defaultErrorName: "DOMException",
  });

  Reflect.set(native, "__dispatch_web_websocket_event", () => {
    dispatchWebSocketEventsForBridge(clientChannel, webSocketClientSockets);
  });

  $ttunlov_define_global(globalThis, "WebSocket", WebSocketImpl);
  $ttunlov_define_global(globalThis, "WebSocketStream", WebSocketStreamImpl);

  return {
    attachServerSocket: (url, protocol, channel, socketId, registerHandle): WebSocket => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WebSocketImpl is the polyfill backing WebSocket
      return new WebSocketImpl(url, undefined, {
        token: WEBSOCKET_ATTACH_TOKEN,
        protocol,
        channel,
        socketId,
        registerHandle,
      }) as unknown as WebSocket;
    },
    dispatchEventsForBridge: dispatchWebSocketEventsForBridge,
  };
}
