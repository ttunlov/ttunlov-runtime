/**
 * Derives cryptographic keys using `HKDF` (RFC 5869) and `PBKDF2-HMAC`
 * (RFC 2898), with native Rust acceleration for native SHA digests and
 * pure-TypeScript execution for non-native {@link DigestFunction} /
 * {@link SyncDigestFunction} implementations.
 *
 * @module ttunlov:crypto/key-derivation
 */

import type { DigestFunction, SyncDigestFunction } from "ttunlov:crypto/digest/types";
import { bytesFromSource, concatBytes } from "ttunlov:bytes/buffer";
import {
  requireNativeCryptoCiphersChannel,
  tryResolveNativeSHAName,
} from "ttunlov:crypto/_internal/channels";
import { importKeyBytes, releaseNativeKey } from "ttunlov:crypto/_internal/keys";
import { signHMAC } from "ttunlov:crypto/message-authentication";
import { writeUint32 } from "ttunlov:encoding/binary";
import { encodeBytes } from "ttunlov:encoding/hex";

const BITS_PER_BYTE = 8;
const MAX_HKDF_BLOCKS = 255;
const MAX_PBKDF2_BLOCK_INDEX = 0xffff_ffff;

/** Parameters for {@link deriveHKDF}. */
export interface HKDFOptions {
  /** Digest function used by HKDF-Extract and HKDF-Expand. */
  readonly hash: DigestFunction | SyncDigestFunction;
  /** Input keying material (raw bytes or UTF-8 string). */
  readonly inputKeyMaterial: Readonly<Uint8Array> | string;
  /**
   * Non-secret salt bytes.
   *
   * @default `new Uint8Array(hash.byteLength)`
   */
  readonly salt?: Readonly<Uint8Array>;
  /**
   * Application-specific context bytes or UTF-8 string.
   *
   * @default `new Uint8Array(0)`
   */
  readonly info?: Readonly<Uint8Array> | string;
  /** Number of output bytes to derive (non-negative integer, at most `255 * hash.byteLength`). */
  readonly outputByteLength: number;
}

/** Parameters for {@link derivePBKDF2}. */
export interface PBKDF2Options {
  /** Digest function used by PBKDF2-HMAC. */
  readonly hash: DigestFunction | SyncDigestFunction;
  /** Password bytes or UTF-8 string. */
  readonly password: Readonly<Uint8Array> | string;
  /** Random salt bytes. */
  readonly salt: Readonly<Uint8Array>;
  /** Positive integer iteration count. */
  readonly iterationCount: number;
  /** Positive integer number of output bytes to derive. */
  readonly outputByteLength: number;
}

function validateOutputByteLength(outputByteLength: number, allowZero: boolean): void {
  if (!Number.isInteger(outputByteLength) || outputByteLength < (allowZero ? 0 : 1)) {
    throw new RangeError(
      `Expected ${allowZero ? "non-negative" : "positive"} integer outputByteLength`,
    );
  }
}

async function derivePureTSHKDF(
  hash: DigestFunction | SyncDigestFunction,
  inputBytes: Readonly<Uint8Array>,
  saltBytes: Readonly<Uint8Array> | undefined,
  infoBytes: Readonly<Uint8Array>,
  outputByteLength: number,
): Promise<Uint8Array> {
  const hashByteLength = hash.byteLength;
  if (outputByteLength > MAX_HKDF_BLOCKS * hashByteLength) {
    throw new RangeError(
      `HKDF outputByteLength exceeds maximum (${MAX_HKDF_BLOCKS * hashByteLength})`,
    );
  }
  if (outputByteLength === 0) {
    return new Uint8Array(0);
  }

  // RFC 5869 Section 2.2: HKDF-Extract(salt, IKM) -> PRK
  const effectiveSalt =
    saltBytes !== undefined && saltBytes.byteLength > 0
      ? saltBytes
      : new Uint8Array(hashByteLength);
  const pseudorandomKey = await signHMAC(hash, effectiveSalt, inputBytes);

  // RFC 5869 Section 2.3: HKDF-Expand(PRK, info, L) -> OKM
  const blockCount = Math.ceil(outputByteLength / hashByteLength);
  const outputKeyingMaterial = new Uint8Array(outputByteLength);
  let previousBlock: Uint8Array = new Uint8Array(0);
  const counterByte = new Uint8Array(1);

  for (let blockIndex = 1; blockIndex <= blockCount; blockIndex += 1) {
    counterByte[0] = blockIndex;
    const blockInput = concatBytes([previousBlock, infoBytes, counterByte]);
    // oxlint-disable-next-line no-await-in-loop -- RFC 5869 Section 2.3 T(i) sequentially depends on T(i-1)
    const currentBlock = await signHMAC(hash, pseudorandomKey, blockInput);
    const offset = (blockIndex - 1) * hashByteLength;
    const remaining = outputByteLength - offset;
    outputKeyingMaterial.set(
      remaining < currentBlock.byteLength ? currentBlock.subarray(0, remaining) : currentBlock,
      offset,
    );
    previousBlock = currentBlock;
  }

  return outputKeyingMaterial;
}

