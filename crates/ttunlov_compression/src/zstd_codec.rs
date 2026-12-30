//! Incremental pure-Rust Zstandard (`zstd`) encoder and decoder backed by `ruzstd`.

use std::io::Read;

use ruzstd::decoding::{BlockDecodingStrategy, FrameDecoder};
use ruzstd::encoding::{CompressionLevel, compress_to_vec};

const ZSTD_FRAME_MAGIC: u32 = 0xFD2F_B528;
const ZSTD_SKIPPABLE_MAGIC_START: u32 = 0x184D_2A50;
const ZSTD_SKIPPABLE_MAGIC_END: u32 = 0x184D_2A5F;
const ZSTD_BLOCK_TYPE_RLE: u32 = 1;
const ZSTD_BLOCK_TYPE_RESERVED: u32 = 3;
const ENCODER_FLUSH_THRESHOLD_BYTES: usize = 256 * 1024;

/// Minimum supported Zstandard compression level.
pub const MINIMUM_ZSTD_LEVEL: u8 = 1;
/// Default Zstandard compression level.
pub const DEFAULT_ZSTD_LEVEL: u8 = 3;
/// Maximum supported Zstandard compression level.
pub const MAXIMUM_ZSTD_LEVEL: u8 = 22;

/// Validates a numeric Zstandard compression level (`1..=22`).
///
/// # Errors
///
/// Returns an error string when `level` is outside `1..=22`.
pub fn validate_zstd_level(level: i64) -> Result<u8, String> {
    if !(i64::from(MINIMUM_ZSTD_LEVEL)..=i64::from(MAXIMUM_ZSTD_LEVEL)).contains(&level) {
        return Err(format!(
            "Zstandard compression level must be an integer between {MINIMUM_ZSTD_LEVEL} and {MAXIMUM_ZSTD_LEVEL}, got {level}"
        ));
    }
    u8::try_from(level).map_err(|_| format!("Invalid Zstandard compression level: {level}"))
}

/// Incremental Zstandard frame encoder emitting one or more concatenated RFC 8878 frames.
pub struct ZstdStreamEncoder {
    pending_input: Vec<u8>,
    has_emitted_frame: bool,
    compression_level: CompressionLevel,
}

impl ZstdStreamEncoder {
    /// Creates a new incremental Zstandard encoder for the validated `level` (`1..=22`).
    #[must_use]
    pub fn new(_level: u8) -> Self {
        Self {
            pending_input: Vec::new(),
            has_emitted_frame: false,
            // `ruzstd` 0.9 implements `CompressionLevel::Fastest` for compressed frames.
            compression_level: CompressionLevel::Fastest,
        }
    }

    /// Buffers `input_bytes` and emits a compressed frame whenever the buffer reaches the threshold.
    pub fn write_chunk(&mut self, input_bytes: &[u8]) -> Vec<u8> {
        if input_bytes.is_empty() {
            return Vec::new();
        }
        self.pending_input.extend_from_slice(input_bytes);
        if self.pending_input.len() >= ENCODER_FLUSH_THRESHOLD_BYTES {
            let chunk = std::mem::take(&mut self.pending_input);
            self.has_emitted_frame = true;
            return compress_to_vec(chunk.as_slice(), self.compression_level);
        }
        Vec::new()
    }

