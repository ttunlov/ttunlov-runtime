/// <reference path="./core.d.ts" />

/**
 * Peer-to-peer WebRTC data connectivity via `RTCPeerConnection`, `RTCDataChannel`, ICE, DTLS, and SCTP.
 *
 * @module globalThis/webrtc
 * @category Globals
 */

/** Lifecycle state of an `RTCDataChannel`. */
type RTCDataChannelState = "connecting" | "open" | "closing" | "closed";
/** Specific WebRTC DTLS, SCTP, SDP, or hardware encoder error detail identifier. */
type RTCErrorDetailType =
  | "data-channel-failure"
  | "dtls-failure"
  | "fingerprint-failure"
  | "sctp-failure"
  | "sdp-syntax-error"
  | "hardware-encoder-not-available"
  | "hardware-encoder-error";
/** ICE connection state union. */
type RTCIceConnectionState =
  | "new"
  | "checking"
  | "connected"
  | "completed"
  | "failed"
  | "disconnected"
  | "closed";
/** ICE candidate gathering state union. */
type RTCIceGatheringState = "new" | "gathering" | "complete";
/** Overall `RTCPeerConnection` state union. */
type RTCPeerConnectionState =
  | "new"
  | "connecting"
  | "connected"
  | "disconnected"
  | "failed"
  | "closed";
/** SDP session description type union. */
type RTCSdpType = "offer" | "pranswer" | "answer" | "rollback";
/** SDP offer/answer signaling state union. */
type RTCSignalingState =
  | "stable"
  | "have-local-offer"
  | "have-remote-offer"
  | "have-local-pranswer"
  | "have-remote-pranswer"
  | "closed";

/** STUN/TURN server entry inside `RTCConfiguration.iceServers`. */
interface RTCIceServer {
  /** Credential for TURN server authentication. */
  readonly credential?: string;
  /** STUN or TURN server URL or list of URLs. */
  readonly urls: string | readonly string[];
  /** Username for TURN server authentication. */
  readonly username?: string;
}

/** Configuration options for `new RTCPeerConnection()`. */
interface RTCConfiguration {
  /** Media bundling policy (`"balanced"`, `"max-compat"`, or `"max-bundle"`). */
  readonly bundlePolicy?: "balanced" | "max-compat" | "max-bundle";
  /** Number of prefetched ICE candidates to maintain in the pool. */
  readonly iceCandidatePoolSize?: number;
  /** STUN/TURN servers used for ICE candidate gathering and NAT traversal. */
  readonly iceServers?: readonly RTCIceServer[];
  /** ICE transport policy (`"all"` or `"relay"`). */
  readonly iceTransportPolicy?: "all" | "relay";
}

/** Options for `RTCPeerConnection.prototype.createDataChannel()`. */
interface RTCDataChannelInit {
  /** Explicit SCTP stream ID when `negotiated` is `true`. */
  readonly id?: number;
  /** Maximum retransmission window in milliseconds. */
  readonly maxPacketLifeTime?: number;
  /** Maximum number of retransmission attempts. */
  readonly maxRetransmits?: number;
  /** Whether the channel is negotiated out-of-band by the application. */
  readonly negotiated?: boolean;
  /** Whether message delivery order is guaranteed (defaults to `true`). */
  readonly ordered?: boolean;
  /** Application-defined sub-protocol name. */
  readonly protocol?: string;
}

/** Serialized ICE candidate for `new RTCIceCandidate()` and `addIceCandidate()`. */
interface RTCIceCandidateInit {
  /** SDP `candidate` attribute string. */
  readonly candidate?: string;
  /** Zero-based index of the media description in the SDP. */
  readonly sdpMLineIndex?: number | null;
  /** Media stream identification tag (`mid`). */
  readonly sdpMid?: string | null;
  /** ICE username fragment (`ufrag`). */
  readonly usernameFragment?: string | null;
}

/** Serialized SDP description for `setLocalDescription()` and `setRemoteDescription()`. */
interface RTCSessionDescriptionInit {
  /** SDP payload string. */
  readonly sdp?: string;
  /** Session description type (`"offer"`, `"pranswer"`, `"answer"`, or `"rollback"`). */
  readonly type: RTCSdpType;
}

/** Init options for `new RTCDataChannelEvent()`. */
interface RTCDataChannelEventInit extends EventInit {
  /** The newly created `RTCDataChannel`. */
  readonly channel: RTCDataChannel;
}

