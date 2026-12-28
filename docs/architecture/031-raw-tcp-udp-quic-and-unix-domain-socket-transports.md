# ADR 31: Raw TCP, UDP, QUIC, and Unix Domain Socket Transports

## Context

Protocols outside HTTP—such as custom RPCs, proxies, telemetry agents, desktop daemons, and hot-reload hosts ([ADR 13](./013-hybrid-hot-reload-and-state-preserving-hmr-architecture.md))—require direct access to TCP, UDP, raw QUIC, and local Unix domain sockets. Stream-oriented transports (TCP, QUIC streams, and Unix domain stream sockets) align naturally with Web `ReadableStream<Uint8Array>` and `WritableStream<Uint8Array>` backpressure and half-close semantics, whereas connectionless UDP datagrams have strict packet-boundary and per-datagram `remoteAddress` semantics that stream framing would obscure or buffer. Raw QUIC (RFC 9000 plus unreliable datagrams RFC 9221) also mandates TLS 1.3 and combines multiplexed streams with datagrams on one connection.

For local inter-process communication, overloading `ttunlov:net/tcp` with Unix domain socket paths would make `TCPServer.port`, `TCPConnection.remoteAddress`, and `TCPConnection.remotePort` nullable, conflate cross-platform TCP sockets with Unix-only filesystem socket paths, and prevent link-time stripping of Unix socket code from TCP-only binaries. On Windows, traditional local IPC uses Named Pipes (`\\.\pipe\<name>`) with distinct security and namespace semantics, while `tokio::net::UnixListener` and `UnixStream` remain gated to `#[cfg(unix)]`.

## Decision

We will provide four dedicated, independently dead-strippable transport crates—`ttunlov:net/tcp`, `ttunlov:net/udp`, `ttunlov:net/quic`, and `ttunlov:net/unix`—separating stream-backed transports from callback-driven UDP datagram sockets while sharing the fail-fast `serve()`, `AsyncDisposable`, and `rustls` foundations from [ADR 28](./028-rustls-tls-unified-http1-http2-http3-server-and-fetch-client.md).

We will implement `crates/ttunlov_net_tcp` over `tokio::net::TcpListener` and `TcpStream` with optional `rustls` TLS (`TLSError`), exposing `ReadableStream<Uint8Array>` and `WritableStream<Uint8Array>` with backpressure and `alpnProtocol` reporting. Closing `writable` will send a TCP `FIN` half-close while `readable` continues draining until remote close, whereas `[Symbol.asyncDispose]()` will close both directions immediately; bind and connect failures will reject with `TCPBindError` and `TCPConnectError`.

We will implement `crates/ttunlov_net_udp` over `tokio::net::UdpSocket` using callback-driven `onDatagram` delivery and `send()` methods that preserve packet boundaries and `remoteAddress` on both unconnected `serve()` sockets and peer-filtered `connect()` sockets, rejecting with `UDPBindError` on bind failure or `UDPSendError` on MTU `EMSGSIZE` or DNS resolution failure.

We will implement `crates/ttunlov_net_quic` over `quinn` and `rustls` (QUIC v1 RFC 9000 and unreliable datagrams RFC 9221) with mandatory TLS 1.3 (`TLSError`), exposing `incomingBidirectionalStreams`, `incomingUnidirectionalStreams`, `incomingDatagrams`, `createBidirectionalStream()`, `createUnidirectionalStream()`, and `sendDatagram()`, and rejecting with `QUICBindError`, `QUICConnectError`, or `QUICStreamError`.

We will implement `crates/ttunlov_net_unix` (`CapabilityId::NetUnix`) for `ttunlov:net/unix`, mirroring `ttunlov:net/tcp` with `serve({ path, permissions?, signal?, onConnection })` and `connect({ path, signal? })` returning `AsyncDisposable` `UnixServer` and `UnixConnection` handles backed by `ReadableStream<Uint8Array>` and `WritableStream<Uint8Array>`. We will mark `serve()` and `connect()` with `@supports linux macos`, reject calls on non-Unix platforms with `UnsupportedPlatformError`, apply optional POSIX socket file permissions immediately upon bind, use zero-copy binary RPC writes (`net_unix_binary_call`), and unlink bound socket files on `UnixServer` disposal. Windows Named Pipes (`ttunlov:net/named-pipes`, `@supports windows`) remain deferred in [ADR 21](./021-permanently-excluded-and-deferred-platform-apis.md), leaving loopback `ttunlov:net/tcp` on `127.0.0.1:0` for cross-platform local IPC.

## Status

Accepted

## Consequences

TCP, QUIC, and Unix domain socket applications share Web Streams backpressure, clean half-close semantics, and strictly typed address properties without nullable fields, while UDP applications preserve exact datagram boundaries and sender addresses. Because each transport lives in its own crate, `lld --gc-sections` strips unused transports completely from compiled binaries, and higher-level protocols such as hot-reload IPC can operate over `TCPConnection` and `UnixConnection` interchangeably.

Because `onDatagram` is callback-driven rather than pull-based, high-rate UDP receivers must shed or buffer excess packets in user code. Raw QUIC servers require `TLSServerOptions` even on loopback because TLS 1.3 is mandatory in QUIC v1, and Windows callers cannot use `ttunlov:net/unix` until `ttunlov:net/named-pipes` or Winsock `AF_UNIX` support is added.