async function derivePureTSPBKDF2(
  hash: DigestFunction | SyncDigestFunction,
  passwordBytes: Readonly<Uint8Array>,
  saltBytes: Readonly<Uint8Array>,
  iterationCount: number,
  outputByteLength: number,
): Promise<Uint8Array> {
  // RFC 2898 Section 5.2 Step 1: dkLen <= (2^32 - 1) * hLen
  const hashByteLength = hash.byteLength;
  if (outputByteLength > MAX_PBKDF2_BLOCK_INDEX * hashByteLength) {
    throw new RangeError("PBKDF2 derived key too long");
  }

  // RFC 2898 Section 5.2 Steps 2-4
  const blockCount = Math.ceil(outputByteLength / hashByteLength);
  const derivedKey = new Uint8Array(outputByteLength);
  const encodedBlockIndex = new Uint8Array(4);

  for (let blockIndex = 1; blockIndex <= blockCount; blockIndex += 1) {
    writeUint32(encodedBlockIndex, 0, blockIndex);
    // oxlint-disable-next-line no-await-in-loop -- RFC 2898 Section 5.2 computes block U_1 sequentially
    let currentIterate = await signHMAC(
      hash,
      passwordBytes,
      concatBytes([saltBytes, encodedBlockIndex]),
    );
    const accumulator = currentIterate.slice();

    for (let iteration = 2; iteration <= iterationCount; iteration += 1) {
      // oxlint-disable-next-line no-await-in-loop -- RFC 2898 Section 5.2 U_j sequentially depends on U_{j-1}
      currentIterate = await signHMAC(hash, passwordBytes, currentIterate);
      for (let byteIndex = 0; byteIndex < hashByteLength; byteIndex += 1) {
        accumulator[byteIndex] = (accumulator[byteIndex] ?? 0) ^ (currentIterate[byteIndex] ?? 0);
      }
    }

    const offset = (blockIndex - 1) * hashByteLength;
    const remaining = outputByteLength - offset;
    derivedKey.set(
      remaining < accumulator.byteLength ? accumulator.subarray(0, remaining) : accumulator,
      offset,
    );
  }

  return derivedKey;
}

/**
 * Derives keying material using `HKDF` (RFC 5869).
 */
export function deriveHKDF(options: HKDFOptions): Promise<Uint8Array> {
  try {
    validateOutputByteLength(options.outputByteLength, true);
    const inputBytes = bytesFromSource(options.inputKeyMaterial);
    const infoBytes =
      options.info === undefined ? new Uint8Array(0) : bytesFromSource(options.info);
    const nativeHash = tryResolveNativeSHAName(options.hash);

    if (nativeHash === undefined) {
      if (typeof options.hash !== "function" || options.hash.isNative) {
        throw new TypeError("Unsupported native SHA digest function");
      }
      return derivePureTSHKDF(
        options.hash,
        inputBytes,
        options.salt,
        infoBytes,
        options.outputByteLength,
      );
    }

    const saltHex = options.salt === undefined ? "" : encodeBytes(options.salt);
    const infoHex = encodeBytes(infoBytes);
    const baseKey = importKeyBytes("raw", inputBytes, { name: "HKDF" }, false, ["deriveBits"]);
    try {
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary("derive_bits", {
          algorithm: {
            name: "HKDF",
            hash: nativeHash,
            salt: saltHex,
            info: infoHex,
          },
          keyId: baseKey.id,
          length: options.outputByteLength * BITS_PER_BYTE,
        }),
      );
    } finally {
      releaseNativeKey(baseKey.id);
    }
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Derives keying material from a password using `PBKDF2-HMAC` (RFC 2898).
 */
export function derivePBKDF2(options: PBKDF2Options): Promise<Uint8Array> {
  try {
    if (!Number.isInteger(options.iterationCount) || options.iterationCount < 1) {
      throw new RangeError("Expected positive integer iterationCount");
    }
    validateOutputByteLength(options.outputByteLength, false);

    const passwordBytes = bytesFromSource(options.password);
    const nativeHash = tryResolveNativeSHAName(options.hash);

    if (nativeHash === undefined) {
      if (typeof options.hash !== "function" || options.hash.isNative) {
        throw new TypeError("Unsupported native SHA digest function");
      }
      return derivePureTSPBKDF2(
        options.hash,
        passwordBytes,
        options.salt,
        options.iterationCount,
        options.outputByteLength,
      );
    }

    const saltHex = encodeBytes(options.salt);
    const baseKey = importKeyBytes("raw", passwordBytes, { name: "PBKDF2" }, false, ["deriveBits"]);
    try {
      return Promise.resolve(
        requireNativeCryptoCiphersChannel().callBinary("derive_bits", {
          algorithm: {
            name: "PBKDF2",
            hash: nativeHash,
            salt: saltHex,
            iterations: options.iterationCount,
          },
          keyId: baseKey.id,
          length: options.outputByteLength * BITS_PER_BYTE,
        }),
      );
    } finally {
      releaseNativeKey(baseKey.id);
    }
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