/** Init options for `new RTCError()`. */
interface RTCErrorInit {
  /** Specific WebRTC failure category. */
  readonly errorDetail: RTCErrorDetailType;
  /** Received DTLS alert code, if applicable. */
  readonly receivedAlert?: number;
  /** SCTP cause code, if applicable. */
  readonly sctpCauseCode?: number;
  /** 1-based SDP line number for syntax errors, if applicable. */
  readonly sdpLineNumber?: number;
  /** Sent DTLS alert code, if applicable. */
  readonly sentAlert?: number;
}

/** Init options for `new RTCErrorEvent()`. */
interface RTCErrorEventInit extends EventInit {
  /** The associated `RTCError`. */
  readonly error: RTCError;
}

/** Init options for `new RTCPeerConnectionIceEvent()`. */
interface RTCPeerConnectionIceEventInit extends EventInit {
  /** Discovered ICE candidate, or `null` when gathering is complete. */
  readonly candidate?: RTCIceCandidate | null;
  /** STUN/TURN URL used to gather the candidate. */
  readonly url?: string | null;
}

/** Init options for `new RTCPeerConnectionIceErrorEvent()`. */
interface RTCPeerConnectionIceErrorEventInit extends EventInit {
  /** Local IP address used to communicate with the STUN/TURN server, or `null`. */
  readonly address?: string | null;
  /** Numeric STUN/TURN error code. */
  readonly errorCode: number;
  /** Human-readable error text. */
  readonly errorText?: string;
  /** Local port used to communicate with the STUN/TURN server, or `null`. */
  readonly port?: number | null;
  /** STUN/TURN server URL that reported the error. */
  readonly url?: string;
}

/**
 * Bidirectional SCTP data channel created via `RTCPeerConnection.prototype.createDataChannel()`
 * or received via the `"datachannel"` event.
 */
declare class RTCDataChannel extends EventTarget {
  /** Format used for incoming binary messages (defaults to `"arraybuffer"`). */
  binaryType: "blob" | "arraybuffer";
  /** Number of bytes currently queued for transmission. */
  readonly bufferedAmount: number;
  /** Threshold in bytes at which `"bufferedamountlow"` fires. */
  bufferedAmountLowThreshold: number;
  /** Negotiated SCTP stream ID (`null` until assigned). */
  readonly id: number | null;
  /** Channel name passed to `createDataChannel()`. */
  readonly label: string;
  /** Maximum retransmission window in milliseconds, or `null`. */
  readonly maxPacketLifeTime: number | null;
  /** Maximum retransmission attempts, or `null`. */
  readonly maxRetransmits: number | null;
  /** `true` if out-of-band negotiated. */
  readonly negotiated: boolean;
  /** Event handler invoked when `bufferedAmount` falls to or below `bufferedAmountLowThreshold`. */
  onbufferedamountlow: ((this: RTCDataChannel, ev: Event) => unknown) | null;
  /** Event handler invoked when the data channel closes. */
  onclose: ((this: RTCDataChannel, ev: Event) => unknown) | null;
  /** Event handler invoked on data channel errors. */
  onerror: ((this: RTCDataChannel, ev: RTCErrorEvent) => unknown) | null;
  /** Event handler invoked when a message arrives on the channel. */
  onmessage: ((this: RTCDataChannel, ev: MessageEvent<unknown>) => unknown) | null;
  /** Event handler invoked when the data channel opens. */
  onopen: ((this: RTCDataChannel, ev: Event) => unknown) | null;
  /** `true` if message delivery order is guaranteed. */
  readonly ordered: boolean;
  /** Sub-protocol name. */
  readonly protocol: string;
  /** Current state (`"connecting"`, `"open"`, `"closing"`, or `"closed"`). */
  readonly readyState: RTCDataChannelState;

