/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * `ttunlov:encoding/_internal/base32`: Shared 5-bit Base32 byte encoding and
 * decoding helpers for `ttunlov:encoding/*` modules. Not part of the public
 * API surface.
 *
 * @module
 * @internal
 */

/**
 * Encodes raw bytes using a 5-bit Base32 alphabet, optionally padding output
 * with `=` to a multiple of 8 characters.
 *
 * @param bytes Binary payload to encode.
 * @param alphabet 32-character encoding alphabet.
 * @param isPadded When `true`, pads output with `=` to an 8-character boundary.
 * @returns Encoded Base32 string.
 */
export function encodeBase32Bytes(
  bytes: Readonly<Uint8Array>,
  alphabet: string,
  isPadded: boolean,
): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  let output = "";
  let bitBuffer = 0;
  let bufferedBits = 0;

  for (let index = 0; index < bytes.byteLength; index += 1) {
    bitBuffer = (bitBuffer << 8) | (bytes[index] ?? 0);
    bufferedBits += 8;
    while (bufferedBits >= 5) {
      bufferedBits -= 5;
      output += alphabet.charAt((bitBuffer >>> bufferedBits) & 0x1f);
    }
  }
  if (bufferedBits > 0) {
    output += alphabet.charAt((bitBuffer << (5 - bufferedBits)) & 0x1f);
  }
  if (isPadded) {
    const remainder = output.length % 8;
    if (remainder !== 0) {
      output += "=".repeat(8 - remainder);
    }
  }
  return output;
}

/**
 * Decodes the leading `dataLength` characters of a 5-bit Base32 string,
 * rejecting impossible lengths, invalid symbols, and non-zero trailing pad bits.
 *
 * @param encoded Input Base32 string (already stripped of any optional padding).
 * @param dataLength Number of payload characters to decode from the start of `encoded`.
 * @param decodeTable 128-entry ASCII lookup table built via `createAsciiDecodeTable()`.
 * @param label Human-readable codec label used in `SyntaxError` messages.
 * @returns Decoded byte buffer.
 */
export function decodeBase32Bytes(
  encoded: string,
  dataLength: number,
  decodeTable: Readonly<Int8Array>,
  label: string,
): Uint8Array {
  if (dataLength === 0) {
    return new Uint8Array(0);
  }
  const remainderCharacters = dataLength % 8;
  if (remainderCharacters === 1 || remainderCharacters === 3 || remainderCharacters === 6) {
    throw new SyntaxError(`${label} string has an invalid length`);
  }

  const outputLength = Math.floor((dataLength * 5) / 8);
  const output = new Uint8Array(outputLength);
  let bitBuffer = 0;
  let bufferedBits = 0;
  let outputOffset = 0;

  for (let index = 0; index < dataLength; index += 1) {
    const codeUnit = encoded.charCodeAt(index);
    const quintet = codeUnit < 128 ? (decodeTable[codeUnit] ?? -1) : -1;
    if (quintet < 0) {
      throw new SyntaxError(`${label} string contains invalid characters`);
    }
    bitBuffer = (bitBuffer << 5) | quintet;
    bufferedBits += 5;
    if (bufferedBits >= 8) {
      bufferedBits -= 8;
      output[outputOffset] = (bitBuffer >>> bufferedBits) & 0xff;
      outputOffset += 1;
    }
  }

  // Canonical encoding requires unused trailing pad bits to be zero.
  if (bufferedBits > 0 && (bitBuffer & ((1 << bufferedBits) - 1)) !== 0) {
    throw new SyntaxError(`${label} string has non-zero trailing pad bits`);
  }

  return output;
}
