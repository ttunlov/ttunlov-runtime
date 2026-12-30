//! Pure-Rust WHATWG Compression Streams capability crate (`CompressionStream`,
//! `DecompressionStream`) powered by `flate2` with `rust_backend` (zero system `zlib`).
//!
//! Exposes a standalone Rust streaming API ([`CompressionMode`], [`CompressionFormat`],
//! [`StreamCodec`]) that can be used directly without Static Hermes or global state, plus
//! [`ttunlov_register_compression`] as a thin edge adapter for Stage 3 `app_config.c`
//! `module_initializers` dispatch and `lld --gc-sections` dead-stripping.
//!
//! # Examples
//!
//! ```
//! use ttunlov_compression::{CompressionFormat, CompressionMode, StreamCodec};
//!
//! # fn main() -> Result<(), String> {
//! let mut compressor = StreamCodec::new(CompressionMode::Compress, CompressionFormat::Gzip);
//! let mut compressed_bytes = compressor.write_chunk(b"hello ttunlov")?;
//! compressed_bytes.extend_from_slice(&compressor.finish()?);
//!
//! let mut decompressor = StreamCodec::new(CompressionMode::Decompress, CompressionFormat::Gzip);
//! let mut decompressed_bytes = decompressor.write_chunk(&compressed_bytes)?;
//! decompressed_bytes.extend_from_slice(&decompressor.finish()?);
//! assert_eq!(decompressed_bytes, b"hello ttunlov");
//! # Ok(())
//! # }
//! ```

use std::io::Write;
use std::sync::OnceLock;

use flate2::Compression;
use flate2::write::{
    DeflateDecoder, DeflateEncoder, GzDecoder, GzEncoder, ZlibDecoder, ZlibEncoder,
};
use serde_json::{Value, json};
use ttunlov_host_runtime::handle_table::HandleTable;
use ttunlov_interop::{BinaryRpcResult, InteropError, RpcRequest, RpcResult, define_host_channel};

mod zstd_codec;

pub use zstd_codec::{DEFAULT_ZSTD_LEVEL, MAXIMUM_ZSTD_LEVEL, MINIMUM_ZSTD_LEVEL};
use zstd_codec::{ZstdStreamDecoder, ZstdStreamEncoder, validate_zstd_level};

const RPC_OPERATION_CREATE: &str = "create";
const RPC_OPERATION_WRITE: &str = "write";
const RPC_OPERATION_FINISH: &str = "finish";
const RPC_OPERATION_DROP: &str = "drop";

/// Direction for a [`StreamCodec`] pipeline.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CompressionMode {
    /// Compress raw bytes into the selected container format.
    Compress,
    /// Decompress bytes from the selected container format.
    Decompress,
}

impl CompressionMode {
    /// Parses a mode string (`"compress"` or `"decompress"`).
    ///
    /// # Errors
    ///
    /// Returns an error string when `mode_name` is not recognized.
    pub fn from_name(mode_name: &str) -> Result<Self, String> {
        match mode_name {
            "compress" => Ok(Self::Compress),
            "decompress" => Ok(Self::Decompress),
            _ => Err(format!("Unsupported compression mode `{mode_name}`")),
        }
    }
}

/// Supported compression container formats.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CompressionFormat {
    /// RFC 1952 `gzip`.
    Gzip,
    /// RFC 1950 `zlib` (`deflate`).
    Deflate,
    /// RFC 1951 raw `deflate-raw`.
    DeflateRaw,
    /// RFC 8878 `zstd`.
    Zstd,
}

impl CompressionFormat {
    /// Parses a format string (`"gzip"`, `"deflate"`, `"deflate-raw"`, or `"zstd"`).
    ///
    /// # Errors
    ///
    /// Returns an error string when `format_name` is not a supported format name.
    pub fn from_name(format_name: &str) -> Result<Self, String> {
        match format_name {
            "gzip" => Ok(Self::Gzip),
            "deflate" => Ok(Self::Deflate),
            "deflate-raw" => Ok(Self::DeflateRaw),
            "zstd" => Ok(Self::Zstd),
            _ => Err(format!("Unsupported compression format `{format_name}`")),
        }
    }

    /// Parses a WHATWG format string (`"gzip"`, `"deflate"`, or `"deflate-raw"`).
    ///
    /// # Errors
    ///
    /// Returns an error string when `format_name` is not a supported format name.
    pub fn from_web_name(format_name: &str) -> Result<Self, String> {
        match format_name {
            "gzip" => Ok(Self::Gzip),
            "deflate" => Ok(Self::Deflate),
            "deflate-raw" => Ok(Self::DeflateRaw),
            _ => Err(format!("Unsupported compression format `{format_name}`")),
        }
    }
}