  /**
   * Registers a listener for `"open"`, `"close"`, or `"bufferedamountlow"` events.
   *
   * @param type Event type.
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "open" | "close" | "bufferedamountlow",
    listener: (this: RTCDataChannel, ev: Event) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"message"` events.
   *
   * @param type Event type (`"message"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "message",
    listener: (this: RTCDataChannel, ev: MessageEvent<unknown>) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"error"` events.
   *
   * @param type Event type (`"error"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "error",
    listener: (this: RTCDataChannel, ev: RTCErrorEvent) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers an event listener on this `RTCDataChannel`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /** Initiates closing the data channel and transitions `readyState` to `"closing"`. */
  close(): void;
  /**
   * Removes a previously registered listener for `"open"`, `"close"`, or `"bufferedamountlow"` events.
   *
   * @param type Event type.
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "open" | "close" | "bufferedamountlow",
    listener: (this: RTCDataChannel, ev: Event) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener for `"message"` events.
   *
   * @param type Event type (`"message"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "message",
    listener: (this: RTCDataChannel, ev: MessageEvent<unknown>) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener for `"error"` events.
   *
   * @param type Event type (`"error"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "error",
    listener: (this: RTCDataChannel, ev: RTCErrorEvent) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered event listener on this `RTCDataChannel`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Queues `data` for transmission over the SCTP channel.
   *
   * @param data Text or binary payload to transmit.
   * @throws `DOMException` When `readyState !== "open"` (`"InvalidStateError"`).
   */
  send(data: string | Blob | ArrayBuffer | ArrayBufferView): void;
}

/**
 * Event dispatched on `RTCPeerConnection` (`"datachannel"`) when the remote peer opens
 * a data channel.
 */
declare class RTCDataChannelEvent extends Event {
  /** The newly created `RTCDataChannel`. */
  readonly channel: RTCDataChannel;

  /**
   * Creates a new `RTCDataChannelEvent`.
   *
   * @param type Event type name (typically `"datachannel"`).
   * @param eventInitDict Event initialization dictionary containing `channel`.
   */
  constructor(type: string, eventInitDict: RTCDataChannelEventInit);
}

/** `DOMException` subclass describing WebRTC DTLS, SCTP, or SDP failures. */
declare class RTCError extends DOMException {
  /** Specific WebRTC failure category. */
  readonly errorDetail: RTCErrorDetailType;
  /** Received DTLS alert code, if applicable. */
  readonly receivedAlert: number | null;
  /** SCTP cause code, if applicable. */
  readonly sctpCauseCode: number | null;
  /** 1-based SDP line number for syntax errors, if applicable. */
  readonly sdpLineNumber: number | null;
  /** Sent DTLS alert code, if applicable. */
  readonly sentAlert: number | null;

  /**
   * Creates a new `RTCError`.
   *
   * @param init Error details including `errorDetail` and optional protocol diagnostics.
   * @param message Optional human-readable error message.
   */
  constructor(init: RTCErrorInit, message?: string);
}

/** Event wrapping an `RTCError` instance. */
declare class RTCErrorEvent extends Event {
  /** The associated `RTCError`. */
  readonly error: RTCError;

  /**
   * Creates a new `RTCErrorEvent`.
   *
   * @param type Event type name (typically `"error"`).
   * @param eventInitDict Event initialization dictionary containing `error`.
   */
  constructor(type: string, eventInitDict: RTCErrorEventInit);
}

/** ICE transport candidate exchanged during peer discovery. */
declare class RTCIceCandidate {
  /** Candidate IP address or hostname, or `null`. */
  readonly address: string | null;
  /** Raw SDP `candidate` attribute string. */
  readonly candidate: string;
  /** Candidate component (`"rtp"` or `"rtcp"`), or `null`. */
  readonly component: "rtp" | "rtcp" | null;
  /** Candidate foundation string, or `null`. */
  readonly foundation: string | null;
  /** Candidate port number, or `null`. */
  readonly port: number | null;
  /** Candidate priority, or `null`. */
  readonly priority: number | null;
  /** Transport protocol (`"udp"` or `"tcp"`), or `null`. */
  readonly protocol: "udp" | "tcp" | null;
  /** Related address for reflexive/relayed candidates, or `null`. */
  readonly relatedAddress: string | null;
  /** Related port for reflexive/relayed candidates, or `null`. */
  readonly relatedPort: number | null;
  /** Zero-based index of the media description in the SDP, or `null`. */
  readonly sdpMLineIndex: number | null;
  /** Media stream identification tag (`mid`), or `null`. */
  readonly sdpMid: string | null;
  /** TCP candidate type (`"active"`, `"passive"`, or `"so"`), or `null`. */
  readonly tcpType: "active" | "passive" | "so" | null;
  /** Candidate type (`"host"`, `"srflx"`, `"prflx"`, or `"relay"`), or `null`. */
  readonly type: "host" | "srflx" | "prflx" | "relay" | null;
  /** ICE username fragment (`ufrag`), or `null`. */
  readonly usernameFragment: string | null;

