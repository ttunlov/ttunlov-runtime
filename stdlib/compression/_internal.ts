/**
 * `ttunlov:compression/_internal`: Shared native compression bridge helpers for
 * `ttunlov:compression/*` modules and `stdlib/web/compression.ts`. Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */

import { concatBytes } from "ttunlov:bytes/buffer";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { UnsupportedPlatformError } from "ttunlov:shared/errors";

declare const $ttunlov_compression_bridge: __TtunlovHostChannelBridge | undefined;

/** Supported compression container formats backed by the native Rust bridge. */
export type CompressionCodecFormat = "gzip" | "deflate" | "deflate-raw" | "zstd";

type CompressionCodecMode = "compress" | "decompress";

interface CompressionCreateResponse {
  readonly id: number;
}

interface CompressionHostChannel {
  call<ResultType = unknown>(operation: string, payload?: unknown): ResultType;
  callBinary(
    operation: string,
    payload?: unknown,
    inputBytes?: ArrayBufferView | Readonly<ArrayBuffer>,
  ): Uint8Array<ArrayBuffer>;
}

let cachedCompressionHostChannel: CompressionHostChannel | null | undefined;

function requireCompressionHostChannel(): CompressionHostChannel {
  if (cachedCompressionHostChannel === undefined) {
    cachedCompressionHostChannel =
      typeof $ttunlov_compression_bridge !== "undefined" &&
      typeof $ttunlov_create_host_channel === "function"
        ? $ttunlov_create_host_channel($ttunlov_compression_bridge)
        : null;
  }
  if (cachedCompressionHostChannel === null) {
    throw new UnsupportedPlatformError("Native compression host bridge is not available");
  }
  return cachedCompressionHostChannel;
}

function assertSupportedFormat(format: CompressionCodecFormat): void {
  if (format !== "gzip" && format !== "deflate" && format !== "deflate-raw" && format !== "zstd") {
    throw new TypeError(`Unsupported compression format: ${String(format)}`);
  }
}

function assertOptionalLevel(level: number | undefined): void {
  if (level === undefined) {
    return;
  }
  if (!Number.isInteger(level) || level < 1 || level > 22) {
    throw new RangeError(`Compression level must be an integer between 1 and 22, got ${level}`);
  }
}

function runFormatCodecBytes(
  mode: CompressionCodecMode,
  format: CompressionCodecFormat,
  input: Readonly<Uint8Array> | string,
  level?: number,
): Uint8Array<ArrayBuffer> {
  assertSupportedFormat(format);
  assertOptionalLevel(level);
  const channel = requireCompressionHostChannel();
  const inputBytes = typeof input === "string" ? encodeUTF8Text(input) : input;
  const created = channel.call<CompressionCreateResponse>("create", {
    mode,
    format,
    ...(level === undefined ? {} : { level }),
  });
  const handlePayload = { id: created.id };
  let isFinished = false;
  const outputChunks: Uint8Array[] = [];
  try {
    if (inputBytes.byteLength > 0) {
      const writtenChunk = channel.callBinary("write", handlePayload, inputBytes);
      if (writtenChunk.byteLength > 0) {
        outputChunks.push(writtenChunk);
      }
    }
    isFinished = true;
    const finalChunk = channel.callBinary("finish", handlePayload);
    if (finalChunk.byteLength > 0) {
      outputChunks.push(finalChunk);
    }
    return concatBytes(outputChunks);
  } finally {
    if (!isFinished) {
      channel.call<unknown>("drop", handlePayload);
    }
  }
}

function createCompressionTransformHandlers(
  channel: Readonly<CompressionHostChannel>,
  handleIdentifier: number,
): Transformer<
  Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
  Uint8Array<ArrayBuffer>
> {
  let isClosed = false;
  const handlePayload = { id: handleIdentifier };

  return {
    transform(
      chunk: Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
      controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>,
    ): void {
      if (isClosed) {
        throw new TypeError("Compression stream already closed");
      }
      const inputBytes = typeof chunk === "string" ? encodeUTF8Text(chunk) : chunk;
      if (inputBytes.byteLength === 0) {
        return;
      }
      const outputBytes = channel.callBinary("write", handlePayload, inputBytes);
      if (outputBytes.byteLength > 0) {
        controller.enqueue(outputBytes);
      }
    },
    flush(controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>): void {
      if (isClosed) {
        return;
      }
      isClosed = true;
      const outputBytes = channel.callBinary("finish", handlePayload);
      if (outputBytes.byteLength > 0) {
        controller.enqueue(outputBytes);
      }
    },
    cancel(): void {
      if (isClosed) {
        return;
      }
      isClosed = true;
      channel.call<unknown>("drop", handlePayload);
    },
  };
}

/**
 * Synchronously compresses bytes or a UTF-8 string using `format`.
 */
export function compressFormatBytes(
  format: CompressionCodecFormat,
  input: Readonly<Uint8Array> | string,
  level?: number,
): Uint8Array<ArrayBuffer> {
  return runFormatCodecBytes("compress", format, input, level);
}

/**
 * Synchronously decompresses `format`-encoded bytes into an owned
 * `Uint8Array<ArrayBuffer>`.
 */
export function decompressFormatBytes(
  format: CompressionCodecFormat,
  input: Readonly<Uint8Array>,
): Uint8Array<ArrayBuffer> {
  return runFormatCodecBytes("decompress", format, input);
}

/**
 * Creates a streaming compressor `TransformStream` for `format`.
 */
export function createFormatCompressStream(
  format: CompressionCodecFormat,
  level?: number,
): TransformStream<
  Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
  Uint8Array<ArrayBuffer>
> {
  assertSupportedFormat(format);
  assertOptionalLevel(level);
  const channel = requireCompressionHostChannel();
  const created = channel.call<CompressionCreateResponse>("create", {
    mode: "compress",
    format,
    ...(level === undefined ? {} : { level }),
  });
  return new TransformStream<
    Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView | string,
    Uint8Array<ArrayBuffer>
  >(createCompressionTransformHandlers(channel, created.id));
}

/**
 * Creates a streaming decompressor `TransformStream` for `format`.
 */
export function createFormatDecompressStream(
  format: CompressionCodecFormat,
): TransformStream<Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView, Uint8Array<ArrayBuffer>> {
  assertSupportedFormat(format);
  const channel = requireCompressionHostChannel();
  const created = channel.call<CompressionCreateResponse>("create", {
    mode: "decompress",
    format,
  });
  return new TransformStream<
    Readonly<Uint8Array> | ArrayBuffer | ArrayBufferView,
    Uint8Array<ArrayBuffer>
  >(createCompressionTransformHandlers(channel, created.id));
}
