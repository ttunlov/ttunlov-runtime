/**
 * `ttunlov:crypto/_digests/fnv1a`: Pure-TypeScript FNV-1a
 * non-cryptographic digest providers (`32`, `64`, `128`, `256`, `512`, and
 * `1024` bits) with big-endian byte vector output. Not part of the public API
 * surface.
 *
 * @module
 * @internal
 */

import type { DigestProvider, DigestProviderHasher } from "ttunlov:crypto/_digests/types";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { writeUint32 } from "ttunlov:encoding/binary";

export type FNV1aDigestAlgorithm =
  | "fnv1a-32"
  | "fnv1a-64"
  | "fnv1a-128"
  | "fnv1a-256"
  | "fnv1a-512"
  | "fnv1a-1024";

interface FNV1aBigIntSpec {
  readonly algorithm: Exclude<FNV1aDigestAlgorithm, "fnv1a-32">;
  readonly byteLength: number;
  readonly bitLength: bigint;
  readonly prime: bigint;
  readonly offsetBasis: bigint;
}

const FNV32_PRIME = 0x0100_0193;
const FNV32_OFFSET_BASIS = 0x811c_9dc5;

// Standard FNV-1a primes and offset basis constants.
const FNV1A_BIGINT_SPECS: readonly FNV1aBigIntSpec[] = [
  {
    algorithm: "fnv1a-64",
    byteLength: 8,
    bitLength: 64n,
    prime: 0x0000_0100_0000_01b3n,
    offsetBasis: 0xcbf2_9ce4_8422_2325n,
  },
  {
    algorithm: "fnv1a-128",
    byteLength: 16,
    bitLength: 128n,
    prime: 0x0000_0000_0100_0000_0000_0000_0000_013bn,
    offsetBasis: 0x6c62_272e_07bb_0142_62b8_2175_6295_c58dn,
  },
  {
    algorithm: "fnv1a-256",
    byteLength: 32,
    bitLength: 256n,
    prime: 0x0000_0000_0000_0000_0000_0100_0000_0000_0000_0000_0000_0000_0000_0000_0000_0163n,
    offsetBasis: 0xdd26_8dbc_aac5_5036_2d98_c384_c4e5_76cc_c8b1_5368_47b6_bbb3_1023_b4c8_caee_0535n,
  },
  {
    algorithm: "fnv1a-512",
    byteLength: 64,
    bitLength: 512n,
    prime: (1n << 344n) + (1n << 8n) + 0x57n,
    offsetBasis:
      0xb86d_b0b1_171f_4416_dca1_e50f_3099_90ac_ac87_d059_c900_0000_0000_0000_0000_0d21_e948_f68a_34c1_92f6_2ea7_9bc9_42db_e7ce_1820_3641_5f56_e34b_ac98_2aac_4afe_9fd9n,
  },
  {
    algorithm: "fnv1a-1024",
    byteLength: 128,
    bitLength: 1024n,
    prime: (1n << 680n) + (1n << 8n) + 0x8dn,
    offsetBasis:
      0x0000_0000_0000_0000_005f_7a76_758e_cc4d_32e5_6d5a_5910_28b7_4b29_fc42_23fd_ada1_6c3b_f34e_da36_74da_9a21_d900_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0000_0004_c6d7_eb6e_7380_2734_510a_555f_256c_c005_ae55_6bde_8cc9_c6a9_3b21_aff4_b16c_71ee_90b3n,
  },
];

function encodeBigIntBE(value: bigint, byteLength: number): Uint8Array {
  const output = new Uint8Array(byteLength);
  let remaining = value;
  for (let index = byteLength - 1; index >= 0; index -= 1) {
    output[index] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }
  return output;
}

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

function createFNV1a32Provider(): DigestProvider<FNV1aDigestAlgorithm> {
  return {
    algorithm: "fnv1a-32",
    byteLength: 4,
    createHasher(): DigestProviderHasher<FNV1aDigestAlgorithm> {
      let hash = FNV32_OFFSET_BASIS;
      let isDisposed = false;
      const hasher: DigestProviderHasher<FNV1aDigestAlgorithm> = {
        algorithm: "fnv1a-32",
        byteLength: 4,
        get disposed(): boolean {
          return isDisposed;
        },
        update(chunk: Readonly<Uint8Array> | string): DigestProviderHasher<FNV1aDigestAlgorithm> {
          if (isDisposed) {
            throw new TypeError("Hasher has already been disposed");
          }
          hash = updateFNV1a32(hash, bytesFromSource(chunk));
          return hasher;
        },
        finalize(): Promise<Uint8Array> {
          try {
            if (isDisposed) {
              throw new TypeError("Hasher has already been disposed");
            }
            isDisposed = true;
            return Promise.resolve(encodeUint32BE(hash));
          } catch (error: unknown) {
            return Promise.reject(error instanceof Error ? error : new Error(String(error)));
          }
        },
        [Symbol.dispose](): void {
          isDisposed = true;
        },
      };
      return hasher;
    },
    digestBytes(bytes: Readonly<Uint8Array>): Uint8Array {
      return encodeUint32BE(updateFNV1a32(FNV32_OFFSET_BASIS, bytes));
    },
  };
}

function createFNV1aBigIntProvider(spec: FNV1aBigIntSpec): DigestProvider<FNV1aDigestAlgorithm> {
  const mask = (1n << spec.bitLength) - 1n;

  function updateHash(currentHash: bigint, bytes: Readonly<Uint8Array>): bigint {
    let hash = currentHash;
    for (let index = 0; index < bytes.byteLength; index += 1) {
      hash = ((hash ^ BigInt(bytes[index] ?? 0)) * spec.prime) & mask;
    }
    return hash;
  }

  return {
    algorithm: spec.algorithm,
    byteLength: spec.byteLength,
    createHasher(): DigestProviderHasher<FNV1aDigestAlgorithm> {
      let hash = spec.offsetBasis;
      let isDisposed = false;
      const hasher: DigestProviderHasher<FNV1aDigestAlgorithm> = {
        algorithm: spec.algorithm,
        byteLength: spec.byteLength,
        get disposed(): boolean {
          return isDisposed;
        },
        update(chunk: Readonly<Uint8Array> | string): DigestProviderHasher<FNV1aDigestAlgorithm> {
          if (isDisposed) {
            throw new TypeError("Hasher has already been disposed");
          }
          hash = updateHash(hash, bytesFromSource(chunk));
          return hasher;
        },
        finalize(): Promise<Uint8Array> {
          try {
            if (isDisposed) {
              throw new TypeError("Hasher has already been disposed");
            }
            isDisposed = true;
            return Promise.resolve(encodeBigIntBE(hash, spec.byteLength));
          } catch (error: unknown) {
            return Promise.reject(error instanceof Error ? error : new Error(String(error)));
          }
        },
        [Symbol.dispose](): void {
          isDisposed = true;
        },
      };
      return hasher;
    },
    digestBytes(bytes: Readonly<Uint8Array>): Uint8Array {
      return encodeBigIntBE(updateHash(spec.offsetBasis, bytes), spec.byteLength);
    },
  };
}

/**
 * Digest providers for the FNV-1a family (`fnv1a-32` through `fnv1a-1024`).
 */
export const FNV1A_DIGEST_PROVIDERS: readonly DigestProvider<FNV1aDigestAlgorithm>[] = [
  createFNV1a32Provider(),
  ...FNV1A_BIGINT_SPECS.map((spec) => createFNV1aBigIntProvider(spec)),
];
