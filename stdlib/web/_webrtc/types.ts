/**
 * Defines shared WebRTC internal event and handle types along with Web IDL value and event classes.
 *
 * @module ttunlov:web/_webrtc/types
 * @internal
 */

export interface WebRTCEventRecord {
  readonly candidate?: string | null;
  readonly channelId?: number;
  readonly hex?: string;
  readonly label?: string;
  readonly message?: string;
  readonly messageType?: string;
  readonly ordered?: boolean;
  readonly peerId: number;
  readonly protocol?: string;
  readonly sdpMid?: string | null;
  readonly sdpMLineIndex?: number | null;
  readonly state?: string;
  readonly text?: string;
  readonly type: string;
}

export type WebRTCNativeBindings = {
  __dispatch_web_webrtc_event?: () => void;
  web_webrtc_binary_call?: (
    operation: string,
    metaJSON: string,
    inputBytes?: ArrayBufferView | ArrayBuffer,
  ) => ArrayBuffer;
  web_webrtc_call?: (operation: string, payloadJSON: string) => string;
};

export interface PeerInternalHandle {
  readonly onChannelClose: (channelId: number) => void;
  readonly onChannelError: (channelId: number, message: string) => void;
  readonly onChannelMessage: (channelId: number, isBinary: boolean, payload: string) => void;
  readonly onChannelOpen: (channelId: number, label: string) => void;
  readonly onConnectionState: (state: string) => void;
  readonly onDataChannel: (
    channelId: number,
    label: string,
    ordered: boolean,
    protocol: string,
  ) => void;
  readonly onIceCandidate: (
    candidate: string | null,
    sdpMid: string | null,
    sdpMLineIndex: number | null,
  ) => void;
  readonly onIceConnectionState: (state: string) => void;
}

export class RTCErrorImpl extends DOMException {
  readonly errorDetail: RTCErrorDetailType;
  readonly receivedAlert: number | null;
  readonly sctpCauseCode: number | null;
  readonly sdpLineNumber: number | null;
  readonly sentAlert: number | null;

  constructor(init: RTCErrorInit, message?: string) {
    super(message ?? "", "OperationError");
    this.errorDetail = init.errorDetail;
    this.receivedAlert = init.receivedAlert ?? null;
    this.sctpCauseCode = init.sctpCauseCode ?? null;
    this.sdpLineNumber = init.sdpLineNumber ?? null;
    this.sentAlert = init.sentAlert ?? null;
  }
}

export class RTCErrorEventImpl extends Event {
  readonly error: RTCError;

  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- RTCErrorEventInit carries mutable RTCError
  constructor(type: string, eventInitDict: Readonly<RTCErrorEventInit>) {
    super(type, eventInitDict);
    this.error = eventInitDict.error;
  }
}

export class RTCSessionDescriptionImpl {
  readonly sdp: string;
  readonly type: RTCSdpType;

  constructor(descriptionInitDict: RTCSessionDescriptionInit) {
    this.type = descriptionInitDict.type;
    this.sdp = descriptionInitDict.sdp ?? "";
  }

  toJSON(): RTCSessionDescriptionInit {
    return { type: this.type, sdp: this.sdp };
  }
}

export class RTCIceCandidateImpl {
  readonly address: string | null = null;
  readonly candidate: string;
  readonly component: "rtp" | "rtcp" | null = "rtp";
  readonly foundation: string | null = null;
  readonly port: number | null = null;
  readonly priority: number | null = null;
  readonly protocol: "udp" | "tcp" | null = "udp";
  readonly relatedAddress: string | null = null;
  readonly relatedPort: number | null = null;
  readonly sdpMid: string | null;
  readonly sdpMLineIndex: number | null;
  readonly tcpType: "active" | "passive" | "so" | null = null;
  readonly type: "host" | "srflx" | "prflx" | "relay" | null = "host";
  readonly usernameFragment: string | null;

  constructor(candidateInitDict?: RTCIceCandidateInit) {
    this.candidate = candidateInitDict?.candidate ?? "";
    this.sdpMid = candidateInitDict?.sdpMid ?? null;
    this.sdpMLineIndex = candidateInitDict?.sdpMLineIndex ?? null;
    this.usernameFragment = candidateInitDict?.usernameFragment ?? null;
  }

  toJSON(): RTCIceCandidateInit {
    return {
      candidate: this.candidate,
      sdpMid: this.sdpMid,
      sdpMLineIndex: this.sdpMLineIndex,
      usernameFragment: this.usernameFragment,
    };
  }
}

export class RTCPeerConnectionIceEventImpl extends Event {
  readonly candidate: RTCIceCandidate | null;
  readonly url: string | null;

  constructor(type: string, eventInitDict?: Readonly<RTCPeerConnectionIceEventInit>) {
    super(type, eventInitDict);
    this.candidate = eventInitDict?.candidate ?? null;
    this.url = eventInitDict?.url ?? null;
  }
}

export class RTCPeerConnectionIceErrorEventImpl extends Event {
  readonly address: string | null;
  readonly errorCode: number;
  readonly errorText: string;
  readonly port: number | null;
  readonly url: string;

  constructor(type: string, eventInitDict: Readonly<RTCPeerConnectionIceErrorEventInit>) {
    super(type, eventInitDict);
    this.address = eventInitDict.address ?? null;
    this.errorCode = eventInitDict.errorCode;
    this.errorText = eventInitDict.errorText ?? "";
    this.port = eventInitDict.port ?? null;
    this.url = eventInitDict.url ?? "";
  }
}

export class RTCStatsReportImpl extends Map<string, unknown> {}

export class RTCDataChannelEventImpl extends Event {
  readonly channel: RTCDataChannel;

  constructor(type: string, eventInitDict: Readonly<RTCDataChannelEventInit>) {
    super(type, eventInitDict);
    this.channel = eventInitDict.channel;
  }
}
