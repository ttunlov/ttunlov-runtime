/**
 * Pure-TypeScript non-cryptographic FNV-1a hash digests (`32`, `64`, `128`,
 * `256`, `512`, and `1024` bits) with big-endian byte output (RFC 9923).
 *
 * @module ttunlov:crypto/digest/fnv1a
 */

import type {
  DigestFunction,
  Hasher,
  HasherFactory,
  SyncDigestFunction,
} from "ttunlov:crypto/digest/types";
import {
  createDigestFunction,
  createManagedHasher,
  createSyncDigestFunction,
} from "ttunlov:crypto/digest/_internal/hasher";
import { writeUint32 } from "ttunlov:encoding/binary";

const FNV32_PRIME = 0x0100_0193;
const FNV32_OFFSET_BASIS = 0x811c_9dc5;

const FNV64_PRIME = 0x0000_0100_0000_01b3n;
const FNV64_OFFSET_BASIS = 0xcbf2_9ce4_8422_2325n;

const FNV128_PRIME = 0x0000_0000_0100_0000_0000_0000_0000_013bn;
const FNV128_OFFSET_BASIS = 0x6c62_272e_07bb_0142_62b8_2175_6295_c58dn;

const FNV256_PRIME =
  0x0000_0000_0000_0000_0000_0100_0000_0000_0000_0000_0000_0000_0000_0000_0000_0163n;
const FNV256_OFFSET_BASIS =
  0xdd26_8dbc_aac5_5036_2d98_c384_c4e5_76cc_c8b1_5368_47b6_bbb3_1023_b4c8_caee_0535n;

const FNV512_PRIME = (1n << 344n) + (1n << 8n) + 0x57n;
const FNV512_OFFSET_BASIS =
  0xb86d_b0b1_171f_4416_dca1_e50f_3099_90ac_ac87_d059_c900_0000_0000_0000_0000_0d21_e948_f68a_34c1_92f6_2ea7_9bc9_42db_e7ce_1820_3641_5f56_e34b_ac98_2aac_4afe_9fd9n;

const FNV1024_PRIME = (1n << 680n) + (1n << 8n) + 0x8dn;
const FNV1024_OFFSET_BASIS =
  0x0000_0000_0000_0000_005f_7a76_758e_cc4d_32e5_6d5a_5910_28b7_4b29_fc42_23fd_ada1_6c3b_f34e_da36_74da_9a21_d900_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0004_c6d7_eb6e_7380_2734_510a_555f_256c_c005_ae55_6bde_8cc9_c6a9_3b21_aff4_b16c_71ee_90b3n;

function updateFNV1a32(currentHash: number, bytes: Readonly<Uint8Array>): number {
  let hash = currentHash;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    hash ^= bytes[index] ?? 0;
    hash = Math.imul(hash, FNV32_PRIME) >>> 0;
  }
  return hash;
}

function encodeUint32BE(value: number): Uint8Array {
  const output = new Uint8Array(4);
  writeUint32(output, 0, value);
  return output;
}

function digestFNV1a32Bytes(bytes: Readonly<Uint8Array>): Uint8Array {
  return encodeUint32BE(updateFNV1a32(FNV32_OFFSET_BASIS, bytes));
}