/// Standalone incremental compression/decompression codec backed by pure-Rust `flate2` and `ruzstd`.
pub enum StreamCodec {
    /// Incremental `gzip` encoder.
    CompressGzip(GzEncoder<Vec<u8>>),
    /// Incremental `zlib` (`deflate`) encoder.
    CompressDeflate(ZlibEncoder<Vec<u8>>),
    /// Incremental raw `deflate-raw` encoder.
    CompressRaw(DeflateEncoder<Vec<u8>>),
    /// Incremental `zstd` encoder.
    CompressZstd(Box<ZstdStreamEncoder>),
    /// Incremental `gzip` decoder.
    DecompressGzip(GzDecoder<Vec<u8>>),
    /// Incremental `zlib` (`deflate`) decoder.
    DecompressDeflate(ZlibDecoder<Vec<u8>>),
    /// Incremental raw `deflate-raw` decoder.
    DecompressRaw(DeflateDecoder<Vec<u8>>),
    /// Incremental `zstd` decoder.
    DecompressZstd(Box<ZstdStreamDecoder>),
}

impl StreamCodec {
    /// Creates a new incremental codec for the given `mode` and `format` using default settings.
    #[must_use]
    pub fn new(mode: CompressionMode, format: CompressionFormat) -> Self {
        Self::new_with_level(mode, format, None)
    }

    /// Creates a new incremental codec with an optional Zstandard compression level (`1..=22`).
    #[must_use]
    pub fn new_with_level(
        mode: CompressionMode,
        format: CompressionFormat,
        level: Option<u8>,
    ) -> Self {
        match (mode, format) {
            (CompressionMode::Compress, CompressionFormat::Gzip) => {
                Self::CompressGzip(GzEncoder::new(Vec::new(), Compression::default()))
            }
            (CompressionMode::Compress, CompressionFormat::Deflate) => {
                Self::CompressDeflate(ZlibEncoder::new(Vec::new(), Compression::default()))
            }
            (CompressionMode::Compress, CompressionFormat::DeflateRaw) => {
                Self::CompressRaw(DeflateEncoder::new(Vec::new(), Compression::default()))
            }
            (CompressionMode::Compress, CompressionFormat::Zstd) => Self::CompressZstd(Box::new(
                ZstdStreamEncoder::new(level.unwrap_or(DEFAULT_ZSTD_LEVEL)),
            )),
            (CompressionMode::Decompress, CompressionFormat::Gzip) => {
                Self::DecompressGzip(GzDecoder::new(Vec::new()))
            }
            (CompressionMode::Decompress, CompressionFormat::Deflate) => {
                Self::DecompressDeflate(ZlibDecoder::new(Vec::new()))
            }
            (CompressionMode::Decompress, CompressionFormat::DeflateRaw) => {
                Self::DecompressRaw(DeflateDecoder::new(Vec::new()))
            }
            (CompressionMode::Decompress, CompressionFormat::Zstd) => {
                Self::DecompressZstd(Box::new(ZstdStreamDecoder::new()))
            }
        }
    }

    /// Feeds `input_bytes` into the codec, flushes, and returns any newly produced output bytes.
    ///
    /// # Errors
    ///
    /// Returns an error string if the underlying codec rejects the input or fails to flush.
    pub fn write_chunk(&mut self, input_bytes: &[u8]) -> Result<Vec<u8>, String> {
        match self {
            Self::CompressGzip(encoder) => {
                write_and_flush_buffer(encoder, input_bytes, GzEncoder::get_mut)
            }
            Self::CompressDeflate(encoder) => {
                write_and_flush_buffer(encoder, input_bytes, ZlibEncoder::get_mut)
            }
            Self::CompressRaw(encoder) => {
                write_and_flush_buffer(encoder, input_bytes, DeflateEncoder::get_mut)
            }
            Self::CompressZstd(encoder) => Ok(encoder.write_chunk(input_bytes)),
            Self::DecompressGzip(decoder) => {
                write_and_flush_buffer(decoder, input_bytes, GzDecoder::get_mut)
            }
            Self::DecompressDeflate(decoder) => {
                write_and_flush_buffer(decoder, input_bytes, ZlibDecoder::get_mut)
            }
            Self::DecompressRaw(decoder) => {
                write_and_flush_buffer(decoder, input_bytes, DeflateDecoder::get_mut)
            }
            Self::DecompressZstd(decoder) => decoder.write_chunk(input_bytes),
        }
    }

