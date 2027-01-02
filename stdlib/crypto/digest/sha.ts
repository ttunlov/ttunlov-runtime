/**
 * Cryptographic SHA-1, SHA-256, SHA-384, and SHA-512 one-shot and streaming
 * hash digests backed by native Rust `RustCrypto` crates.
 *
 * @module ttunlov:crypto/digest/sha
 */

import type {
  DigestFunction,
  HasherFactory,
  SyncDigestFunction,
} from "ttunlov:crypto/digest/types";
import {
  createNativeDigestFunction,
  createNativeHasherFactory,
  createNativeSyncDigestFunction,
} from "ttunlov:crypto/digest/_internal/native";

/**
 * Computes a one-shot `SHA-1` digest (20 bytes).
 *
 * @supports native
 */
export const sha1: DigestFunction = /* @__PURE__ */ createNativeDigestFunction(
  "sha-1",
  "SHA-1",
  20,
  64,
);

/**
 * Computes a one-shot `SHA-256` digest (32 bytes).
 *
 * @supports native
 */
export const sha256: DigestFunction = /* @__PURE__ */ createNativeDigestFunction(
  "sha-256",
  "SHA-256",
  32,
  64,
);

/**
 * Computes a one-shot `SHA-384` digest (48 bytes).
 *
 * @supports native
 */
export const sha384: DigestFunction = /* @__PURE__ */ createNativeDigestFunction(
  "sha-384",
  "SHA-384",
  48,
  128,
);

/**
 * Computes a one-shot `SHA-512` digest (64 bytes).
 *
 * @supports native
 */
export const sha512: DigestFunction = /* @__PURE__ */ createNativeDigestFunction(
  "sha-512",
  "SHA-512",
  64,
  128,
);

/**
 * Computes a synchronous one-shot `SHA-1` digest (20 bytes).
 *
 * @supports native
 */
export const sha1Sync: SyncDigestFunction = /* @__PURE__ */ createNativeSyncDigestFunction(
  "sha-1",
  "SHA-1",
  20,
  64,
);

/**
 * Computes a synchronous one-shot `SHA-256` digest (32 bytes).
 *
 * @supports native
 */
export const sha256Sync: SyncDigestFunction = /* @__PURE__ */ createNativeSyncDigestFunction(
  "sha-256",
  "SHA-256",
  32,
  64,
);

/**
 * Computes a synchronous one-shot `SHA-384` digest (48 bytes).
 *
 * @supports native
 */
export const sha384Sync: SyncDigestFunction = /* @__PURE__ */ createNativeSyncDigestFunction(
  "sha-384",
  "SHA-384",
  48,
  128,
);

/**
 * Computes a synchronous one-shot `SHA-512` digest (64 bytes).
 *
 * @supports native
 */
export const sha512Sync: SyncDigestFunction = /* @__PURE__ */ createNativeSyncDigestFunction(
  "sha-512",
  "SHA-512",
  64,
  128,
);

/**
 * Creates an incremental disposable `SHA-1` hasher.
 *
 * @supports native
 */
export const createSHA1Hasher: HasherFactory = /* @__PURE__ */ createNativeHasherFactory(
  "SHA-1",
  20,
);

/**
 * Creates an incremental disposable `SHA-256` hasher.
 *
 * @supports native
 */
export const createSHA256Hasher: HasherFactory = /* @__PURE__ */ createNativeHasherFactory(
  "SHA-256",
  32,
);

/**
 * Creates an incremental disposable `SHA-384` hasher.
 *
 * @supports native
 */
export const createSHA384Hasher: HasherFactory = /* @__PURE__ */ createNativeHasherFactory(
  "SHA-384",
  48,
);

/**
 * Creates an incremental disposable `SHA-512` hasher.
 *
 * @supports native
 */
export const createSHA512Hasher: HasherFactory = /* @__PURE__ */ createNativeHasherFactory(
  "SHA-512",
  64,
);
