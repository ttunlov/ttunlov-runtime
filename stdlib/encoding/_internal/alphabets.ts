/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/**
 * `ttunlov:encoding/_internal/alphabets`: Shared ASCII encoding alphabets,
 * whitespace pattern, and lookup table builder for `ttunlov:encoding/*`
 * modules. Not part of the public API surface.
 *
 * @module
 * @internal
 */

/**
 * Standard Base64 alphabet shared across Base64 and VLQ codecs.
 */
export const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Regular expression matching ASCII whitespace stripped during Base64 decoding.
 */
export const ASCII_WHITESPACE_PATTERN: RegExp = /[\t\n\f\r ]+/gu;

/**
 * Builds a 128-entry ASCII lookup table mapping alphabet characters to their
 * numeric index, defaulting unmapped bytes to `-1`.
 *
 * @param alphabet Ordered encoding alphabet containing ASCII characters.
 * @param isCaseInsensitive When `true`, maps lowercase equivalents of uppercase ASCII letters.
 * @param aliases Optional extra ASCII characters mapped to numeric indices.
 * @returns Fixed 128-entry `Int8Array` decode table.
 */
export function createAsciiDecodeTable(
  alphabet: string,
  isCaseInsensitive = false,
  aliases?: Readonly<Record<string, number>>,
): Int8Array {
  const table = new Int8Array(128);
  table.fill(-1);
  for (let index = 0; index < alphabet.length; index += 1) {
    const characterCode = alphabet.charCodeAt(index);
    table[characterCode] = index;
    if (isCaseInsensitive && characterCode >= 0x41 && characterCode <= 0x5a) {
      table[characterCode + 32] = index;
    }
  }
  if (aliases !== undefined) {
    for (const [aliasCharacter, aliasValue] of Object.entries(aliases)) {
      const characterCode = aliasCharacter.charCodeAt(0);
      table[characterCode] = aliasValue;
      if (isCaseInsensitive && characterCode >= 0x41 && characterCode <= 0x5a) {
        table[characterCode + 32] = aliasValue;
      }
    }
  }
  return table;
}

/**
 * Shared 128-entry ASCII decode table for `BASE64_ALPHABET`.
 */
export const BASE64_DECODE_TABLE: Readonly<Int8Array> =
  /* #__PURE__ */ createAsciiDecodeTable(BASE64_ALPHABET);
