/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only byte/delimiter scanner uses charCodeAt */
/** Installs Uint8Array Base64, Base64URL, and Hex encoding and decoding methods.
 *
 * @module ttunlov:js/_es2026/uint8array-encoding
 * @internal
 */
import { coerceToString } from "ttunlov:shared/_values/guards";

import { installMissing } from "./shared.ts";

interface Base64Options {
  readonly alphabet: "base64" | "base64url";
  readonly lastChunkHandling: "loose" | "strict" | "stop-before-partial";
  readonly omitPadding: boolean;
}

interface DecodeBase64Result {
  bytes: number[] | null;
  read: number;
  written: number;
}

interface SetFromResult {
  read: number;
  written: number;
}

interface Base64DecodeState {
  chunkStartReadCount: number;
  chunkValues: number[];
  readonly collectedBytes: number[] | null;
  readonly maximumOutputBytes: number;
  readCharacterCount: number;
  readonly target: Uint8Array | null;
  writtenByteCount: number;
}

const BASE64_STANDARD_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const HEX_CHARACTERS = "0123456789abcdef";

function buildDecodeLookup(alphabet: string): Int16Array {
  const lookupTable = new Int16Array(128);
  lookupTable.fill(-1);
  for (let characterIndex = 0; characterIndex < alphabet.length; characterIndex += 1) {
    const codePoint = alphabet.codePointAt(characterIndex);
    if (codePoint !== undefined) {
      lookupTable[codePoint] = characterIndex;
    }
  }
  return lookupTable;
}

const STANDARD_BASE64_LOOKUP = buildDecodeLookup(BASE64_STANDARD_ALPHABET);
const URL_BASE64_LOOKUP = buildDecodeLookup(BASE64_URL_ALPHABET);

function stringifyOptionValue(value: unknown, defaultValue: string): string {
  return value === undefined ? defaultValue : coerceToString(value);
}

function parseBase64Options(options: unknown): Base64Options {
  if (options === undefined) {
    return {
      alphabet: "base64",
      lastChunkHandling: "loose",
      omitPadding: false,
    };
  }
  if (options === null || typeof options !== "object") {
    throw new TypeError("Base64 options must be an object");
  }
  const rawAlphabet: unknown = Reflect.get(options, "alphabet");
  const rawLastChunkHandling: unknown = Reflect.get(options, "lastChunkHandling");
  const rawOmitPadding: unknown = Reflect.get(options, "omitPadding");
  const alphabet = stringifyOptionValue(rawAlphabet, "base64");
  if (alphabet !== "base64" && alphabet !== "base64url") {
    throw new TypeError("Invalid Base64 alphabet: " + alphabet);
  }
  const lastChunkHandling = stringifyOptionValue(rawLastChunkHandling, "loose");
  if (
    lastChunkHandling !== "loose" &&
    lastChunkHandling !== "strict" &&
    lastChunkHandling !== "stop-before-partial"
  ) {
    throw new TypeError("Invalid lastChunkHandling: " + lastChunkHandling);
  }
  return {
    alphabet,
    lastChunkHandling,
    omitPadding: Boolean(rawOmitPadding),
  };
}

function isASCIIWhitespace(codeUnit: number): boolean {
  return (
    codeUnit === 0x09 ||
    codeUnit === 0x0a ||
    codeUnit === 0x0c ||
    codeUnit === 0x0d ||
    codeUnit === 0x20
  );
}

function writeDecodedBytes(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes decoded bytes into caller-supplied Uint8Array buffer in place without allocation
  target: Uint8Array | null,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends decoded bytes into scratch array in place without per-chunk allocation
  collectedBytes: number[] | null,
  writtenByteCount: number,
  bytes: readonly number[],
): number {
  for (let byteIndex = 0; byteIndex < bytes.length; byteIndex += 1) {
    const byteValue = bytes[byteIndex] ?? 0;
    if (target !== null) {
      target[writtenByteCount + byteIndex] = byteValue;
    } else if (collectedBytes !== null) {
      collectedBytes.push(byteValue);
    }
  }
  return writtenByteCount + bytes.length;
}

