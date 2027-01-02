/**
 * Installs WebRTC data-connectivity globals (`RTCPeerConnection`, `RTCDataChannel`,
 * `RTCSessionDescription`, `RTCIceCandidate`, `RTCStatsReport`, `RTCDataChannelEvent`,
 * `RTCPeerConnectionIceEvent`, `RTCPeerConnectionIceErrorEvent`, `RTCError`, `RTCErrorEvent`)
 * backed by `__native.web_webrtc_call` and push wake callback `__dispatch_web_webrtc_event`.
 *
 * Returns a factory used by `ttunlov:net/webrtc` to attach server-side ICE-lite peers
 * reusing the exact same `RTCPeerConnection` and `RTCDataChannel` classes.
 *
 * @module ttunlov:web/webrtc
 * @internal
 */

import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { compactPayload, requireWebChannel } from "ttunlov:web/_internal/channels";

import type { PeerInternalHandle, WebRTCNativeBindings } from "./_webrtc/types.ts";
import { dispatchWebRTCEventsForBridge, RTCDataChannelImpl } from "./_webrtc/data-channel.ts";
import {
  RTCDataChannelEventImpl,
  RTCErrorEventImpl,
  RTCErrorImpl,
  RTCIceCandidateImpl,
  RTCPeerConnectionIceErrorEventImpl,
  RTCPeerConnectionIceEventImpl,
  RTCSessionDescriptionImpl,
  RTCStatsReportImpl,
} from "./_webrtc/types.ts";

const webRTCClientPeers = new Map<number, PeerInternalHandle>();
const WEBRTC_ATTACH_PEER_TOKEN = Symbol("ttunlov_rtc_attach");

let activeWebRTCClientChannel: __TtunlovHostChannel | null = null;

class RTCPeerConnectionImpl extends EventTarget {
  #bytesReceived = 0;
  #bytesSent = 0;
  #channel: __TtunlovHostChannel;
  #channels = new Map<number, RTCDataChannelImpl>();
  #localAddress = "";
  #localPort = 0;
  #messagesReceived = 0;
  #messagesSent = 0;
  #peerConfiguration: RTCConfiguration;
  #peerConnectionState: RTCPeerConnectionState = "new";
  #peerIceConnectionState: RTCIceConnectionState = "new";
  #peerIceGatheringState: RTCIceGatheringState = "new";
  #peerId: number;
  #peerLocalDescription: RTCSessionDescription | null = null;
  #peerRemoteDescription: RTCSessionDescription | null = null;
  #peerSignalingState: RTCSignalingState = "stable";
  #serverId: number | null;
  readonly canTrickleIceCandidates: boolean | null = true;
  onconnectionstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null = null;
  ondatachannel: ((this: RTCPeerConnection, ev: RTCDataChannelEvent) => unknown) | null = null;
  onicecandidate: ((this: RTCPeerConnection, ev: RTCPeerConnectionIceEvent) => unknown) | null =
    null;
  onicecandidateerror:
    | ((this: RTCPeerConnection, ev: RTCPeerConnectionIceErrorEvent) => unknown)
    | null = null;
  oniceconnectionstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null = null;
  onicegatheringstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null = null;
  onnegotiationneeded: ((this: RTCPeerConnection, ev: Event) => unknown) | null = null;
  onsignalingstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null = null;

