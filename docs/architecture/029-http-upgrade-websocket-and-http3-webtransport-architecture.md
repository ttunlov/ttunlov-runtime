# ADR 29: In-Handler WebSocket and HTTP/3 WebTransport Protocol Upgrades

## Context

WebSocket connections (HTTP/1.1 `Upgrade: websocket` and HTTP/2 Extended `CONNECT` with `:protocol: websocket` per RFC 8441) and WebTransport sessions (HTTP/3 Extended `CONNECT` with `:protocol: webtransport` per RFC 9297) share the same listening port and routing pipeline as ordinary HTTP requests ([ADR 28](./028-rustls-tls-unified-http1-http2-http3-server-and-fetch-client.md)). Coupling `crates/ttunlov_net_http` directly to WebSocket and WebTransport implementations would force `lld` to link `fastwebsockets` and WebTransport session machinery into binaries that only serve plain HTTP, violating [ADR 2](./002-capability-scoped-workspace-crates-and-link-time-stripping.md).

At the same time, upgrade calls inside `onRequest(request)` must validate the incoming request and unconsumed body state synchronously so handlers can return fallback HTTP responses on invalid requests, while deferring socket `OPEN` or session `ready` transitions until the upgrade `Response` is actually returned from `onRequest`.

## Decision

We will handle WebSocket and WebTransport protocol upgrades synchronously inside `ttunlov:net/http`'s `onRequest(request)` handler by attaching internal Rust upgrade slots to incoming `Request` handles, keeping `crates/ttunlov_net_websocket` and `crates/ttunlov_net_webtransport` decoupled and `lld`-strippable when unused.

We will implement `crates/ttunlov_net_websocket` and `crates/ttunlov_web_websocket` over `fastwebsockets`, exposing `upgradeWebSocket(request, options?)` to validate HTTP/1.1 `Upgrade: websocket` and HTTP/2 Extended `CONNECT` `:protocol: websocket` (RFC 8441) requests with unconsumed bodies. For HTTP/1.1 upgrades, `stdlib/net/websocket.ts` computes `Sec-WebSocket-Accept` via `digestSync(DIGEST_ALGORITHMS.sha1, ...)` (`ttunlov:crypto/digest`) and `encodeBytes` (`ttunlov:encoding/base64`) and passes the resulting `acceptKey` directly to `crates/ttunlov_net_websocket`, avoiding duplicate hand-rolled SHA-1 and Base64 code in Rust. Invalid requests will throw `WebSocketUpgradeError` synchronously, and valid upgrades will return `{ socket, response }` so the `WebSocket` transitions from `CONNECTING` to `OPEN` once `response` is returned from `onRequest`, complementing client `WebSocket` and `WebSocketStream`.

We will implement `crates/ttunlov_net_webtransport` and `crates/ttunlov_web_webtransport` over `quinn` and `h3`, exposing `upgradeWebTransport(request)` to validate HTTP/3 Extended `CONNECT` `:protocol: webtransport` (RFC 9297) requests. Invalid requests will throw `WebTransportUpgradeError` synchronously, and valid upgrades will return `{ session, response }` so `session.ready` resolves once the `200 OK` `response` is returned from `onRequest`, complementing client `WebTransport` with `serverCertificateHashes`, bidirectional and unidirectional streams, and unreliable datagrams.

## Status

Accepted

## Consequences

Binaries that do not import `ttunlov:net/websocket` or `ttunlov:net/webtransport` omit those crates at link time, while applications that use them can authenticate, route, and reject upgrades inside standard `onRequest` middleware before committing to a connection.

This design requires every incoming `Request` handle to carry lightweight internal upgrade slot metadata across `crates/ttunlov_web_*` and `crates/ttunlov_net_http`. In addition, WebSocket upgrades target HTTP/1.1 and HTTP/2 (RFC 8441), leaving HTTP/3 WebSocket (RFC 9220) outside the `fastwebsockets` upgrade path.
