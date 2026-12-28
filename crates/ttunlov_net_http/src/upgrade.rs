//! Shared HTTP request/response metadata, upgrade slots, and streaming channel body.
//!
//! `ttunlov_net_http` attaches an [`IncomingUpgradeSlot`] to each accepted server request so
//! protocol-upgrade crates (`ttunlov_net_websocket`, `ttunlov_net_webtransport`) can take
//! ownership of HTTP/1.1 `hyper::upgrade::OnUpgrade`, HTTP/2 Extended `CONNECT`, or HTTP/3
//! Extended `CONNECT` streams without duplicating server plumbing or depending on
//! `ttunlov_web_fetch`.

use std::io;
use std::pin::Pin;
use std::task::{Context, Poll};

use bytes::Bytes;
use hyper::body::{Body, Frame};
use hyper::upgrade::OnUpgrade;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;

/// Case-preserving HTTP header name/value pair serialized across the JS/Rust boundary.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HttpHeaderPair {
    /// Header field name.
    pub name: String,
    /// Header field value.
    pub value: String,
}

/// Transport protocol version negotiated for an HTTP request or response.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
pub enum HttpProtocolVersion {
    /// HTTP/1.1 (plaintext or TLS).
    #[serde(rename = "http/1.1")]
    Http1_1,
    /// HTTP/2 (`h2` over TLS or `h2c` prior-knowledge over TCP).
    #[serde(rename = "h2")]
    Http2,
    /// HTTP/3 over QUIC (`h3`).
    #[serde(rename = "h3")]
    Http3,
}

impl HttpProtocolVersion {
    /// Returns the wire/ALPN identifier for this protocol version.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Http1_1 => "http/1.1",
            Self::Http2 => "h2",
            Self::Http3 => "h3",
        }
    }
}

/// Upgrade slot attached to incoming server requests for `ttunlov_net_websocket` and
/// `ttunlov_net_webtransport`.
#[derive(Default)]
pub enum IncomingUpgradeSlot {
    /// No upgrade handle is available for this request.
    #[default]
    None,
    /// Pending HTTP/1.1 connection upgrade handle (`Upgrade: websocket`, etc.).
    Http1Upgrade {
        /// Future resolving to the upgraded bidirectional I/O transport after `101`.
        on_upgrade: OnUpgrade,
        /// `Sec-WebSocket-Key` header value when present.
        sec_websocket_key: Option<String>,
        /// `Sec-WebSocket-Protocol` header value when present.
        sec_websocket_protocol: Option<String>,
    },
    /// Pending HTTP/2 Extended `CONNECT` upgrade metadata (`:protocol`).
    Http2ExtendedConnect {
        /// Negotiated `:protocol` pseudo-header value (e.g. `"websocket"`).
        protocol: String,
        /// Optional upgrade future exposed by `hyper`.
        upgrade: Option<OnUpgrade>,
        /// `Sec-WebSocket-Protocol` header value when present.
        sec_websocket_protocol: Option<String>,
    },
    /// Pending HTTP/3 Extended `CONNECT` stream metadata (`:protocol = "webtransport"`).
    Http3ExtendedConnect {
        /// Negotiated `:protocol` pseudo-header value (e.g. `"webtransport"`).
        protocol: String,
        /// QUIC stream identifier of the Extended `CONNECT` request stream (RFC 9297 session ID).
        session_id: u64,
        /// Underlying QUIC connection for opening/accepting WebTransport streams and datagrams.
        quic_connection: Option<quinn::Connection>,
        /// H3 response/send stream handle for sending `200 OK` and managing session lifetime.
        send_stream: Option<Box<h3::server::RequestStream<h3_quinn::SendStream<Bytes>, Bytes>>>,
    },
}

impl IncomingUpgradeSlot {
    /// Takes ownership of the slot, leaving [`IncomingUpgradeSlot::None`] in its place.
    #[must_use]
    pub fn take(&mut self) -> Self {
        std::mem::take(self)
    }

    /// Returns `true` when this slot holds an available upgrade handle.
    #[must_use]
    pub const fn is_available(&self) -> bool {
        !matches!(self, Self::None)
    }
}

/// Streaming HTTP body driven by an `mpsc` channel.
pub struct ChannelBody {
    receiver: mpsc::Receiver<Result<Bytes, io::Error>>,
}

impl ChannelBody {
    /// Creates a new [`ChannelBody`] draining chunks from `receiver`.
    #[must_use]
    pub const fn new(receiver: mpsc::Receiver<Result<Bytes, io::Error>>) -> Self {
        Self { receiver }
    }
}

impl Body for ChannelBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Self::Data>, Self::Error>>> {
        match self.receiver.poll_recv(context) {
            Poll::Ready(Some(Ok(chunk))) => Poll::Ready(Some(Ok(Frame::data(chunk)))),
            Poll::Ready(Some(Err(error))) => Poll::Ready(Some(Err(error))),
            Poll::Ready(None) => Poll::Ready(None),
            Poll::Pending => Poll::Pending,
        }
    }
}
