/* oxlint-disable unicorn/prefer-code-point -- Latin-1 operates strictly on 16-bit UTF-16 code units 0x00..0xFF */
/**
 * `ttunlov:encoding/latin1`: Latin-1 (binary string) encoding and decoding for
 * `string`, `Uint8Array`, and `TransformStream` pipelines, mapping each byte
 * (`0x00`–`0xFF`) 1:1 to a UTF-16 code unit.
 */

const LATIN1_MAXIMUM_CODE_UNIT = 0xff;
const STRING_CHUNK_SIZE = 0x8000;

/**
 * Encodes a Latin-1 string (every code unit in `0x00`–`0xFF`) into raw bytes.
 *
 * @param text Latin-1 string to encode.
 * @returns Newly allocated byte buffer with one byte per code unit.
 * @throws `RangeError` When `text` contains any code unit greater than `0xFF`.
 *
 * @example
 * ```ts
 * import { encodeText } from "ttunlov:encoding/latin1";
 *
 * const bytes = encodeText("AB\xff"); // Uint8Array([0x41, 0x42, 0xff])
 * ```
 */
export function encodeText(text: string): Uint8Array<ArrayBuffer> {
  const length = text.length;
  const output = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) {
    const codeUnit = text.charCodeAt(index);
    if (codeUnit > LATIN1_MAXIMUM_CODE_UNIT) {
      throw new RangeError(
        `Latin-1 string contains code unit U+${codeUnit.toString(16).toUpperCase().padStart(4, "0")} outside 0x00..0xFF`,
      );
    }
    output[index] = codeUnit;
  }
  return output;
}

/**
 * Decodes raw bytes into a Latin-1 (binary) string where each byte (`0x00`–`0xFF`)
 * becomes a single UTF-16 code unit with the same numeric value.
 *
 * @param bytes Binary buffer to decode.
 * @returns Latin-1 string representation of `bytes`.
 *
 * @example
 * ```ts
 * import { decodeBytes } from "ttunlov:encoding/latin1";
 *
 * const binary = decodeBytes(new Uint8Array([0x41, 0x42, 0xff])); // "AB\xff"
 * ```
 */
export function decodeBytes(bytes: Readonly<Uint8Array>): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += STRING_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, Math.min(offset + STRING_CHUNK_SIZE, bytes.byteLength));
    chunks.push(String.fromCharCode(...slice));
  }
  return chunks.join("");
}

/**
 * Creates a `TransformStream` that incrementally encodes Latin-1 `string`
 * chunks into `Uint8Array` buffers.
 *
 * @returns `TransformStream` converting Latin-1 strings into byte buffers.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/latin1";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<string, Uint8Array<ArrayBuffer>> {
  return new TransformStream<string, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller: TransformStreamDefaultController<Uint8Array<ArrayBuffer>>) {
      if (chunk.length > 0) {
        controller.enqueue(encodeText(chunk));
      }
    },
  });
}

/**
 * Creates a `TransformStream` that incrementally decodes `Uint8Array` chunks
 * into Latin-1 strings.
 *
 * @returns `TransformStream` converting byte buffers into Latin-1 strings.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/latin1";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<Readonly<Uint8Array>, string> {
  return new TransformStream<Readonly<Uint8Array>, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      if (chunk.byteLength > 0) {
        controller.enqueue(decodeBytes(chunk));
      }
    },
  });
}