function encodeBigIntBE(value: bigint, byteLength: number): Uint8Array {
  const output = new Uint8Array(byteLength);
  let remaining = value;
  for (let index = byteLength - 1; index >= 0; index -= 1) {
    output[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return output;
}

function updateFNV1aBigInt(
  currentHash: bigint,
  bytes: Readonly<Uint8Array>,
  prime: bigint,
  mask: bigint,
): bigint {
  let hash = currentHash;
  for (let index = 0; index < bytes.byteLength; index += 1) {
    hash = ((hash ^ BigInt(bytes[index] ?? 0)) * prime) & mask;
  }
  return hash;
}

function createFNV1aBigIntHasherFactory(
  byteLength: number,
  bitLength: bigint,
  prime: bigint,
  offsetBasis: bigint,
): HasherFactory {
  const mask = (1n << bitLength) - 1n;
  return (): Hasher => {
    let hash = offsetBasis;
    return createManagedHasher(byteLength, {
      update(chunkBytes: Readonly<Uint8Array>): void {
        hash = updateFNV1aBigInt(hash, chunkBytes, prime, mask);
      },
      finalize(): Uint8Array {
        return encodeBigIntBE(hash, byteLength);
      },
    });
  };
}

function createFNV1aBigIntSyncDigest(
  name: string,
  byteLength: number,
  blockByteLength: number,
  bitLength: bigint,
  prime: bigint,
  offsetBasis: bigint,
): SyncDigestFunction {
  const mask = (1n << bitLength) - 1n;
  return createSyncDigestFunction({ name, byteLength, blockByteLength, isNative: false }, (bytes) =>
    encodeBigIntBE(updateFNV1aBigInt(offsetBasis, bytes, prime, mask), byteLength),
  );
}

function createFNV1aBigIntDigest(
  name: string,
  byteLength: number,
  blockByteLength: number,
  bitLength: bigint,
  prime: bigint,
  offsetBasis: bigint,
): DigestFunction {
  const mask = (1n << bitLength) - 1n;
  const hasherFactory = createFNV1aBigIntHasherFactory(byteLength, bitLength, prime, offsetBasis);
  return createDigestFunction(
    { name, byteLength, blockByteLength, isNative: false },
    hasherFactory,
    (bytes) => encodeBigIntBE(updateFNV1aBigInt(offsetBasis, bytes, prime, mask), byteLength),
  );
}

/** Creates an incremental disposable 32-bit FNV-1a hasher. */
export const createFNV1a32Hasher: HasherFactory = (): Hasher => {
  let hash = FNV32_OFFSET_BASIS;
  return createManagedHasher(4, {
    update(chunkBytes: Readonly<Uint8Array>): void {
      hash = updateFNV1a32(hash, chunkBytes);
    },
    finalize(): Uint8Array {
      return encodeUint32BE(hash);
    },
  });
};

/** Creates an incremental disposable 64-bit FNV-1a hasher. */
export const createFNV1a64Hasher: HasherFactory = /* @__PURE__ */ createFNV1aBigIntHasherFactory(
  8,
  64n,
  FNV64_PRIME,
  FNV64_OFFSET_BASIS,
);

/** Creates an incremental disposable 128-bit FNV-1a hasher. */
export const createFNV1a128Hasher: HasherFactory = /* @__PURE__ */ createFNV1aBigIntHasherFactory(
  16,
  128n,
  FNV128_PRIME,
  FNV128_OFFSET_BASIS,
);

/** Creates an incremental disposable 256-bit FNV-1a hasher. */
export const createFNV1a256Hasher: HasherFactory = /* @__PURE__ */ createFNV1aBigIntHasherFactory(
  32,
  256n,
  FNV256_PRIME,
  FNV256_OFFSET_BASIS,
);

/** Creates an incremental disposable 512-bit FNV-1a hasher. */
export const createFNV1a512Hasher: HasherFactory = /* @__PURE__ */ createFNV1aBigIntHasherFactory(
  64,
  512n,
  FNV512_PRIME,
  FNV512_OFFSET_BASIS,
);

/** Creates an incremental disposable 1024-bit FNV-1a hasher. */
export const createFNV1a1024Hasher: HasherFactory = /* @__PURE__ */ createFNV1aBigIntHasherFactory(
  128,
  1024n,
  FNV1024_PRIME,
  FNV1024_OFFSET_BASIS,
);

/** Computes a one-shot 32-bit FNV-1a digest (4 bytes). */
export const fnv1a32: DigestFunction = /* @__PURE__ */ createDigestFunction(
  { name: "fnv1a-32", byteLength: 4, blockByteLength: 64, isNative: false },
  createFNV1a32Hasher,
  digestFNV1a32Bytes,
);

/** Computes a one-shot 64-bit FNV-1a digest (8 bytes). */
export const fnv1a64: DigestFunction = /* @__PURE__ */ createFNV1aBigIntDigest(
  "fnv1a-64",
  8,
  64,
  64n,
  FNV64_PRIME,
  FNV64_OFFSET_BASIS,
);

/** Computes a one-shot 128-bit FNV-1a digest (16 bytes). */
export const fnv1a128: DigestFunction = /* @__PURE__ */ createFNV1aBigIntDigest(
  "fnv1a-128",
  16,
  64,
  128n,
  FNV128_PRIME,
  FNV128_OFFSET_BASIS,
);

/** Computes a one-shot 256-bit FNV-1a digest (32 bytes). */
export const fnv1a256: DigestFunction = /* @__PURE__ */ createFNV1aBigIntDigest(
  "fnv1a-256",
  32,
  64,
  256n,
  FNV256_PRIME,
  FNV256_OFFSET_BASIS,
);

/** Computes a one-shot 512-bit FNV-1a digest (64 bytes). */
export const fnv1a512: DigestFunction = /* @__PURE__ */ createFNV1aBigIntDigest(
  "fnv1a-512",
  64,
  128,
  512n,
  FNV512_PRIME,
  FNV512_OFFSET_BASIS,
);

/** Computes a one-shot 1024-bit FNV-1a digest (128 bytes). */
export const fnv1a1024: DigestFunction = /* @__PURE__ */ createFNV1aBigIntDigest(
  "fnv1a-1024",
  128,
  128,
  1024n,
  FNV1024_PRIME,
  FNV1024_OFFSET_BASIS,
);

/** Computes a synchronous one-shot 32-bit FNV-1a digest (4 bytes). */
export const fnv1a32Sync: SyncDigestFunction = /* @__PURE__ */ createSyncDigestFunction(
  { name: "fnv1a-32", byteLength: 4, blockByteLength: 64, isNative: false },
  digestFNV1a32Bytes,
);

/** Computes a synchronous one-shot 64-bit FNV-1a digest (8 bytes). */
export const fnv1a64Sync: SyncDigestFunction = /* @__PURE__ */ createFNV1aBigIntSyncDigest(
  "fnv1a-64",
  8,
  64,
  64n,
  FNV64_PRIME,
  FNV64_OFFSET_BASIS,
);

/** Computes a synchronous one-shot 128-bit FNV-1a digest (16 bytes). */
export const fnv1a128Sync: SyncDigestFunction = /* @__PURE__ */ createFNV1aBigIntSyncDigest(
  "fnv1a-128",
  16,
  64,
  128n,
  FNV128_PRIME,
  FNV128_OFFSET_BASIS,
);

/** Computes a synchronous one-shot 256-bit FNV-1a digest (32 bytes). */
export const fnv1a256Sync: SyncDigestFunction = /* @__PURE__ */ createFNV1aBigIntSyncDigest(
  "fnv1a-256",
  32,
  64,
  256n,
  FNV256_PRIME,
  FNV256_OFFSET_BASIS,
);

/** Computes a synchronous one-shot 512-bit FNV-1a digest (64 bytes). */
export const fnv1a512Sync: SyncDigestFunction = /* @__PURE__ */ createFNV1aBigIntSyncDigest(
  "fnv1a-512",
  64,
  128,
  512n,
  FNV512_PRIME,
  FNV512_OFFSET_BASIS,
);

/** Computes a synchronous one-shot 1024-bit FNV-1a digest (128 bytes). */
export const fnv1a1024Sync: SyncDigestFunction = /* @__PURE__ */ createFNV1aBigIntSyncDigest(
  "fnv1a-1024",
  128,
  128,
  1024n,
  FNV1024_PRIME,
  FNV1024_OFFSET_BASIS,
);