    /// Flushes any remaining buffered input as a final Zstandard frame (or an empty frame if no data was written).
    #[must_use]
    pub fn finish(self) -> Vec<u8> {
        if self.pending_input.is_empty() && self.has_emitted_frame {
            return Vec::new();
        }
        compress_to_vec(self.pending_input.as_slice(), self.compression_level)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum DecoderPhase {
    ExpectingFrameHeader,
    DecodingBlocks { has_content_checksum: bool },
    SkippingFrame { remaining_bytes: usize },
}

/// Incremental Zstandard decoder supporting arbitrary chunk boundaries, multi-frame streams, and skippable frames.
pub struct ZstdStreamDecoder {
    frame_decoder: FrameDecoder,
    pending_input: Vec<u8>,
    phase: DecoderPhase,
    saw_any_frame: bool,
}

impl ZstdStreamDecoder {
    /// Creates a new incremental Zstandard decoder.
    #[must_use]
    pub fn new() -> Self {
        Self {
            frame_decoder: FrameDecoder::new(),
            pending_input: Vec::new(),
            phase: DecoderPhase::ExpectingFrameHeader,
            saw_any_frame: false,
        }
    }

    /// Feeds compressed `input_bytes` and decodes all complete Zstandard blocks currently available.
    ///
    /// # Errors
    ///
    /// Returns an error string when the stream contains invalid magic, headers, blocks, or checksums.
    pub fn write_chunk(&mut self, input_bytes: &[u8]) -> Result<Vec<u8>, String> {
        if !input_bytes.is_empty() {
            self.pending_input.extend_from_slice(input_bytes);
        }
        let mut decoded_output = Vec::new();
        self.drain_available(&mut decoded_output)?;
        Ok(decoded_output)
    }

    /// Finalizes decompression, rejecting empty or truncated Zstandard streams.
    ///
    /// # Errors
    ///
    /// Returns an error string when the stream is truncated, empty, or contains trailing corrupt bytes.
    pub fn finish(mut self) -> Result<Vec<u8>, String> {
        let mut decoded_output = Vec::new();
        self.drain_available(&mut decoded_output)?;
        if !self.pending_input.is_empty() {
            return Err("Truncated or corrupt Zstandard frame".to_owned());
        }
        match self.phase {
            DecoderPhase::ExpectingFrameHeader if self.saw_any_frame => Ok(decoded_output),
            DecoderPhase::ExpectingFrameHeader => Err("Empty Zstandard input stream".to_owned()),
            DecoderPhase::DecodingBlocks { .. } | DecoderPhase::SkippingFrame { .. } => {
                Err("Truncated Zstandard frame".to_owned())
            }
        }
    }

    fn drain_available(&mut self, decoded_output: &mut Vec<u8>) -> Result<(), String> {
        loop {
            match self.phase {
                DecoderPhase::ExpectingFrameHeader => {
                    if !self.try_start_next_frame()? {
                        break;
                    }
                }
                DecoderPhase::SkippingFrame { remaining_bytes } => {
                    let available = self.pending_input.len().min(remaining_bytes);
                    self.pending_input.drain(..available);
                    let next_remaining = remaining_bytes - available;
                    if next_remaining == 0 {
                        self.phase = DecoderPhase::ExpectingFrameHeader;
                    } else {
                        self.phase = DecoderPhase::SkippingFrame {
                            remaining_bytes: next_remaining,
                        };
                        break;
                    }
                }
                DecoderPhase::DecodingBlocks {
                    has_content_checksum,
                } => {
                    if !self.try_decode_next_block(has_content_checksum, decoded_output)? {
                        break;
                    }
                }
            }
        }
        Ok(())
    }

    fn try_start_next_frame(&mut self) -> Result<bool, String> {
        if self.pending_input.len() < 4 {
            return Ok(false);
        }
        let magic = u32::from_le_bytes([
            self.pending_input[0],
            self.pending_input[1],
            self.pending_input[2],
            self.pending_input[3],
        ]);
        if (ZSTD_SKIPPABLE_MAGIC_START..=ZSTD_SKIPPABLE_MAGIC_END).contains(&magic) {
            if self.pending_input.len() < 8 {
                return Ok(false);
            }
            let skip_size = u32::from_le_bytes([
                self.pending_input[4],
                self.pending_input[5],
                self.pending_input[6],
                self.pending_input[7],
            ]) as usize;
            self.pending_input.drain(..8);
            self.saw_any_frame = true;
            self.phase = DecoderPhase::SkippingFrame {
                remaining_bytes: skip_size,
            };
            return Ok(true);
        }
        if magic != ZSTD_FRAME_MAGIC {
            return Err(format!("Invalid Zstandard frame magic: 0x{magic:08x}"));
        }
        if self.pending_input.len() < 5 {
            return Ok(false);
        }
        let descriptor = self.pending_input[4];
        let (header_byte_length, has_content_checksum) = inspect_frame_header(descriptor);
        if self.pending_input.len() < header_byte_length {
            return Ok(false);
        }
        let total_before = self.pending_input.len();
        let mut slice = self.pending_input.as_slice();
        self.frame_decoder
            .reset(&mut slice)
            .map_err(|error| format!("Invalid Zstandard frame header: {error}"))?;
        let consumed = total_before - slice.len();
        self.pending_input.drain(..consumed);
        self.saw_any_frame = true;
        self.phase = DecoderPhase::DecodingBlocks {
            has_content_checksum,
        };
        Ok(true)
    }

    fn try_decode_next_block(
        &mut self,
        has_content_checksum: bool,
        decoded_output: &mut Vec<u8>,
    ) -> Result<bool, String> {
        if self.pending_input.len() < 3 {
            return Ok(false);
        }
        let header_bits = u32::from(self.pending_input[0])
            | (u32::from(self.pending_input[1]) << 8)
            | (u32::from(self.pending_input[2]) << 16);
        let is_last_block = (header_bits & 1) != 0;
        let block_type = (header_bits >> 1) & 3;
        if block_type == ZSTD_BLOCK_TYPE_RESERVED {
            return Err("Invalid Zstandard reserved block type".to_owned());
        }
        let block_size = (header_bits >> 3) as usize;
        let payload_bytes = if block_type == ZSTD_BLOCK_TYPE_RLE {
            1
        } else {
            block_size
        };
        let checksum_bytes = if is_last_block && has_content_checksum {
            4
        } else {
            0
        };
        let required_bytes = 3usize
            .checked_add(payload_bytes)
            .and_then(|value| value.checked_add(checksum_bytes))
            .ok_or_else(|| "Zstandard block size overflow".to_owned())?;
        if self.pending_input.len() < required_bytes {
            return Ok(false);
        }

        let total_before = self.pending_input.len();
        let mut slice = self.pending_input.as_slice();
        self.frame_decoder
            .decode_blocks(&mut slice, BlockDecodingStrategy::UptoBlocks(1))
            .map_err(|error| format!("Failed to decode Zstandard block: {error}"))?;
        let consumed = total_before - slice.len();
        self.pending_input.drain(..consumed);

        self.collect_decoded_bytes(decoded_output)?;

        if self.frame_decoder.is_finished() {
            if has_content_checksum
                && let (Some(expected), Some(actual)) = (
                    self.frame_decoder.get_checksum_from_data(),
                    self.frame_decoder.get_calculated_checksum(),
                )
                && expected != actual
            {
                return Err(format!(
                    "Zstandard content checksum mismatch: expected 0x{expected:08x}, got 0x{actual:08x}"
                ));
            }
            self.phase = DecoderPhase::ExpectingFrameHeader;
        }
        Ok(true)
    }

    fn collect_decoded_bytes(&mut self, decoded_output: &mut Vec<u8>) -> Result<(), String> {
        let mut scratch = [0_u8; 16_384];
        while self.frame_decoder.can_collect() > 0 {
            let bytes_read = self
                .frame_decoder
                .read(&mut scratch)
                .map_err(|error| format!("Failed to read decoded Zstandard bytes: {error}"))?;
            if bytes_read == 0 {
                break;
            }
            decoded_output.extend_from_slice(&scratch[..bytes_read]);
        }
        Ok(())
    }
}

fn inspect_frame_header(descriptor: u8) -> (usize, bool) {
    let single_segment = (descriptor & 0x20) != 0;
    let has_content_checksum = (descriptor & 0x04) != 0;
    let dictionary_id_bytes = match descriptor & 0x03 {
        0 => 0,
        1 => 1,
        2 => 2,
        _ => 4,
    };
    let frame_content_size_bytes = match (descriptor >> 6, single_segment) {
        (0, false) => 0,
        (0, true) => 1,
        (1, _) => 2,
        (2, _) => 4,
        _ => 8,
    };
    let window_descriptor_bytes = usize::from(!single_segment);
    let total_length = 5 + window_descriptor_bytes + dictionary_id_bytes + frame_content_size_bytes;
    (total_length, has_content_checksum)
}