  constructor(
    configuration?: RTCConfiguration,
    attachContext?: {
      readonly channel: Readonly<__TtunlovHostChannel>;
      readonly peerId: number;
      readonly serverId: number;
      readonly token: symbol;
      readonly registerHandle: (peerId: number, handle: PeerInternalHandle) => void;
    },
  ) {
    super();
    this.#peerConfiguration = configuration ?? {};
    if (attachContext !== undefined && attachContext.token === WEBRTC_ATTACH_PEER_TOKEN) {
      this.#channel = attachContext.channel;
      this.#serverId = attachContext.serverId;
      this.#peerId = attachContext.peerId;
      attachContext.registerHandle(this.#peerId, this.#createHandle());
      return;
    }
    this.#channel = requireWebChannel(activeWebRTCClientChannel, "WebRTC");
    this.#serverId = null;
    const created = this.#channel.call<{
      readonly localAddress?: string;
      readonly localPort?: number;
      readonly peerId: number;
    }>("create_peer", {});
    this.#peerId = created.peerId;
    this.#localAddress = created.localAddress ?? "";
    this.#localPort = created.localPort ?? 0;
    webRTCClientPeers.set(this.#peerId, this.#createHandle());
  }

  #createHandle(): PeerInternalHandle {
    return {
      onIceCandidate: (candidate, sdpMid, sdpMLineIndex) => {
        this.#handleIceCandidate(candidate, sdpMid, sdpMLineIndex);
      },
      onIceConnectionState: (state) => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- state string comes from host WebRTC bridge
        this.#peerIceConnectionState = state as RTCIceConnectionState;
        $ttunlov_dispatch_event(this, new Event("iceconnectionstatechange"));
      },
      onConnectionState: (state) => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- state string comes from host WebRTC bridge
        this.#peerConnectionState = state as RTCPeerConnectionState;
        $ttunlov_dispatch_event(this, new Event("connectionstatechange"));
      },
      onDataChannel: (channelId, label, ordered, protocol) => {
        this.#handleIncomingDataChannel(channelId, label, ordered, protocol);
      },
      onChannelOpen: (channelId) => {
        this.#channels.get(channelId)?.markOpen();
      },
      onChannelMessage: (channelId, isBinary, payload) => {
        this.#bytesReceived += isBinary
          ? Math.floor(payload.length / 2)
          : encodeUTF8Text(payload).byteLength;
        this.#messagesReceived += 1;
        this.#channels.get(channelId)?.markMessage(isBinary, payload);
      },
      onChannelClose: (channelId) => {
        this.#channels.get(channelId)?.markClosed();
      },
      onChannelError: (channelId, message) => {
        this.#channels.get(channelId)?.markError(message);
      },
    };
  }

  #handleIceCandidate(
    candidate: string | null,
    sdpMid: string | null,
    sdpMLineIndex: number | null,
  ): void {
    const iceCandidate =
      candidate === null
        ? null
        : new RTCIceCandidateImpl({
            candidate,
            sdpMid,
            sdpMLineIndex,
          });
    if (candidate === null) {
      this.#peerIceGatheringState = "complete";
      $ttunlov_dispatch_event(this, new Event("icegatheringstatechange"));
    } else if (this.#peerIceGatheringState === "new") {
      this.#peerIceGatheringState = "gathering";
      $ttunlov_dispatch_event(this, new Event("icegatheringstatechange"));
    }
    $ttunlov_dispatch_event(
      this,
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- RTCIceCandidateImpl is the polyfill backing RTCIceCandidate
      new RTCPeerConnectionIceEventImpl("icecandidate", { candidate: iceCandidate }),
    );
  }

  #handleIncomingDataChannel(
    channelId: number,
    label: string,
    ordered: boolean,
    protocol: string,
  ): void {
    let channel = this.#channels.get(channelId);
    if (channel === undefined) {
      channel = new RTCDataChannelImpl(
        this.#channel,
        this.#serverId,
        this.#peerId,
        channelId,
        label,
        ordered,
        protocol,
        null,
        null,
        false,
        (byteLength) => {
          this.#bytesSent += byteLength;
          this.#messagesSent += 1;
        },
      );
      this.#channels.set(channelId, channel);
    }
    $ttunlov_dispatch_event(
      this,
      new RTCDataChannelEventImpl("datachannel", {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- RTCDataChannelImpl is the polyfill backing RTCDataChannel
        channel: channel as unknown as RTCDataChannel,
      }),
    );
  }

  addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void> {
    return $ttunlov_run_async(() => {
      if (candidate === undefined || candidate === null || candidate.candidate === "") {
        return;
      }
      this.#channel.call("add_ice_candidate", {
        peerId: this.#peerId,
        candidate: candidate.candidate ?? "",
      });
    });
  }

  close(): void {
    if (this.#peerConnectionState === "closed") {
      return;
    }
    this.#peerConnectionState = "closed";
    this.#peerIceConnectionState = "closed";
    this.#peerSignalingState = "closed";
    if (this.#serverId === null) {
      webRTCClientPeers.delete(this.#peerId);
    }
    this.#channel.call(
      "close_peer",
      compactPayload({ peerId: this.#peerId, serverId: this.#serverId ?? undefined }),
    );
    this.#channels.forEach((channel) => {
      channel.markClosed();
    });
    $ttunlov_dispatch_event(this, new Event("connectionstatechange"));
    $ttunlov_dispatch_event(this, new Event("iceconnectionstatechange"));
  }

  get connectionState(): RTCPeerConnectionState {
    return this.#peerConnectionState;
  }

  createAnswer(): Promise<RTCSessionDescriptionInit> {
    return $ttunlov_run_async(() =>
      this.#channel.call<RTCSessionDescriptionInit>("create_answer", {
        peerId: this.#peerId,
      }),
    );
  }

  createDataChannel(label: string, dataChannelDict?: RTCDataChannelInit): RTCDataChannel {
    const payload = compactPayload({
      peerId: this.#peerId,
      label,
      ordered: dataChannelDict?.ordered,
      maxRetransmits: dataChannelDict?.maxRetransmits,
      maxPacketLifeTime: dataChannelDict?.maxPacketLifeTime,
      protocol: dataChannelDict?.protocol,
      id: dataChannelDict?.id,
    });
    const created = this.#channel.call<{
      readonly channelId: number;
      readonly maxPacketLifeTime: number | null;
      readonly maxRetransmits: number | null;
      readonly negotiated: boolean;
      readonly ordered: boolean;
      readonly protocol: string;
    }>("create_data_channel", payload);
    const channel = new RTCDataChannelImpl(
      this.#channel,
      this.#serverId,
      this.#peerId,
      created.channelId,
      label,
      created.ordered,
      created.protocol,
      created.maxRetransmits,
      created.maxPacketLifeTime,
      created.negotiated,
      (byteLength) => {
        this.#bytesSent += byteLength;
        this.#messagesSent += 1;
      },
    );
    this.#channels.set(created.channelId, channel);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- RTCDataChannelImpl is the polyfill backing RTCDataChannel
    return channel as unknown as RTCDataChannel;
  }

  createOffer(): Promise<RTCSessionDescriptionInit> {
    return $ttunlov_run_async(() =>
      this.#channel.call<RTCSessionDescriptionInit>("create_offer", {
        peerId: this.#peerId,
      }),
    );
  }

  get currentLocalDescription(): RTCSessionDescription | null {
    return this.#peerLocalDescription;
  }

  get currentRemoteDescription(): RTCSessionDescription | null {
    return this.#peerRemoteDescription;
  }

  getConfiguration(): RTCConfiguration {
    return this.#peerConfiguration;
  }

  getStats(): Promise<RTCStatsReport> {
    const report = new RTCStatsReportImpl();
    report.set("peer", {
      peerId: this.#peerId,
      connected: this.#peerConnectionState === "connected",
      iceConnectionState: this.#peerIceConnectionState,
      connectionState: this.#peerConnectionState,
      localAddress: this.#localAddress,
      localPort: this.#localPort,
      channelCount: this.#channels.size,
      bytesSent: this.#bytesSent,
      bytesReceived: this.#bytesReceived,
      messagesSent: this.#messagesSent,
      messagesReceived: this.#messagesReceived,
    });
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- RTCStatsReportImpl is the polyfill backing RTCStatsReport
    return Promise.resolve(report as unknown as RTCStatsReport);
  }

  get iceConnectionState(): RTCIceConnectionState {
    return this.#peerIceConnectionState;
  }

  get iceGatheringState(): RTCIceGatheringState {
    return this.#peerIceGatheringState;
  }

  get localDescription(): RTCSessionDescription | null {
    return this.#peerLocalDescription;
  }

  get pendingLocalDescription(): RTCSessionDescription | null {
    return null;
  }

  get pendingRemoteDescription(): RTCSessionDescription | null {
    return null;
  }

  get remoteDescription(): RTCSessionDescription | null {
    return this.#peerRemoteDescription;
  }

  restartIce(): void {
    // No-op for local host candidate gathering.
  }

  setConfiguration(configuration?: RTCConfiguration): void {
    this.#peerConfiguration = configuration ?? {};
  }

  async setLocalDescription(description?: RTCSessionDescriptionInit): Promise<void> {
    const resolved =
      description ??
      (this.#peerSignalingState === "have-remote-offer"
        ? await this.createAnswer()
        : await this.createOffer());
    this.#channel.call("set_local_description", {
      peerId: this.#peerId,
      type: resolved.type,
      sdp: resolved.sdp ?? "",
    });
    // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- RTCSessionDescriptionImpl is the polyfill backing RTCSessionDescription
    this.#peerLocalDescription = new RTCSessionDescriptionImpl(resolved);
    this.#peerSignalingState = resolved.type === "offer" ? "have-local-offer" : "stable";
    $ttunlov_dispatch_event(this, new Event("signalingstatechange"));
  }

  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    return $ttunlov_run_async(() => {
      this.#channel.call("set_remote_description", {
        peerId: this.#peerId,
        type: description.type,
        sdp: description.sdp ?? "",
      });
      // oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- RTCSessionDescriptionImpl is the polyfill backing RTCSessionDescription
      this.#peerRemoteDescription = new RTCSessionDescriptionImpl(description);
      this.#peerSignalingState = description.type === "offer" ? "have-remote-offer" : "stable";
      $ttunlov_dispatch_event(this, new Event("signalingstatechange"));
    });
  }

  get signalingState(): RTCSignalingState {
    return this.#peerSignalingState;
  }
}