    /// Finalizes the stream and returns any trailing footer or buffered output bytes.
    ///
    /// # Errors
    ///
    /// Returns an error string if the stream is truncated or corrupt.
    pub fn finish(self) -> Result<Vec<u8>, String> {
        let finished_bytes = match self {
            Self::CompressGzip(encoder) => encoder.finish(),
            Self::CompressDeflate(encoder) => encoder.finish(),
            Self::CompressRaw(encoder) => encoder.finish(),
            Self::CompressZstd(encoder) => return Ok(encoder.finish()),
            Self::DecompressGzip(decoder) => decoder.finish(),
            Self::DecompressDeflate(decoder) => decoder.finish(),
            Self::DecompressRaw(decoder) => decoder.finish(),
            Self::DecompressZstd(decoder) => return decoder.finish(),
        };
        finished_bytes.map_err(|io_error| io_error.to_string())
    }
}

fn write_and_flush_buffer<Codec: Write>(
    codec: &mut Codec,
    input_bytes: &[u8],
    buffer_accessor: fn(&mut Codec) -> &mut Vec<u8>,
) -> Result<Vec<u8>, String> {
    codec
        .write_all(input_bytes)
        .map_err(|io_error| io_error.to_string())?;
    codec.flush().map_err(|io_error| io_error.to_string())?;
    Ok(std::mem::take(buffer_accessor(codec)))
}

fn dispatch_compression_value(operation: &str, payload: &Value) -> Result<Value, String> {
    match operation {
        RPC_OPERATION_CREATE => {
            let mode_name = payload
                .get("mode")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing mode".to_owned())?;
            let format_name = payload
                .get("format")
                .and_then(Value::as_str)
                .ok_or_else(|| "Missing format".to_owned())?;
            let mode = CompressionMode::from_name(mode_name)?;
            let format = CompressionFormat::from_name(format_name)?;
            let level = match payload.get("level") {
                None | Some(Value::Null) => None,
                Some(value) => {
                    let raw_level = value
                        .as_i64()
                        .ok_or_else(|| "Compression level must be an integer".to_owned())?;
                    Some(validate_zstd_level(raw_level)?)
                }
            };
            let codec = StreamCodec::new_with_level(mode, format, level);
            let handle_identifier = handle_store().insert(codec);
            Ok(json!({ "id": handle_identifier }))
        }
        RPC_OPERATION_DROP => {
            if let Some(handle_identifier) = payload.get("id").and_then(Value::as_u64) {
                let _ = handle_store().remove(handle_identifier);
            }
            Ok(json!(null))
        }
        unknown_operation => Err(format!("Unknown compression op: {unknown_operation}")),
    }
}

fn dispatch_compression_binary_value(
    operation: &str,
    payload: &Value,
    input_bytes: &[u8],
) -> BinaryRpcResult {
    let handle_identifier = payload
        .get("id")
        .and_then(Value::as_u64)
        .ok_or_else(|| InteropError::type_error("Missing handle id"))?;

    match operation {
        RPC_OPERATION_WRITE => handle_store()
            .with_entry_mut(handle_identifier, |codec| codec.write_chunk(input_bytes))
            .ok_or_else(|| InteropError::type_error("Compression handle already closed"))?
            .map_err(InteropError::type_error),
        RPC_OPERATION_FINISH => {
            let codec = handle_store()
                .remove(handle_identifier)
                .ok_or_else(|| InteropError::type_error("Compression handle already closed"))?;
            codec.finish().map_err(InteropError::type_error)
        }
        unknown_operation => Err(InteropError::type_error(format!(
            "Unknown binary compression op: {unknown_operation}"
        ))),
    }
}

define_host_channel!(
    register_fn = ttunlov_register_compression,
    binding_name = c"compression_call",
    handler = handle_compression_rpc,
    binary_binding_name = c"compression_binary_call",
    binary_handler = handle_compression_binary_rpc,
);

fn handle_compression_rpc(request: &mut RpcRequest<'_>) -> RpcResult {
    dispatch_compression_value(request.operation, &request.payload)
        .map_err(InteropError::type_error)
}

fn handle_compression_binary_rpc(request: &mut RpcRequest<'_>) -> BinaryRpcResult {
    dispatch_compression_binary_value(request.operation, &request.payload, request.bytes)
}

fn handle_store() -> &'static HandleTable<StreamCodec> {
    static HANDLE_STORE: OnceLock<HandleTable<StreamCodec>> = OnceLock::new();
    HANDLE_STORE.get_or_init(HandleTable::new)
}

#[cfg(test)]
mod tests;
