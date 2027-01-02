/* oxlint-disable max-lines */
/**
 * Serves multiplexed `RTCPeerConnection` WebRTC sessions over a single UDP port.
 *
 * @module ttunlov:net/webrtc
 */
import type { AsyncDisposable } from "ttunlov:shared/types";

interface NetWebRTCClosureBridge {
  attachServerPeer(
    channel: Readonly<__TtunlovHostChannel>,
    serverId: number,
    peerId: number,
    registerHandle: (peerId: number, handle: unknown) => void,
  ): RTCPeerConnection;
  call(operation: string, payloadJSON: string): string;
  callBinary(
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ): ArrayBuffer;
  dispatchEvents(
    channel: Readonly<__TtunlovHostChannel>,
    peerMap: ReadonlyMap<number, unknown>,
  ): void;
  setWake(handler: () => void): void;
}

declare const $ttunlov_net_webrtc_bridge: NetWebRTCClosureBridge;

/**
 * Rejected by `serve()` if binding the UDP port fails.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"RTCBindError"`.
 *
 * @example
 * ```ts
 * import { RTCBindError, serve } from "ttunlov:net/webrtc";
 *
 * await using first = await serve({
 *   hostname: "127.0.0.1",
 *   onPeer() {},
 * });
 *
 * try {
 *   await using second = await serve({
 *     hostname: "127.0.0.1",
 *     port: first.port,
 *     onPeer() {},
 *   });
 *   console.log(`Bound unexpectedly on ${second.port}`);
 * } catch (error: unknown) {
 *   if (error instanceof RTCBindError) {
 *     console.log(`Caught ${error.name} on port ${first.port}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class RTCBindError extends Error {
  /**
   * Creates a new `RTCBindError`.
   *
   * @param message Bind failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "RTCBindError";
  }
}

/**
 * Rejected by `RTCServer.acceptOffer()` if the `RTCSessionDescriptionInit` is not a valid `"offer"`
 * SDP payload.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause from `options.cause`.
 * - `message`: Diagnostic message.
 * - `name`: Always `"RTCSignalingError"`.
 *
 * @example
 * ```ts
 * import { RTCSignalingError, serve } from "ttunlov:net/webrtc";
 *
 * await using rtcServer = await serve({
 *   hostname: "127.0.0.1",
 *   onPeer() {},
 * });
 *
 * try {
 *   await rtcServer.acceptOffer({ type: "offer", sdp: "invalid-sdp" });
 * } catch (error: unknown) {
 *   if (error instanceof RTCSignalingError) {
 *     console.log(`Caught ${error.name}: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class RTCSignalingError extends Error {
  /**
   * Creates a new `RTCSignalingError`.
   *
   * @param message Signaling failure message. Defaults to `""`.
   * @param options Standard `ErrorOptions` (`{ cause }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "RTCSignalingError";
  }
}

/**
 * Callback invoked for each server-side `RTCPeerConnection` created by `RTCServer.acceptOffer()`.
 *
 * @param peer Standard Web `RTCPeerConnection` bound to the server's multiplexed UDP socket.
 *
 * @example
 * ```ts
 * import type { RTCPeerHandler } from "ttunlov:net/webrtc";
 * import { serve } from "ttunlov:net/webrtc";
 *
 * function handlePeer(peer: RTCPeerConnection): void {
 *   peer.addEventListener("datachannel", (event: RTCDataChannelEvent) => {
 *     const channel = event.channel;
 *     channel.addEventListener("message", (msg: MessageEvent<unknown>) => {
 *       if (typeof msg.data === "string") {
 *         channel.send(`ack:${msg.data}`);
 *       }
 *     });
 *   });
 * }
 *
 * const onPeer: RTCPeerHandler = handlePeer;
 *
 * await using rtcServer = await serve({ onPeer });
 * console.log(`RTC server listening on ${rtcServer.hostname}:${rtcServer.port}`);
 * ```
 */
export type RTCPeerHandler = (peer: RTCPeerConnection) => void | Promise<void>;

/**
 * Options for `serve()`.
 *
 * @example
 * ```ts
 * import type { RTCServeOptions } from "ttunlov:net/webrtc";
 * import { serve } from "ttunlov:net/webrtc";
 *
 * const options: RTCServeOptions = {
 *   hostname: "127.0.0.1",
 *   port: 0,
 *   onPeer(peer: RTCPeerConnection) {
 *     peer.addEventListener("datachannel", (event: RTCDataChannelEvent) => {
 *       event.channel.send("connected");
 *     });
 *   },
 * };
 *
 * await using rtcServer = await serve(options);
 * console.log(`WebRTC UDP endpoint on ${rtcServer.hostname}:${rtcServer.port}`);
 * ```
 */