function consumeBase64Padding(
  input: string,
  startIndex: number,
  requiredPadCount: number,
): { readonly nextIndex: number; readonly seenPadCount: number } {
  let characterIndex = startIndex;
  let seenPadCount = 0;
  while (characterIndex < input.length) {
    const paddingCodeUnit = input.charCodeAt(characterIndex);
    if (isASCIIWhitespace(paddingCodeUnit)) {
      characterIndex += 1;
      continue;
    }
    if (paddingCodeUnit !== 0x3d) {
      throw new SyntaxError("Invalid character after Base64 padding");
    }
    seenPadCount += 1;
    characterIndex += 1;
    if (seenPadCount === requiredPadCount) {
      break;
    }
  }
  return { nextIndex: characterIndex, seenPadCount };
}

function skipTrailingBase64Whitespace(input: string, startIndex: number): number {
  let characterIndex = startIndex;
  while (characterIndex < input.length) {
    if (!isASCIIWhitespace(input.charCodeAt(characterIndex))) {
      throw new SyntaxError("Unexpected character after Base64 padding");
    }
    characterIndex += 1;
  }
  return characterIndex;
}

function decodePartialBase64Bytes(chunkValues: readonly number[]): number[] {
  const firstSextet = chunkValues[0] ?? 0;
  const secondSextet = chunkValues[1] ?? 0;
  const decodedBytes = [(firstSextet << 2) | (secondSextet >> 4)];
  if (chunkValues.length === 3) {
    const thirdSextet = chunkValues[2] ?? 0;
    decodedBytes.push(((secondSextet & 0x0f) << 4) | (thirdSextet >> 2));
  }
  return decodedBytes;
}

function handlePaddedBase64End(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes trailing decoded bytes into target buffer via decoder state in place
  state: Base64DecodeState,
  input: string,
  characterIndex: number,
  options: Base64Options,
): DecodeBase64Result {
  if (state.chunkValues.length < 2) {
    throw new SyntaxError("Unexpected Base64 padding");
  }
  const requiredPadCount = 4 - state.chunkValues.length;
  const { nextIndex, seenPadCount } = consumeBase64Padding(input, characterIndex, requiredPadCount);
  if (seenPadCount < requiredPadCount) {
    if (options.lastChunkHandling === "stop-before-partial") {
      return {
        read: state.chunkStartReadCount,
        written: state.writtenByteCount,
        bytes: state.collectedBytes,
      };
    }
    throw new SyntaxError("Incomplete Base64 padding");
  }
  // Only trailing whitespace permitted after padding.
  const endIndex = skipTrailingBase64Whitespace(input, nextIndex);
  const trailingByteCount = state.chunkValues.length === 2 ? 1 : 2;
  if (state.writtenByteCount + trailingByteCount > state.maximumOutputBytes) {
    return {
      read: state.chunkStartReadCount,
      written: state.writtenByteCount,
      bytes: state.collectedBytes,
    };
  }
  const secondSextet = state.chunkValues[1] ?? 0;
  const thirdSextet = state.chunkValues[2] ?? 0;
  if (
    options.lastChunkHandling === "strict" &&
    ((state.chunkValues.length === 2 && (secondSextet & 0x0f) !== 0) ||
      (state.chunkValues.length === 3 && (thirdSextet & 0x03) !== 0))
  ) {
    throw new SyntaxError("Non-zero trailing bits in strict Base64");
  }
  const nextWritten = writeDecodedBytes(
    state.target,
    state.collectedBytes,
    state.writtenByteCount,
    decodePartialBase64Bytes(state.chunkValues),
  );
  return { read: endIndex, written: nextWritten, bytes: state.collectedBytes };
}