  /**
   * Creates a new `RTCIceCandidate` from a serialized candidate dictionary.
   *
   * @param candidateInitDict Optional `RTCIceCandidateInit` dictionary.
   */
  constructor(candidateInitDict?: RTCIceCandidateInit);

  /**
   * Serializes the candidate into an `RTCIceCandidateInit` dictionary.
   *
   * @returns Serialized candidate object.
   */
  toJSON(): RTCIceCandidateInit;
}

/**
 * Manages a WebRTC peer-to-peer connection, ICE candidate gathering, SDP offer/answer
 * negotiation, and SCTP data channels.
 *
 * @example
 * ```ts
 * const peerA = new RTCPeerConnection();
 * const peerB = new RTCPeerConnection();
 *
 * peerA.addEventListener("icecandidate", (event: RTCPeerConnectionIceEvent) => {
 *   if (event.candidate !== null) {
 *     peerB.addIceCandidate(event.candidate.toJSON()).catch(() => {});
 *   }
 * });
 *
 * peerB.addEventListener("icecandidate", (event: RTCPeerConnectionIceEvent) => {
 *   if (event.candidate !== null) {
 *     peerA.addIceCandidate(event.candidate.toJSON()).catch(() => {});
 *   }
 * });
 *
 * const { promise: done, resolve } = Promise.withResolvers<void>();
 *
 * peerB.addEventListener("datachannel", (event: RTCDataChannelEvent) => {
 *   const remoteChannel = event.channel;
 *   remoteChannel.addEventListener("message", (msg: MessageEvent<unknown>) => {
 *     if (typeof msg.data === "string") {
 *       console.log(`Peer B received: ${msg.data}`);
 *       remoteChannel.send(`pong:${msg.data}`);
 *     }
 *   });
 * });
 *
 * const localChannel = peerA.createDataChannel("chat", { ordered: true });
 * localChannel.addEventListener("open", () => {
 *   localChannel.send("hello webrtc");
 * });
 * localChannel.addEventListener("message", (msg: MessageEvent<unknown>) => {
 *   console.log(`Peer A received: ${String(msg.data)}`);
 *   peerA.close();
 *   peerB.close();
 *   resolve();
 * });
 *
 * const offer = await peerA.createOffer();
 * await peerA.setLocalDescription(offer);
 * await peerB.setRemoteDescription(offer);
 *
 * const answer = await peerB.createAnswer();
 * await peerB.setLocalDescription(answer);
 * await peerA.setRemoteDescription(answer);
 *
 * await done;
 * ```
 */
declare class RTCPeerConnection extends EventTarget {
  /** Indicates whether the remote peer supports trickle ICE candidates, or `null` if unknown. */
  readonly canTrickleIceCandidates: boolean | null;
  /** Overall peer connection state. */
  readonly connectionState: RTCPeerConnectionState;
  /** Last successfully negotiated local SDP description, or `null`. */
  readonly currentLocalDescription: RTCSessionDescription | null;
  /** Last successfully negotiated remote SDP description, or `null`. */
  readonly currentRemoteDescription: RTCSessionDescription | null;
  /** Current ICE connection state. */
  readonly iceConnectionState: RTCIceConnectionState;
  /** Current ICE candidate gathering state. */
  readonly iceGatheringState: RTCIceGatheringState;
  /** Active local SDP description (`pendingLocalDescription` if set, else `currentLocalDescription`). */
  readonly localDescription: RTCSessionDescription | null;
  /** Event handler for `"connectionstatechange"` events. */
  onconnectionstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null;
  /** Event handler for `"datachannel"` events. */
  ondatachannel: ((this: RTCPeerConnection, ev: RTCDataChannelEvent) => unknown) | null;
  /** Event handler for `"icecandidate"` events. */
  onicecandidate: ((this: RTCPeerConnection, ev: RTCPeerConnectionIceEvent) => unknown) | null;
  /** Event handler for `"icecandidateerror"` events. */
  onicecandidateerror:
    | ((this: RTCPeerConnection, ev: RTCPeerConnectionIceErrorEvent) => unknown)
    | null;
  /** Event handler for `"iceconnectionstatechange"` events. */
  oniceconnectionstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null;
  /** Event handler for `"icegatheringstatechange"` events. */
  onicegatheringstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null;
  /** Event handler for `"negotiationneeded"` events. */
  onnegotiationneeded: ((this: RTCPeerConnection, ev: Event) => unknown) | null;
  /** Event handler for `"signalingstatechange"` events. */
  onsignalingstatechange: ((this: RTCPeerConnection, ev: Event) => unknown) | null;
  /** Pending local SDP description awaiting negotiation completion, or `null`. */
  readonly pendingLocalDescription: RTCSessionDescription | null;
  /** Pending remote SDP description awaiting negotiation completion, or `null`. */
  readonly pendingRemoteDescription: RTCSessionDescription | null;
  /** Active remote SDP description (`pendingRemoteDescription` if set, else `currentRemoteDescription`). */
  readonly remoteDescription: RTCSessionDescription | null;
  /** Current SDP offer/answer signaling state. */
  readonly signalingState: RTCSignalingState;