export interface RTCServeOptions {
  /**
   * Bind IP or hostname for the multiplexed UDP socket.
   *
   * @default "127.0.0.1"
   */
  readonly hostname?: string;
  /** Callback receiving the server-side `RTCPeerConnection` when an offer is accepted. */
  readonly onPeer: RTCPeerHandler;
  /**
   * Bind UDP port (`0` for ephemeral).
   *
   * @default 0
   */
  readonly port?: number;
  /** Public IP advertised in ICE host candidates (for NAT/reverse proxies). */
  readonly publicIP?: string;
}

/**
 * Active WebRTC server from `serve()`. Keeps the event loop alive until `[Symbol.asyncDispose]()`
 * is awaited.
 *
 * Inherited properties and methods:
 * - `onPeer`: Handler from `options`.
 * - `publicIP`: Optional public IP from `options`.
 * - `[Symbol.asyncDispose]()`: Closes the UDP socket and ends active peer sessions.
 *
 * @example
 * ```ts
 * import type { RTCServer } from "ttunlov:net/webrtc";
 * import { serve } from "ttunlov:net/webrtc";
 *
 * await using rtcServer: RTCServer = await serve({
 *   hostname: "127.0.0.1",
 *   onPeer(peer: RTCPeerConnection) {
 *     console.log(`Peer signaling state: ${peer.signalingState}`);
 *   },
 * });
 * console.log(`RTC server bound to ${rtcServer.hostname}:${rtcServer.port}`);
 * ```
 */
export interface RTCServer extends Omit<RTCServeOptions, "hostname" | "port">, AsyncDisposable {
  /** Bound hostname or IP. */
  readonly hostname: string;
  /** Bound UDP port (never `0`). */
  readonly port: number;
  /**
   * Validates the SDP `"offer"`, creates a server-side `RTCPeerConnection` on the multiplexed
   * socket, invokes `onPeer(peer)`, and resolves to the SDP `"answer"`.
   *
   * @param offer Incoming SDP `"offer"` description.
   * @returns Resolves to the SDP `"answer"`.
   * @throws `RTCSignalingError` When `offer` is invalid.
   */
  readonly acceptOffer: (
    offer: Readonly<RTCSessionDescriptionInit>,
  ) => Promise<RTCSessionDescriptionInit>;
}

const webrtcChannel = $ttunlov_create_host_channel($ttunlov_net_webrtc_bridge, {
  defaultErrorName: "RTCBindError",
  errorConstructors: { RTCBindError, RTCSignalingError },
});
const serverPeers = new Map<number, unknown>();
const serverPeerIds = new Map<number, Set<number>>();

$ttunlov_net_webrtc_bridge.setWake(() => {
  $ttunlov_net_webrtc_bridge.dispatchEvents(webrtcChannel, serverPeers);
});

function acceptServerOffer(
  serverId: number,
  onPeer: RTCPeerHandler,
  offer: RTCSessionDescriptionInit,
): Promise<RTCSessionDescriptionInit> {
  try {
    if (offer.type !== "offer" || typeof offer.sdp !== "string" || offer.sdp.length === 0) {
      throw new RTCSignalingError("Expected a valid SDP offer");
    }
    const accepted = webrtcChannel.call<{
      readonly answer: RTCSessionDescriptionInit;
      readonly peerId: number;
    }>("accept_offer", { serverId, type: offer.type, sdp: offer.sdp });

    const peer = $ttunlov_net_webrtc_bridge.attachServerPeer(
      webrtcChannel,
      serverId,
      accepted.peerId,
      (peerId, handle) => {
        serverPeers.set(peerId, handle);
        let peerIdsForServer = serverPeerIds.get(serverId);
        if (peerIdsForServer === undefined) {
          peerIdsForServer = new Set<number>();
          serverPeerIds.set(serverId, peerIdsForServer);
        }
        peerIdsForServer.add(peerId);
      },
    );
    peer.addEventListener("connectionstatechange", () => {
      if (peer.connectionState === "closed") {
        serverPeers.delete(accepted.peerId);
        serverPeerIds.get(serverId)?.delete(accepted.peerId);
      }
    });
    void Promise.resolve(onPeer(peer));
    return Promise.resolve(accepted.answer);
  } catch (error: unknown) {
    return Promise.reject(
      error instanceof Error ? error : new Error("WebRTC offer failed", { cause: error }),
    );
  }
}

