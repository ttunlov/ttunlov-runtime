/**
 * `ttunlov:crypto/digest`: One-shot and streaming hash digests covering both
 * cryptographic SHA (`SHA-1`, `SHA-256`, `SHA-384`, `SHA-512`) and
 * non-cryptographic FNV-1a (`32` through `1024` bits) families.
 *
 * @module
 */
export { DIGEST_ALGORITHMS } from "ttunlov:crypto/_digests/types";
export type {
  CryptographicDigestAlgorithm,
  DigestAlgorithm,
  DigestInput,
  Hasher,
  NonCryptographicDigestAlgorithm,
  SyncDigestInput,
} from "ttunlov:crypto/_digests/types";
export { createHasher, digest, digestSync } from "ttunlov:crypto/_digests/operations";
