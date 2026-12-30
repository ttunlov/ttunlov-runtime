use serde_json::{Value, json};
use ttunlov_host_runtime::NativeRegistry;

use super::{
    CompressionFormat, CompressionMode, StreamCodec, dispatch_compression_binary_value,
    dispatch_compression_value, ttunlov_register_compression,
};

const GZIP_MAGIC_HEADER: [u8; 2] = [0x1f, 0x8b];
const ZSTD_MAGIC_HEADER: [u8; 4] = [0x28, 0xb5, 0x2f, 0xfd];
const SAMPLE_REPEAT_COUNT: usize = 12;

#[test]
fn registers_compression_rpc_binding() {
    let mut native_registry = NativeRegistry::new();
    // SAFETY: `native_registry` is valid for the call duration.
    unsafe { ttunlov_register_compression(native_registry.as_raw_ptr()) };
    assert!(native_registry.contains("compression_call"));
    assert!(native_registry.contains("compression_binary_call"));
}

#[test]
fn round_trips_gzip_deflate_and_deflate_raw() {
    let sample_bytes = b"hello ttunlov compression streams! ".repeat(SAMPLE_REPEAT_COUNT);
    for format_name in ["gzip", "deflate", "deflate-raw", "zstd"] {
        let create_compressor_response: Value = dispatch_compression_value(
            "create",
            &json!({ "mode": "compress", "format": format_name }),
        )
        .expect("create compressor");
        let compressor_identifier = create_compressor_response["id"].as_u64().expect("id");

        let mut compressed_bytes = dispatch_compression_binary_value(
            "write",
            &json!({ "id": compressor_identifier }),
            &sample_bytes,
        )
        .expect("write");
        compressed_bytes.extend_from_slice(
            &dispatch_compression_binary_value(
                "finish",
                &json!({ "id": compressor_identifier }),
                &[],
            )
            .expect("finish"),
        );
        assert!(compressed_bytes.len() < sample_bytes.len());
        if format_name == "gzip" {
            assert_eq!(&compressed_bytes[..2], &GZIP_MAGIC_HEADER);
        } else if format_name == "zstd" {
            assert_eq!(&compressed_bytes[..4], &ZSTD_MAGIC_HEADER);
        }

        let create_decompressor_response: Value = dispatch_compression_value(
            "create",
            &json!({ "mode": "decompress", "format": format_name }),
        )
        .expect("create decompressor");
        let decompressor_identifier = create_decompressor_response["id"].as_u64().expect("id");

        let mut decompressed_bytes = dispatch_compression_binary_value(
            "write",
            &json!({ "id": decompressor_identifier }),
            &compressed_bytes,
        )
        .expect("decompress write");
        decompressed_bytes.extend_from_slice(
            &dispatch_compression_binary_value(
                "finish",
                &json!({ "id": decompressor_identifier }),
                &[],
            )
            .expect("decompress finish"),
        );
        assert_eq!(decompressed_bytes.as_slice(), sample_bytes.as_slice());
    }
}

#[test]
fn round_trips_empty_payload_across_all_formats() {
    for format in [
        CompressionFormat::Gzip,
        CompressionFormat::Deflate,
        CompressionFormat::DeflateRaw,
        CompressionFormat::Zstd,
    ] {
        let mut compressor = StreamCodec::new(CompressionMode::Compress, format);
        let mut compressed_bytes = compressor.write_chunk(&[]).expect("compress empty");
        compressed_bytes.extend_from_slice(&compressor.finish().expect("finish compress"));

        let mut decompressor = StreamCodec::new(CompressionMode::Decompress, format);
        let mut decompressed_bytes = decompressor
            .write_chunk(&compressed_bytes)
            .expect("decompress empty");
        decompressed_bytes.extend_from_slice(&decompressor.finish().expect("finish decompress"));

        assert_eq!(decompressed_bytes, [] as [u8; 0]);
    }
}

#[test]
fn rejects_corrupt_compressed_input() {
    let corrupt_payload = [0xff_u8, 0x00, 0xab, 0xcd, 0xef];
    for format in [
        CompressionFormat::Gzip,
        CompressionFormat::Deflate,
        CompressionFormat::DeflateRaw,
        CompressionFormat::Zstd,
    ] {
        let mut decompressor = StreamCodec::new(CompressionMode::Decompress, format);
        let chunk_outcome = decompressor.write_chunk(&corrupt_payload);
        let final_outcome = match chunk_outcome {
            Ok(_) => decompressor.finish(),
            Err(error) => Err(error),
        };
        assert!(final_outcome.is_err(), "{format:?} accepted corrupt input");
    }
}

#[test]
fn rejects_invalid_rpc_format_mode_and_json_write_op() {
    assert!(
        dispatch_compression_value("create", &json!({ "mode": "compress", "format": "brotli" }))
            .is_err()
    );
    assert!(
        dispatch_compression_value("create", &json!({ "mode": "explode", "format": "gzip" }))
            .is_err()
    );
    let created_response: Value =
        dispatch_compression_value("create", &json!({ "mode": "compress", "format": "gzip" }))
            .expect("create");
    let handle_identifier = created_response["id"].as_u64().expect("id");

    assert!(
        dispatch_compression_value("write", &json!({ "id": handle_identifier, "hex": "6162" }),)
            .is_err()
    );
    assert!(dispatch_compression_value("finish", &json!({ "id": handle_identifier })).is_err());
    let _ = dispatch_compression_value("drop", &json!({ "id": handle_identifier })).expect("drop");
}

#[test]
fn zstd_decodes_byte_by_byte_and_rejects_invalid_levels() {
    let payload = b"streaming zstd chunk boundary test ".repeat(40);
    let mut compressor =
        StreamCodec::new_with_level(CompressionMode::Compress, CompressionFormat::Zstd, Some(3));
    let mut compressed = compressor.write_chunk(&payload[..17]).expect("chunk 1");
    compressed.extend_from_slice(&compressor.write_chunk(&payload[17..]).expect("chunk 2"));
    compressed.extend_from_slice(&compressor.finish().expect("finish"));

    let mut decompressor = StreamCodec::new(CompressionMode::Decompress, CompressionFormat::Zstd);
    let mut restored = Vec::new();
    for byte in &compressed {
        restored.extend_from_slice(
            &decompressor
                .write_chunk(std::slice::from_ref(byte))
                .expect("decode single byte"),
        );
    }
    restored.extend_from_slice(&decompressor.finish().expect("finish decode"));
    assert_eq!(restored, payload);

    assert!(
        dispatch_compression_value(
            "create",
            &json!({ "mode": "compress", "format": "zstd", "level": 0 }),
        )
        .is_err()
    );
    assert!(
        dispatch_compression_value(
            "create",
            &json!({ "mode": "compress", "format": "zstd", "level": 23 }),
        )
        .is_err()
    );
}
