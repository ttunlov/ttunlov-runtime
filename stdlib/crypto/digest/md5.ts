/**
 * Legacy non-cryptographic MD5 one-shot and streaming hash digests (for UUIDv3
 * and legacy checksum compatibility).
 *
 * @module ttunlov:crypto/digest/md5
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
 * Computes a one-shot `MD5` digest (16 bytes).
 *
 * @supports native
 */
export const md5: DigestFunction = /* @__PURE__ */ createNativeDigestFunction("md5", "MD5", 16, 64);

/**
 * Computes a synchronous one-shot `MD5` digest (16 bytes).
 *
 * @supports native
 */
export const md5Sync: SyncDigestFunction = /* @__PURE__ */ createNativeSyncDigestFunction(
  "md5",
  "MD5",
  16,
  64,
);

/**
 * Creates an incremental disposable `MD5` hasher.
 *
 * @supports native
 */
export const createMD5Hasher: HasherFactory = /* @__PURE__ */ createNativeHasherFactory("MD5", 16);