  /**
   * Creates a new `RTCPeerConnection`.
   *
   * @param configuration Optional ICE server and transport configuration.
   */
  constructor(configuration?: RTCConfiguration);

  /**
   * Registers a listener for connection, ICE, negotiation, or signaling state change events.
   *
   * @param type Event type.
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type:
      | "connectionstatechange"
      | "iceconnectionstatechange"
      | "icegatheringstatechange"
      | "negotiationneeded"
      | "signalingstatechange",
    listener: (this: RTCPeerConnection, ev: Event) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"datachannel"` events.
   *
   * @param type Event type (`"datachannel"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "datachannel",
    listener: (this: RTCPeerConnection, ev: RTCDataChannelEvent) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"icecandidate"` events.
   *
   * @param type Event type (`"icecandidate"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "icecandidate",
    listener: (this: RTCPeerConnection, ev: RTCPeerConnectionIceEvent) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers a listener for `"icecandidateerror"` events.
   *
   * @param type Event type (`"icecandidateerror"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: "icecandidateerror",
    listener: (this: RTCPeerConnection, ev: RTCPeerConnectionIceErrorEvent) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Registers an event listener on this `RTCPeerConnection`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  /**
   * Adds a remote ICE candidate (or `null` / empty candidate to signal end-of-candidates).
   *
   * @param candidate Remote ICE candidate init dictionary, or `null`.
   * @returns Promise resolving once the candidate has been applied.
   */
  addIceCandidate(candidate?: RTCIceCandidateInit | null): Promise<void>;
  /** Closes the peer connection and all associated data channels. */
  close(): void;
  /**
   * Generates an SDP `"answer"` in response to a remote `"offer"`.
   *
   * @returns Promise resolving to the generated `RTCSessionDescriptionInit`.
   */
  createAnswer(): Promise<RTCSessionDescriptionInit>;
  /**
   * Creates a new outbound `RTCDataChannel` with the given `label` and options.
   *
   * @param label Human-readable channel name.
   * @param dataChannelDict Optional channel reliability and negotiation settings.
   * @returns Newly created `RTCDataChannel`.
   */
  createDataChannel(label: string, dataChannelDict?: RTCDataChannelInit): RTCDataChannel;
  /**
   * Generates an SDP `"offer"` for initiating a connection.
   *
   * @returns Promise resolving to the generated `RTCSessionDescriptionInit`.
   */
  createOffer(): Promise<RTCSessionDescriptionInit>;
  /**
   * Returns the current `RTCConfiguration`.
   *
   * @returns Current peer connection configuration.
   */
  getConfiguration(): RTCConfiguration;
  /**
   * Collects and resolves to an `RTCStatsReport` map.
   *
   * @returns Promise resolving to the connection and channel statistics report.
   */
  getStats(): Promise<RTCStatsReport>;
  /**
   * Removes a previously registered listener for connection, ICE, negotiation, or signaling state change events.
   *
   * @param type Event type.
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type:
      | "connectionstatechange"
      | "iceconnectionstatechange"
      | "icegatheringstatechange"
      | "negotiationneeded"
      | "signalingstatechange",
    listener: (this: RTCPeerConnection, ev: Event) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener for `"datachannel"` events.
   *
   * @param type Event type (`"datachannel"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "datachannel",
    listener: (this: RTCPeerConnection, ev: RTCDataChannelEvent) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener for `"icecandidate"` events.
   *
   * @param type Event type (`"icecandidate"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "icecandidate",
    listener: (this: RTCPeerConnection, ev: RTCPeerConnectionIceEvent) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered listener for `"icecandidateerror"` events.
   *
   * @param type Event type (`"icecandidateerror"`).
   * @param listener Event listener callback.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: "icecandidateerror",
    listener: (this: RTCPeerConnection, ev: RTCPeerConnectionIceErrorEvent) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  /**
   * Removes a previously registered event listener on this `RTCPeerConnection`.
   *
   * @param type Event type name.
   * @param listener Event listener callback or object.
   * @param options Listener options or capture flag.
   */
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  /** Requests an ICE restart on the next `createOffer()` call. */
  restartIce(): void;
  /**
   * Updates the ICE server configuration on an open connection.
   *
   * @param configuration Updated `RTCConfiguration`.
   */
  setConfiguration(configuration?: RTCConfiguration): void;
  /**
   * Applies a local SDP description (or automatically generates one when omitted).
   *
   * @param description Optional local SDP description.
   * @returns Promise resolving once applied.
   */
  setLocalDescription(description?: RTCSessionDescriptionInit): Promise<void>;
  /**
   * Applies a remote SDP description received from the signaling channel.
   *
   * @param description Remote SDP description.
   * @returns Promise resolving once applied.
   */
  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void>;
}