function handleTrailingUnpaddedBase64Chunk(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes trailing unpadded decoded bytes into target buffer via decoder state in place
  state: Base64DecodeState,
  inputLength: number,
  options: Base64Options,
): DecodeBase64Result {
  if (state.chunkValues.length === 0) {
    return { read: inputLength, written: state.writtenByteCount, bytes: state.collectedBytes };
  }
  if (options.lastChunkHandling === "stop-before-partial") {
    return {
      read: state.chunkStartReadCount,
      written: state.writtenByteCount,
      bytes: state.collectedBytes,
    };
  }
  if (options.lastChunkHandling === "strict" || state.chunkValues.length === 1) {
    throw new SyntaxError("Invalid trailing Base64 chunk");
  }
  const trailingByteCount = state.chunkValues.length === 2 ? 1 : 2;
  if (state.writtenByteCount + trailingByteCount > state.maximumOutputBytes) {
    return {
      read: state.chunkStartReadCount,
      written: state.writtenByteCount,
      bytes: state.collectedBytes,
    };
  }
  const nextWritten = writeDecodedBytes(
    state.target,
    state.collectedBytes,
    state.writtenByteCount,
    decodePartialBase64Bytes(state.chunkValues),
  );
  return { read: inputLength, written: nextWritten, bytes: state.collectedBytes };
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds mutable caller target buffer for zero-allocation in-place Base64 decoding
function createBase64DecodeState(target: Uint8Array | null): Base64DecodeState {
  return {
    target,
    collectedBytes: target === null ? [] : null,
    maximumOutputBytes: target === null ? Infinity : target.length,
    writtenByteCount: 0,
    readCharacterCount: 0,
    chunkValues: [],
    chunkStartReadCount: 0,
  };
}

function flushCompletedBase64Chunk(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates Base64 decode cursors and writes decoded chunk into target buffer in place
  state: Base64DecodeState,
  characterIndex: number,
): DecodeBase64Result | null {
  if (state.writtenByteCount + 3 > state.maximumOutputBytes) {
    return {
      read: state.chunkStartReadCount,
      written: state.writtenByteCount,
      bytes: state.collectedBytes,
    };
  }
  const firstSextet = state.chunkValues[0] ?? 0;
  const secondSextet = state.chunkValues[1] ?? 0;
  const thirdSextet = state.chunkValues[2] ?? 0;
  const fourthSextet = state.chunkValues[3] ?? 0;
  state.writtenByteCount = writeDecodedBytes(
    state.target,
    state.collectedBytes,
    state.writtenByteCount,
    [
      (firstSextet << 2) | (secondSextet >> 4),
      ((secondSextet & 0x0f) << 4) | (thirdSextet >> 2),
      ((thirdSextet & 0x03) << 6) | fourthSextet,
    ],
  );
  state.chunkValues = [];
  state.readCharacterCount = characterIndex;
  return null;
}

function decodeBase64Into(
  input: unknown,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes decoded Base64 bytes into caller-supplied target buffer in place
  target: Uint8Array | null,
  options: Base64Options,
): DecodeBase64Result {
  if (typeof input !== "string") {
    throw new TypeError("Base64 input must be a string");
  }
  const lookupTable = options.alphabet === "base64url" ? URL_BASE64_LOOKUP : STANDARD_BASE64_LOOKUP;
  const state = createBase64DecodeState(target);
  let characterIndex = 0;

  while (characterIndex < input.length) {
    const codeUnit = input.charCodeAt(characterIndex);
    if (isASCIIWhitespace(codeUnit)) {
      characterIndex += 1;
      continue;
    }
    // '=' padding delimiter.
    if (codeUnit === 0x3d) {
      return handlePaddedBase64End(state, input, characterIndex, options);
    }
    const sextet = codeUnit < 128 ? (lookupTable[codeUnit] ?? -1) : -1;
    if (sextet < 0) {
      throw new SyntaxError("Invalid Base64 character");
    }
    if (state.chunkValues.length === 0) {
      state.chunkStartReadCount = state.readCharacterCount;
    }
    state.chunkValues.push(sextet);
    characterIndex += 1;
    if (state.chunkValues.length === 4) {
      const overflowResult = flushCompletedBase64Chunk(state, characterIndex);
      if (overflowResult !== null) {
        return overflowResult;
      }
    }
  }
  return handleTrailingUnpaddedBase64Chunk(state, input.length, options);
}

function uint8ArrayFromBase64(string: string, options?: unknown): Uint8Array {
  const parsedOptions = parseBase64Options(options);
  const decoded = decodeBase64Into(string, null, parsedOptions);
  return new Uint8Array(decoded.bytes ?? []);
}

function uint8ArrayToBase64(this: Readonly<Uint8Array>, options?: unknown): string {
  if (!(this instanceof Uint8Array)) {
    throw new TypeError("toBase64 requires a Uint8Array");
  }
  const parsedOptions = parseBase64Options(options);
  const alphabet =
    parsedOptions.alphabet === "base64url" ? BASE64_URL_ALPHABET : BASE64_STANDARD_ALPHABET;
  let encoded = "";
  for (let byteIndex = 0; byteIndex < this.length; byteIndex += 3) {
    const firstByte = this[byteIndex] ?? 0;
    const hasSecondByte = byteIndex + 1 < this.length;
    const hasThirdByte = byteIndex + 2 < this.length;
    const secondByte = hasSecondByte ? (this[byteIndex + 1] ?? 0) : 0;
    const thirdByte = hasThirdByte ? (this[byteIndex + 2] ?? 0) : 0;
    const triple = (firstByte << 16) | (secondByte << 8) | thirdByte;
    encoded += alphabet.charAt((triple >> 18) & 0x3f);
    encoded += alphabet.charAt((triple >> 12) & 0x3f);
    if (hasSecondByte) {
      encoded += alphabet.charAt((triple >> 6) & 0x3f);
    } else if (!parsedOptions.omitPadding) {
      encoded += "=";
    }
    if (hasThirdByte) {
      encoded += alphabet.charAt(triple & 0x3f);
    } else if (!parsedOptions.omitPadding) {
      encoded += "=";
    }
  }
  return encoded;
}

function uint8ArraySetFromBase64(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- TC39 Uint8Array.prototype.setFromBase64 mutates receiver buffer in place
  this: Uint8Array,
  string: string,
  options?: unknown,
): SetFromResult {
  if (!(this instanceof Uint8Array)) {
    throw new TypeError("setFromBase64 requires a Uint8Array");
  }
  const parsedOptions = parseBase64Options(options);
  const decoded = decodeBase64Into(string, this, parsedOptions);
  return { read: decoded.read, written: decoded.written };
}

function decodeHexNibble(codeUnit: number): number {
  if (codeUnit >= 0x30 && codeUnit <= 0x39) return codeUnit - 0x30;
  if (codeUnit >= 0x61 && codeUnit <= 0x66) return codeUnit - 0x61 + 10;
  if (codeUnit >= 0x41 && codeUnit <= 0x46) return codeUnit - 0x41 + 10;
  return -1;
}

function decodeHexInto(
  hexString: string,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- writes decoded hex bytes into caller-supplied target buffer in place
  target: Uint8Array | null,
  methodName: string,
): { readonly bytes: Uint8Array; readonly read: number; readonly written: number } {
  if (typeof hexString !== "string") {
    throw new TypeError(`${methodName} input must be a string`);
  }
  if (hexString.length % 2 !== 0) {
    throw new SyntaxError("Hex string must have even length");
  }
  const outputBytes = target ?? new Uint8Array(hexString.length / 2);
  let writtenByteCount = 0;
  let readCharacterCount = 0;
  for (
    let characterIndex = 0;
    characterIndex < hexString.length && writtenByteCount < outputBytes.length;
    characterIndex += 2
  ) {
    const highNibble = decodeHexNibble(hexString.charCodeAt(characterIndex));
    const lowNibble = decodeHexNibble(hexString.charCodeAt(characterIndex + 1));
    if (highNibble < 0 || lowNibble < 0) {
      throw new SyntaxError("Invalid hex character");
    }
    outputBytes[writtenByteCount] = (highNibble << 4) | lowNibble;
    writtenByteCount += 1;
    readCharacterCount = characterIndex + 2;
  }
  return { bytes: outputBytes, read: readCharacterCount, written: writtenByteCount };
}

function uint8ArrayFromHex(string: string): Uint8Array {
  return decodeHexInto(string, null, "fromHex").bytes;
}

function uint8ArrayToHex(this: Readonly<Uint8Array>): string {
  if (!(this instanceof Uint8Array)) {
    throw new TypeError("toHex requires a Uint8Array");
  }
  let encoded = "";
  for (let byteIndex = 0; byteIndex < this.length; byteIndex += 1) {
    const byte = this[byteIndex] ?? 0;
    encoded += HEX_CHARACTERS.charAt((byte >> 4) & 0x0f) + HEX_CHARACTERS.charAt(byte & 0x0f);
  }
  return encoded;
}

// oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- TC39 Uint8Array.prototype.setFromHex mutates receiver buffer in place
function uint8ArraySetFromHex(this: Uint8Array, string: string): SetFromResult {
  if (!(this instanceof Uint8Array)) {
    throw new TypeError("setFromHex requires a Uint8Array");
  }
  const decoded = decodeHexInto(string, this, "setFromHex");
  return { read: decoded.read, written: decoded.written };
}

/**
 * Installs missing Uint8Array Base64 and Hex static and prototype methods.
 */
export function installUint8ArrayEncoding(): void {
  installMissing(Uint8Array, {
    fromBase64: uint8ArrayFromBase64,
    fromHex: uint8ArrayFromHex,
  });
  installMissing(Uint8Array.prototype, {
    toBase64: uint8ArrayToBase64,
    setFromBase64: uint8ArraySetFromBase64,
    toHex: uint8ArrayToHex,
    setFromHex: uint8ArraySetFromHex,
  });
}
