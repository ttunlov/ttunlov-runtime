/**
 * `ttunlov:encoding/_internal/block-streams`: Shared block-buffering encode
 * and decode stream transformers for `ttunlov:encoding/*` modules. Not part of
 * the public API surface.
 *
 * @module
 * @internal
 */

import { concatBytes } from "ttunlov:bytes/buffer";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";

/**
 * Optional framing hooks for `createBlockEncodeStream()`.
 */
export interface BlockEncodeStreamOptions {
  /** String emitted once before the first encoded output chunk (or on flush for empty input). */
  readonly header?: string;
  /** Produces an optional suffix appended during stream flush (such as a checksum symbol). */
  readonly flushSuffix?: () => string;
}

/**
 * Optional framing hooks for `createBlockDecoder()` and `createBlockDecodeStream()`.
 */
export interface BlockDecodeOptions {
  /** Minimum number of trailing characters held back until flush. */
  readonly retainedTrailingCharacters?: number;
  /** Custom decoder invoked during flush for retained trailing characters. */
  readonly decodeFlush?: (trailing: string) => Uint8Array;
}

/**
 * Creates a stateless `TransformStream` that encodes each non-empty
 * `Uint8Array` or UTF-8 `string` chunk with `encodeBytes`.
 *
 * @param encodeBytes Encoder function invoked for each non-empty byte chunk.
 * @returns `TransformStream` emitting encoded string chunks.
 */
export function createByteEncodeStream(
  encodeBytes: (bytes: Readonly<Uint8Array>) => string,
): TransformStream<Readonly<Uint8Array> | string, string> {
  return new TransformStream<Readonly<Uint8Array> | string, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      const chunkBytes = typeof chunk === "string" ? encodeUTF8Text(chunk) : chunk;
      if (chunkBytes.byteLength > 0) {
        controller.enqueue(encodeBytes(chunkBytes));
      }
    },
  });
}

/**
 * Creates a `TransformStream` that buffers incoming `Uint8Array` or UTF-8
 * `string` chunks into complete `blockBytes`-sized chunks before invoking
 * `encodeBlock`, flushing any trailing remainder when the stream closes.
 *
 * @param blockBytes Fixed byte block size required per encoded output unit.
 * @param encodeBlock Encoder function for a complete or trailing byte block.
 * @param options Optional header prefix and flush suffix hooks.
 * @returns `TransformStream` emitting encoded string chunks.
 */
export function createBlockEncodeStream(
  blockBytes: number,
  encodeBlock: (bytes: Readonly<Uint8Array>) => string,
  options?: BlockEncodeStreamOptions,
): TransformStream<Readonly<Uint8Array> | string, string> {
  let pendingBytes: Readonly<Uint8Array> = new Uint8Array(0);
  let hasEmittedHeader = options?.header === undefined;

  function emitHeaderIfPending(controller: TransformStreamDefaultController<string>): void {
    if (!hasEmittedHeader && options?.header !== undefined) {
      hasEmittedHeader = true;
      controller.enqueue(options.header);
    }
  }

  return new TransformStream<Readonly<Uint8Array> | string, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      const chunkBytes = typeof chunk === "string" ? encodeUTF8Text(chunk) : chunk;
      if (chunkBytes.byteLength === 0) {
        return;
      }
      emitHeaderIfPending(controller);
      const combined =
        pendingBytes.byteLength > 0 ? concatBytes([pendingBytes, chunkBytes]) : chunkBytes;
      const remainder = combined.byteLength % blockBytes;
      const completeLength = combined.byteLength - remainder;

      if (completeLength > 0) {
        controller.enqueue(encodeBlock(combined.subarray(0, completeLength)));
      }
      pendingBytes = remainder > 0 ? combined.slice(completeLength) : new Uint8Array(0);
    },
    flush(controller: TransformStreamDefaultController<string>) {
      emitHeaderIfPending(controller);
      let trailingOutput = "";
      if (pendingBytes.byteLength > 0) {
        const trailingBytes = pendingBytes;
        pendingBytes = new Uint8Array(0);
        trailingOutput = encodeBlock(trailingBytes);
      }
      if (options?.flushSuffix !== undefined) {
        trailingOutput += options.flushSuffix();
      }
      if (trailingOutput.length > 0) {
        controller.enqueue(trailingOutput);
      }
    },
  });
}

/**
 * Creates a composable `Transformer` that optionally strips characters matching
 * `stripPattern`, buffers incoming text into complete `blockCharacters`-sized
 * chunks, and decodes any trailing remainder on flush (forwarding decode errors
 * to `controller.error`).
 *
 * @param blockCharacters Fixed character group size per decoded block.
 * @param decodeBlock Decoder function for a complete or trailing character block.
 * @param stripPattern Optional regular expression for characters ignored during decoding.
 * @param options Optional trailing retention and custom flush decoder hooks.
 * @returns Composable `Transformer` emitting decoded byte buffers.
 */
export function createBlockDecoder(
  blockCharacters: number,
  decodeBlock: (encoded: string) => Uint8Array,
  stripPattern?: Readonly<RegExp>,
  options?: BlockDecodeOptions,
): Transformer<string, Uint8Array> {
  let pendingCharacters = "";
  const retainedCount = options?.retainedTrailingCharacters ?? 0;

  return {
    transform(chunk, controller: TransformStreamDefaultController<Uint8Array>) {
      const cleaned = stripPattern === undefined ? chunk : chunk.replace(stripPattern, "");
      if (cleaned.length === 0) {
        return;
      }
      const combined = pendingCharacters + cleaned;
      const decodableLength =
        retainedCount > 0 ? Math.max(0, combined.length - retainedCount) : combined.length;
      const completeLength = decodableLength - (decodableLength % blockCharacters);

      if (completeLength > 0) {
        controller.enqueue(decodeBlock(combined.slice(0, completeLength)));
      }
      pendingCharacters = combined.slice(completeLength);
    },
    flush(controller: TransformStreamDefaultController<Uint8Array>) {
      const trailingCharacters = pendingCharacters;
      pendingCharacters = "";
      if (trailingCharacters.length === 0 && options?.decodeFlush === undefined) {
        return;
      }
      try {
        const decoded =
          options?.decodeFlush === undefined
            ? decodeBlock(trailingCharacters)
            : options.decodeFlush(trailingCharacters);
        if (decoded.byteLength > 0) {
          controller.enqueue(decoded);
        }
      } catch (error) {
        controller.error(error);
      }
    },
  };
}

/**
 * Creates a `TransformStream` wrapping `createBlockDecoder()`.
 *
 * @param blockCharacters Fixed character group size per decoded block.
 * @param decodeBlock Decoder function for a complete or trailing character block.
 * @param stripPattern Optional regular expression for characters ignored during decoding.
 * @param options Optional trailing retention and custom flush decoder hooks.
 * @returns `TransformStream` emitting decoded byte buffers.
 */
export function createBlockDecodeStream(
  blockCharacters: number,
  decodeBlock: (encoded: string) => Uint8Array,
  stripPattern?: Readonly<RegExp>,
  options?: BlockDecodeOptions,
): TransformStream<string, Uint8Array> {
  return new TransformStream<string, Uint8Array>(
    createBlockDecoder(blockCharacters, decodeBlock, stripPattern, options),
  );
}