/** Event fired when an ICE candidate gathering error occurs (`"icecandidateerror"`). */
declare class RTCPeerConnectionIceErrorEvent extends Event {
  /** Local IP address used for the failed request, or `null`. */
  readonly address: string | null;
  /** Numeric STUN/TURN error code. */
  readonly errorCode: number;
  /** Human-readable error text. */
  readonly errorText: string;
  /** Local port used for the failed request, or `null`. */
  readonly port: number | null;
  /** STUN/TURN server URL. */
  readonly url: string;

  /**
   * Creates a new `RTCPeerConnectionIceErrorEvent`.
   *
   * @param type Event type name (typically `"icecandidateerror"`).
   * @param eventInitDict Event initialization dictionary.
   */
  constructor(type: string, eventInitDict: RTCPeerConnectionIceErrorEventInit);
}

/** Event fired when a local ICE candidate is gathered (`"icecandidate"`). */
declare class RTCPeerConnectionIceEvent extends Event {
  /** Discovered candidate, or `null` when gathering is complete. */
  readonly candidate: RTCIceCandidate | null;
  /** STUN/TURN URL used to gather the candidate. */
  readonly url: string | null;

  /**
   * Creates a new `RTCPeerConnectionIceEvent`.
   *
   * @param type Event type name (typically `"icecandidate"`).
   * @param eventInitDict Optional event initialization dictionary.
   */
  constructor(type: string, eventInitDict?: RTCPeerConnectionIceEventInit);
}

/** Immutable wrapper around an SDP session description. */
declare class RTCSessionDescription {
  /** SDP payload string. */
  readonly sdp: string;
  /** Description type (`"offer"`, `"answer"`, `"pranswer"`, or `"rollback"`). */
  readonly type: RTCSdpType;

  /**
   * Creates a new `RTCSessionDescription`.
   *
   * @param descriptionInitDict SDP description dictionary.
   */
  constructor(descriptionInitDict: RTCSessionDescriptionInit);

  /**
   * Returns `{ type: this.type, sdp: this.sdp }`.
   *
   * @returns Serialized `RTCSessionDescriptionInit`.
   */
  toJSON(): RTCSessionDescriptionInit;
}

/** Read-only map of WebRTC statistics records returned by `RTCPeerConnection.prototype.getStats()`. */
declare class RTCStatsReport implements ReadonlyMap<string, unknown> {
  /** Number of statistics records. */
  readonly size: number;
  /** Returns an iterator over `[id, stats]` pairs. */
  entries(): MapIterator<[string, unknown]>;
  /** Invokes `callbackfn` for each statistics record. */
  forEach(
    callbackfn: (value: unknown, key: string, parent: ReadonlyMap<string, unknown>) => void,
    thisArg?: unknown,
  ): void;
  /** Returns the statistics record for `key`, or `undefined`. */
  get(key: string): unknown;
  /** Returns `true` if a record with `key` exists. */
  has(key: string): boolean;
  /** Returns an iterator over all statistics record IDs. */
  keys(): MapIterator<string>;
  /** Returns an iterator over all statistics record objects. */
  values(): MapIterator<unknown>;
  /** Returns an iterator over `[id, stats]` pairs. */
  [Symbol.iterator](): MapIterator<[string, unknown]>;
}