function closeRTCServer(serverId: number): void {
  const peerIdsForServer = serverPeerIds.get(serverId);
  if (peerIdsForServer !== undefined) {
    for (const peerId of peerIdsForServer) {
      serverPeers.delete(peerId);
    }
    serverPeerIds.delete(serverId);
  }
  webrtcChannel.call("close_server", { serverId });
}

function createRTCServerHandle(
  serverId: number,
  boundHostname: string,
  boundPort: number,
  options: RTCServeOptions,
): RTCServer {
  let isClosed = false;

  const baseServer: {
    readonly disposed: boolean;
    readonly hostname: string;
    readonly onPeer: RTCPeerHandler;
    readonly port: number;
    readonly publicIP?: string;
    readonly acceptOffer: (
      offer: Readonly<RTCSessionDescriptionInit>,
    ) => Promise<RTCSessionDescriptionInit>;
    [Symbol.asyncDispose](): Promise<void>;
  } = {
    get disposed(): boolean {
      return isClosed;
    },
    get hostname(): string {
      return boundHostname;
    },
    get port(): number {
      return boundPort;
    },
    onPeer: options.onPeer,
    acceptOffer(offer: RTCSessionDescriptionInit): Promise<RTCSessionDescriptionInit> {
      return acceptServerOffer(serverId, options.onPeer, offer);
    },
    [Symbol.asyncDispose](): Promise<void> {
      if (!isClosed) {
        isClosed = true;
        closeRTCServer(serverId);
      }
      return Promise.resolve();
    },
  };

  if (options.publicIP !== undefined) {
    Object.defineProperty(baseServer, "publicIP", {
      value: options.publicIP,
      enumerable: true,
      configurable: false,
    });
  }

  return baseServer;
}

/**
 * Binds a multiplexed ICE-lite WebRTC UDP endpoint on
 * `(options.hostname ?? "127.0.0.1", options.port ?? 0)` and resolves to an `RTCServer`.
 *
 * @param options Bind address, optional `publicIP`, and peer handler.
 * @returns Resolves to an active `RTCServer`.
 * @supports native
 * @throws `RTCBindError` When the UDP port cannot be bound.
 *
 * @example
 * ```ts
 * import { serve as serveHTTP } from "ttunlov:net/http";
 * import { RTCSignalingError, serve as serveRTC } from "ttunlov:net/webrtc";
 *
 * await using rtcServer = await serveRTC({
 *   hostname: "127.0.0.1",
 *   onPeer(peer: RTCPeerConnection) {
 *     peer.addEventListener("datachannel", (event: RTCDataChannelEvent) => {
 *       const channel = event.channel;
 *       channel.addEventListener("message", (msg: MessageEvent<unknown>) => {
 *         if (typeof msg.data === "string") {
 *           channel.send(`ack:${msg.data}`);
 *         }
 *       });
 *     });
 *   },
 * });
 *
 * await using signaling = await serveHTTP({
 *   hostname: "127.0.0.1",
 *   async onRequest(request: Request): Promise<Response> {
 *     const url = new URL(request.url);
 *     if (request.method === "POST" && url.pathname === "/sdp") {
 *       try {
 *         const offer = (await request.json()) as RTCSessionDescriptionInit;
 *         const answer = await rtcServer.acceptOffer(offer);
 *         return Response.json(answer);
 *       } catch (error: unknown) {
 *         if (error instanceof RTCSignalingError) {
 *           return new Response(error.message, { status: 400 });
 *         }
 *         throw error;
 *       }
 *     }
 *     return new Response("Not Found", { status: 404 });
 *   },
 * });
 *
 * console.log(
 *   `RTC UDP port=${rtcServer.port}, signaling=http://${signaling.hostname}:${signaling.port}/sdp`,
 * );
 * ```
 */
export function serve(options: RTCServeOptions): Promise<RTCServer> {
  try {
    const payload: Record<string, unknown> = {
      hostname: options.hostname ?? "127.0.0.1",
      port: options.port ?? 0,
    };
    if (options.publicIP !== undefined) {
      payload["publicIP"] = options.publicIP;
    }

    const served = webrtcChannel.call<{
      readonly hostname: string;
      readonly port: number;
      readonly serverId: number;
    }>("serve", payload);

    return Promise.resolve(
      createRTCServerHandle(served.serverId, served.hostname, served.port, options),
    );
  } catch (error: unknown) {
    return Promise.reject(
      error instanceof Error ? error : new Error("WebRTC serve failed", { cause: error }),
    );
  }
}