/**
 * Installs WebRTC data-connectivity globals onto `globalThis` and returns
 * server-side peer attachment and event dispatch helpers.
 *
 * @param nativeBindings Native host bindings providing `web_webrtc_call` and `web_webrtc_binary_call`
 */
export function installWebRTC(nativeBindings: unknown): {
  readonly attachServerPeer: (
    channel: Readonly<__TtunlovHostChannel>,
    serverId: number,
    peerId: number,
    registerHandle: (peerId: number, handle: PeerInternalHandle) => void,
  ) => RTCPeerConnection;
  readonly dispatchEventsForBridge: (
    channel: Readonly<__TtunlovHostChannel>,
    peerMap: ReadonlyMap<number, PeerInternalHandle>,
  ) => void;
} {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native host bindings passed by runtime bootstrap
  const native = nativeBindings as WebRTCNativeBindings;
  const clientChannel = $ttunlov_bind_host_channel(native, "web_webrtc", {
    defaultErrorName: "OperationError",
  });
  activeWebRTCClientChannel = clientChannel;

  Reflect.set(native, "__dispatch_web_webrtc_event", () => {
    dispatchWebRTCEventsForBridge(clientChannel, webRTCClientPeers);
  });

  $ttunlov_define_global(globalThis, "RTCDataChannel", RTCDataChannelImpl);
  $ttunlov_define_global(globalThis, "RTCDataChannelEvent", RTCDataChannelEventImpl);
  $ttunlov_define_global(globalThis, "RTCError", RTCErrorImpl);
  $ttunlov_define_global(globalThis, "RTCErrorEvent", RTCErrorEventImpl);
  $ttunlov_define_global(globalThis, "RTCIceCandidate", RTCIceCandidateImpl);
  $ttunlov_define_global(globalThis, "RTCPeerConnection", RTCPeerConnectionImpl);
  $ttunlov_define_global(
    globalThis,
    "RTCPeerConnectionIceErrorEvent",
    RTCPeerConnectionIceErrorEventImpl,
  );
  $ttunlov_define_global(globalThis, "RTCPeerConnectionIceEvent", RTCPeerConnectionIceEventImpl);
  $ttunlov_define_global(globalThis, "RTCSessionDescription", RTCSessionDescriptionImpl);
  $ttunlov_define_global(globalThis, "RTCStatsReport", RTCStatsReportImpl);

  return {
    attachServerPeer: (channel, serverId, peerId, registerHandle) => {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- RTCPeerConnectionImpl is the polyfill backing RTCPeerConnection
      return new RTCPeerConnectionImpl(
        {},
        {
          token: WEBRTC_ATTACH_PEER_TOKEN,
          channel,
          serverId,
          peerId,
          registerHandle,
        },
      ) as unknown as RTCPeerConnection;
    },
    dispatchEventsForBridge: dispatchWebRTCEventsForBridge,
  };
}
