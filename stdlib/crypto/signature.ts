/**
 * `ttunlov:crypto/signature`: Digital signatures (`Ed25519`, `ECDSA` over
 * `P-256`/`P-384`/`P-521`, `RSASSA-PKCS1-v1_5`, and `RSA-PSS`) backed by
 * native Rust `RustCrypto` crates.
 *
 * @module
 */
export { SIGNATURE_ALGORITHMS } from "ttunlov:crypto/_signatures/types";
export type {
  GenerateSignatureKeyPairOptions,
  ImportSigningKeyOptions,
  ImportVerifyingKeyOptions,
  RawVerifyingKeyAlgorithm,
  SignatureAlgorithm,
  SignatureKeyPair,
  SigningKey,
  SignOptions,
  VerifyingKey,
} from "ttunlov:crypto/_signatures/types";
export {
  exportSigningKeyJWK,
  exportSigningKeyPKCS8,
  exportVerifyingKeyJWK,
  exportVerifyingKeyRaw,
  exportVerifyingKeySPKI,
  generateKeyPair,
  importSigningKeyJWK,
  importSigningKeyPKCS8,
  importVerifyingKeyJWK,
  importVerifyingKeyRaw,
  importVerifyingKeySPKI,
  sign,
  verify,
} from "ttunlov:crypto/_signatures/operations";
