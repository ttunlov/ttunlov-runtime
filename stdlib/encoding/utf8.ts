/**
 * `ttunlov:encoding/utf8`: UTF-8 text encoding and decoding for `string`,
 * `Uint8Array`, and `TransformStream` pipelines with strict (fatal) validation
 * by default.
 */

let cachedUTF8Encoder: TextEncoder | null = null;
const cachedUTF8Decoders: (TextDecoder | undefined)[] = [
  undefined,
  undefined,
  undefined,
  undefined,
];

function getUTF8Encoder(): TextEncoder {
  if (cachedUTF8Encoder === null) {
    cachedUTF8Encoder = new TextEncoder();
  }
  return cachedUTF8Encoder;
}

function getUTF8Decoder(fatal: boolean, ignoreBOM: boolean): TextDecoder {
  const slotIndex = (fatal ? 2 : 0) | (ignoreBOM ? 1 : 0);
  let decoder = cachedUTF8Decoders[slotIndex];
  if (decoder === undefined) {
    decoder = new TextDecoder("utf-8", { fatal, ignoreBOM });
    cachedUTF8Decoders[slotIndex] = decoder;
  }
  return decoder;
}

/**
 * Options controlling UTF-8 byte decoding.
 *
 * @example
 * ```ts
 * import type { UTF8DecodeOptions } from "ttunlov:encoding/utf8";
 *
 * const options: UTF8DecodeOptions = { fatal: false, ignoreBOM: true };
 * ```
 */
export interface UTF8DecodeOptions {
  /**
   * Throw `TypeError` on invalid UTF-8 byte sequences instead of emitting U+FFFD.
   *
   * @default `true`
   */
  readonly fatal?: boolean;
  /**
   * Preserve a leading UTF-8 Byte Order Mark (`0xEF 0xBB 0xBF`) instead of stripping it.
   *
   * @default `false`
   */
  readonly ignoreBOM?: boolean;
}

/**
 * Encodes a string into UTF-8 bytes.
 *
 * @param text String to encode as UTF-8.
 * @returns Newly allocated UTF-8 byte buffer.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/utf8";
 *
 * const bytes = encodeText("héllo 🚀");
 * ```
 */
export function encodeText(text: string): Uint8Array<ArrayBuffer> {
  return getUTF8Encoder().encode(text) as Uint8Array<ArrayBuffer>;
}

/**
 * Decodes UTF-8 bytes into a string.
 *
 * Strict (`fatal: true`) by default unless `{ fatal: false }` is passed.
 *
 * @param bytes UTF-8 byte buffer to decode.
 * @param options Optional decoding controls (`fatal`, `ignoreBOM`).
 * @returns Decoded string.
 * @throws `TypeError` When `fatal` is `true` (default) and `bytes` contains invalid UTF-8.
 *
 * @example
 * ```ts
 * import { decodeBytes, encodeText } from "ttunlov:encoding/utf8";
 *
 * const text = decodeBytes(encodeText("hello"));
 * ```
 */
export function decodeBytes(bytes: Readonly<Uint8Array>, options?: UTF8DecodeOptions): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  const fatal = options?.fatal ?? true;
  const ignoreBOM = options?.ignoreBOM ?? false;
  return getUTF8Decoder(fatal, ignoreBOM).decode(bytes);
}

/**
 * Creates a `TransformStream` that incrementally encodes `string` chunks into
 * UTF-8 `Uint8Array` buffers.
 *
 * @returns `TransformStream` converting string chunks into UTF-8 byte buffers.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/utf8";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  const encoder = getUTF8Encoder();
  return new TransformStream<string, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>) {
      if (chunk.length > 0) {
        controller.enqueue(encoder.encode(chunk) as Uint8Array<ArrayBuffer>);
      }
    },
  });
}

/**
 * Creates a `TransformStream` that incrementally decodes UTF-8 `Uint8Array`
 * chunks into strings, preserving multi-byte sequences split across chunk
 * boundaries.
 *
 * @param options Optional decoding controls (`fatal`, `ignoreBOM`).
 * @returns `TransformStream` converting UTF-8 byte buffers into strings.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/utf8";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(
  options?: UTF8DecodeOptions,
): TransformStream<Readonly<Uint8Array>, string> {
  const decoder = new TextDecoder("utf-8", {
    fatal: options?.fatal ?? true,
    ignoreBOM: options?.ignoreBOM ?? false,
  });

  return new TransformStream<Readonly<Uint8Array>, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      if (chunk.byteLength === 0) {
        return;
      }
      const decoded = decoder.decode(chunk, { stream: true });
      if (decoded.length > 0) {
        controller.enqueue(decoded);
      }
    },
    flush(controller: TransformStreamDefaultController<string>) {
      try {
        const trailing = decoder.decode();
        if (trailing.length > 0) {
          controller.enqueue(trailing);
        }
      } catch (error) {
        controller.error(error);
      }
    },
  });
}
