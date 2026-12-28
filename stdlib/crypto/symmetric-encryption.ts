/**
 * `ttunlov:crypto/symmetric-encryption`: Symmetric encryption (`AES-GCM`,
 * `AES-CBC`, `AES-CTR`, `ChaCha20-Poly1305`) and key wrapping
 * (`AES-KW`) backed by native Rust `RustCrypto` crates.
 *
 * @module
 */
export { SYMMETRIC_ALGORITHMS } from "ttunlov:crypto/_symmetric-encryptions/types";
export type {
  AESCBCParameters,
  AESCTRParameters,
  AESGCMParameters,
  AESKeyLengthBits,
  ChaCha20Poly1305Parameters,
  GenerateSymmetricKeyOptions,
  ImportSymmetricKeyOptions,
  SymmetricAlgorithm,
  SymmetricCipherParameters,
  SymmetricKey,
} from "ttunlov:crypto/_symmetric-encryptions/types";
export {
  decrypt,
  encrypt,
  exportSymmetricKey,
  exportSymmetricKeyJWK,
  generateSymmetricKey,
  importSymmetricKey,
  importSymmetricKeyJWK,
  unwrapKey,
  wrapKey,
} from "ttunlov:crypto/_symmetric-encryptions/operations";
