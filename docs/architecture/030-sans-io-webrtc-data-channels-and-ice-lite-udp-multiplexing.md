# ADR 30: Sans-IO WebRTC Data Channels and Single-Port ICE-Lite Server Multiplexing

## Context

`ttunlov` requires WebRTC peer-to-peer and client-server data channels (`RTCPeerConnection` with ICE, STUN/TURN, DTLS, SCTP `RTCDataChannel`, and `RTCStatsReport`), while audio and video `MediaStreamTrack` capture is deferred per [ADR 21](./021-permanently-excluded-and-deferred-platform-apis.md). Integrating C++ `libwebrtc` would reintroduce heavy C++ SDK dependencies (conflicting with [ADR 3](./003-bundled-llvm-driver-export-templates-and-binary-size-profile.md)), inflate binary sizes (conflicting with [ADR 2](./002-capability-scoped-workspace-crates-and-link-time-stripping.md)), and run an opaque background thread and socket loop outside Tokio.

On the server side, binding a separate UDP port per WebRTC peer complicates firewall rules and risks port exhaustion, whereas ICE-lite servers can demultiplex many concurrent peer sessions over a single UDP socket while leaving signaling transport (HTTP or WebSocket) to application code.

## Decision

We will implement both `crates/ttunlov_web_webrtc` and `crates/ttunlov_net_webrtc` on top of the pure-Rust sans-I/O `str0m` library driven by `tokio::net::UdpSocket`, rejecting C++ `libwebrtc` and keeping audio and video `MediaStreamTrack` pipelines deferred per [ADR 21](./021-permanently-excluded-and-deferred-platform-apis.md).

In `crates/ttunlov_web_webrtc`, we will expose client `RTCPeerConnection` supporting ICE, STUN/TURN, DTLS, SCTP `RTCDataChannel`, and `RTCStatsReport`. In `crates/ttunlov_net_webrtc`, `ttunlov:net/webrtc` `serve(options)` will bind a single UDP port (rejecting with `RTCBindError` on failure) and multiplex arbitrary concurrent peer sessions in ICE-lite mode. Calling `RTCServer.acceptOffer(offer)` will validate `"offer"` SDP payloads (rejecting with `RTCSignalingError` otherwise), advertise `options.publicIP` in ICE host candidates when configured, invoke `options.onPeer(peer)`, and resolve to the server's SDP `"answer"` for transport-agnostic signaling over HTTP or WebSocket.

## Status

Accepted

## Consequences

`ttunlov` achieves zero-SDK pure-Rust WebRTC builds, compact dead-strippable binaries, unified Tokio I/O scheduling without hidden `libwebrtc` threads, and a single-port firewall footprint for server endpoints.

Because `str0m` is sans-I/O, the runtime must explicitly drive its timer ticks and UDP packet dispatch on the Tokio event loop. Furthermore, applications requiring audio or video `MediaStreamTrack` capture or forwarding cannot use this layer until a future ADR introduces media pipeline support.
