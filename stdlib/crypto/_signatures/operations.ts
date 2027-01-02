/**
 * `ttunlov:crypto/_signatures/operations`: Native digital signature key management, signing, and verification operations for `ttunlov:crypto/signature`.
 *
 * @module
 * @internal
 */

import type {
  GenerateSignatureKeyPairOptions,
  ImportSigningKeyOptions,
  ImportVerifyingKeyOptions,
  RawVerifyingKeyAlgorithm,
  SignatureAlgorithm,
  SignatureKeyPair,
  SignatureProvider,
  SigningKey,
  SignOptions,
  VerifyingKey,
} from "ttunlov:crypto/_signatures/types";
import type { DigestInput } from "ttunlov:crypto/digest";
import {
  createDisposableKeyPair,
  exportKeyBytes,
  exportKeyJWK,
  registerKeyHandle,
  releaseNativeKey,
  requireKeyId,
} from "ttunlov:crypto/_internal/keys";
import { readDigestInputBytes } from "ttunlov:crypto/_internal/streams";
import { ECDSA_SIGNATURE_PROVIDERS } from "ttunlov:crypto/_signatures/ecdsa";
import { ED25519_SIGNATURE_PROVIDER } from "ttunlov:crypto/_signatures/ed25519";
import { RSA_SIGNATURE_PROVIDERS } from "ttunlov:crypto/_signatures/rsa";

const SIGNATURE_PROVIDERS = new Map<SignatureAlgorithm, SignatureProvider<SignatureAlgorithm>>();
for (const provider of [
  ED25519_SIGNATURE_PROVIDER,
  ...ECDSA_SIGNATURE_PROVIDERS,
  ...RSA_SIGNATURE_PROVIDERS,
]) {
  SIGNATURE_PROVIDERS.set(provider.algorithm, provider);
}

function resolveSignatureProvider(
  algorithm: SignatureAlgorithm,
): SignatureProvider<SignatureAlgorithm> {
  const provider = SIGNATURE_PROVIDERS.get(algorithm);
  if (provider === undefined) {
    throw new TypeError(`Unsupported signature algorithm: ${algorithm}`);
  }
  return provider;
}

function createSigningKeyHandle(
  keyId: number,
  algorithm: SignatureAlgorithm,
  isExtractable: boolean,
): SigningKey {
  let isDisposed = false;
  const handle: SigningKey = {
    algorithm,
    isExtractable,
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      releaseNativeKey(keyId);
    },
  };
  registerKeyHandle(handle, keyId);
  return handle;
}

function createVerifyingKeyHandle(keyId: number, algorithm: SignatureAlgorithm): VerifyingKey {
  let isDisposed = false;
  const handle: VerifyingKey = {
    algorithm,
    get disposed(): boolean {
      return isDisposed;
    },
    [Symbol.dispose](): void {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      releaseNativeKey(keyId);
    },
  };
  registerKeyHandle(handle, keyId);
  return handle;
}

/**
 * Generates a digital signature key pair held in native memory.
 *
 * @param algorithm Signature algorithm from {@link SIGNATURE_ALGORITHMS}.
 * @param options Optional RSA hash, modulus length, and extractability settings.
 * @returns A disposable {@link SignatureKeyPair}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import { SIGNATURE_ALGORITHMS, generateKeyPair } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * ```
 */
export function generateKeyPair(
  algorithm: SignatureAlgorithm,
  options?: GenerateSignatureKeyPairOptions,
): Promise<SignatureKeyPair> {
  try {
    const provider = resolveSignatureProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const pair = provider.generateKeyPair(isExtractable, options);
    return Promise.resolve(
      createDisposableKeyPair(
        createSigningKeyHandle(pair.privateKeyId, algorithm, isExtractable),
        createVerifyingKeyHandle(pair.publicKeyId, algorithm),
      ),
    );
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a signing private key from DER-encoded private key bytes.
 *
 * @param algorithm Signature algorithm from {@link SIGNATURE_ALGORITHMS}.
 * @param pkcs8DER DER-encoded private key bytes.
 * @param options Optional RSA hash and extractability settings.
 * @returns A disposable {@link SigningKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportSigningKeyPKCS8,
 *   generateKeyPair,
 *   importSigningKeyPKCS8,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519, { isExtractable: true });
 * const pkcs8 = await exportSigningKeyPKCS8(pair.privateKey);
 * using restored = await importSigningKeyPKCS8(SIGNATURE_ALGORITHMS.ed25519, pkcs8);
 * ```
 */
export function importSigningKeyPKCS8(
  algorithm: SignatureAlgorithm,
  pkcs8DER: Readonly<Uint8Array>,
  options?: ImportSigningKeyOptions,
): Promise<SigningKey> {
  try {
    const provider = resolveSignatureProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const keyId = provider.importSigningKeyPKCS8(pkcs8DER, isExtractable, options);
    return Promise.resolve(createSigningKeyHandle(keyId, algorithm, isExtractable));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a signing private key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Signature algorithm from {@link SIGNATURE_ALGORITHMS}.
 * @param jwk Private JWK object.
 * @param options Optional RSA hash and extractability settings.
 * @returns A disposable {@link SigningKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportSigningKeyJWK,
 *   generateKeyPair,
 *   importSigningKeyJWK,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519, { isExtractable: true });
 * const jwk = await exportSigningKeyJWK(pair.privateKey);
 * using restored = await importSigningKeyJWK(SIGNATURE_ALGORITHMS.ed25519, jwk);
 * ```
 */
export function importSigningKeyJWK(
  algorithm: SignatureAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportSigningKeyOptions,
): Promise<SigningKey> {
  try {
    const provider = resolveSignatureProvider(algorithm);
    const isExtractable = options?.isExtractable ?? false;
    const keyId = provider.importSigningKeyJWK(jwk, isExtractable, options);
    return Promise.resolve(createSigningKeyHandle(keyId, algorithm, isExtractable));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a verifying public key from SubjectPublicKeyInfo (SPKI) DER bytes.
 *
 * @param algorithm Signature algorithm from {@link SIGNATURE_ALGORITHMS}.
 * @param spkiDER SPKI DER-encoded public key bytes.
 * @param options Optional RSA hash setting.
 * @returns A disposable {@link VerifyingKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportVerifyingKeySPKI,
 *   generateKeyPair,
 *   importVerifyingKeySPKI,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const spki = await exportVerifyingKeySPKI(pair.publicKey);
 * using restored = await importVerifyingKeySPKI(SIGNATURE_ALGORITHMS.ed25519, spki);
 * ```
 */
export function importVerifyingKeySPKI(
  algorithm: SignatureAlgorithm,
  spkiDER: Readonly<Uint8Array>,
  options?: ImportVerifyingKeyOptions,
): Promise<VerifyingKey> {
  try {
    const provider = resolveSignatureProvider(algorithm);
    const keyId = provider.importVerifyingKeySPKI(spkiDER, options);
    return Promise.resolve(createVerifyingKeyHandle(keyId, algorithm));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a raw `Ed25519` or `ECDSA` verifying public key.
 *
 * @param algorithm Curve-based signature algorithm supporting raw keys.
 * @param rawPublicKey 32-byte `Ed25519` key or uncompressed `ECDSA` elliptic-curve point.
 * @returns A disposable {@link VerifyingKey}.
 * @throws `TypeError` When `algorithm` does not support raw public keys.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportVerifyingKeyRaw,
 *   generateKeyPair,
 *   importVerifyingKeyRaw,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const raw = await exportVerifyingKeyRaw(pair.publicKey);
 * using restored = await importVerifyingKeyRaw(SIGNATURE_ALGORITHMS.ed25519, raw);
 * ```
 */
export function importVerifyingKeyRaw(
  algorithm: RawVerifyingKeyAlgorithm,
  rawPublicKey: Readonly<Uint8Array>,
): Promise<VerifyingKey> {
  try {
    const provider = resolveSignatureProvider(algorithm);
    const keyId = provider.importVerifyingKeyRaw(rawPublicKey);
    return Promise.resolve(createVerifyingKeyHandle(keyId, algorithm));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Imports a verifying public key from a JSON Web Key (JWK) object.
 *
 * @param algorithm Signature algorithm from {@link SIGNATURE_ALGORITHMS}.
 * @param jwk Public JWK object.
 * @param options Optional RSA hash setting.
 * @returns A disposable {@link VerifyingKey}.
 * @throws `TypeError` When `algorithm` or `hash` is unsupported.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportVerifyingKeyJWK,
 *   generateKeyPair,
 *   importVerifyingKeyJWK,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const jwk = await exportVerifyingKeyJWK(pair.publicKey);
 * using restored = await importVerifyingKeyJWK(SIGNATURE_ALGORITHMS.ed25519, jwk);
 * ```
 */
export function importVerifyingKeyJWK(
  algorithm: SignatureAlgorithm,
  jwk: Readonly<Record<string, unknown>>,
  options?: ImportVerifyingKeyOptions,
): Promise<VerifyingKey> {
  try {
    const provider = resolveSignatureProvider(algorithm);
    const keyId = provider.importVerifyingKeyJWK(jwk, options);
    return Promise.resolve(createVerifyingKeyHandle(keyId, algorithm));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link SigningKey} as DER-encoded private key bytes.
 *
 * @param key Extractable signing private key handle.
 * @returns DER-encoded private key bytes.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportSigningKeyPKCS8,
 *   generateKeyPair,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519, { isExtractable: true });
 * const pkcs8 = await exportSigningKeyPKCS8(pair.privateKey);
 * ```
 */
export function exportSigningKeyPKCS8(key: SigningKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "SigningKey");
    return Promise.resolve(exportKeyBytes(keyId, "pkcs8"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports an extractable {@link SigningKey} as a JSON Web Key (JWK) object.
 *
 * @param key Extractable signing private key handle.
 * @returns Private JWK object.
 * @throws `DOMException` When `key` is not extractable.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportSigningKeyJWK,
 *   generateKeyPair,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519, { isExtractable: true });
 * const jwk = await exportSigningKeyJWK(pair.privateKey);
 * ```
 */
export function exportSigningKeyJWK(key: SigningKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "SigningKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports a {@link VerifyingKey} as SubjectPublicKeyInfo (SPKI) DER bytes.
 *
 * @param key Verifying public key handle.
 * @returns SPKI DER-encoded bytes.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportVerifyingKeySPKI,
 *   generateKeyPair,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const spki = await exportVerifyingKeySPKI(pair.publicKey);
 * ```
 */
export function exportVerifyingKeySPKI(key: VerifyingKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "VerifyingKey");
    return Promise.resolve(exportKeyBytes(keyId, "spki"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports a raw `Ed25519` or `ECDSA` {@link VerifyingKey}.
 *
 * @param key Verifying public key handle.
 * @returns Raw public key bytes.
 * @throws `DOMException` When `key` uses an RSA algorithm without raw export support.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportVerifyingKeyRaw,
 *   generateKeyPair,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const raw = await exportVerifyingKeyRaw(pair.publicKey);
 * ```
 */
export function exportVerifyingKeyRaw(key: VerifyingKey): Promise<Uint8Array> {
  try {
    const keyId = requireKeyId(key, "VerifyingKey");
    return Promise.resolve(exportKeyBytes(keyId, "raw"));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Exports a {@link VerifyingKey} as a JSON Web Key (JWK) object.
 *
 * @param key Verifying public key handle.
 * @returns Public JWK object.
 * @throws `TypeError` When `key` has already been disposed.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   exportVerifyingKeyJWK,
 *   generateKeyPair,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const jwk = await exportVerifyingKeyJWK(pair.publicKey);
 * ```
 */
export function exportVerifyingKeyJWK(key: VerifyingKey): Promise<Record<string, unknown>> {
  try {
    const keyId = requireKeyId(key, "VerifyingKey");
    return Promise.resolve(exportKeyJWK(keyId));
  } catch (error: unknown) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}

/**
 * Signs binary data, UTF-8 text, a `Blob`, or a `ReadableStream<Uint8Array>`
 * using `privateKey`.
 *
 * @param privateKey Signing private key handle.
 * @param input Message payload to sign.
 * @param options Optional ECDSA hash or RSA-PSS salt length settings.
 * @returns Raw signature bytes (concatenated `r || s` for ECDSA).
 * @throws `TypeError` When `privateKey` has already been disposed or `input` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import { SIGNATURE_ALGORITHMS, generateKeyPair, sign } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const signature = await sign(pair.privateKey, "hello world");
 * ```
 */
export async function sign(
  privateKey: SigningKey,
  input: DigestInput,
  options?: SignOptions,
): Promise<Uint8Array> {
  const keyId = requireKeyId(privateKey, "SigningKey");
  const messageBytes = await readDigestInputBytes(input);
  return resolveSignatureProvider(privateKey.algorithm).sign(keyId, messageBytes, options);
}

/**
 * Verifies a digital signature against `publicKey` and `input`.
 *
 * @param publicKey Verifying public key handle.
 * @param signature Signature bytes to verify.
 * @param input Original message payload.
 * @param options Optional ECDSA hash or RSA-PSS salt length settings.
 * @returns `true` when `signature` is valid for `input`.
 * @throws `TypeError` When `publicKey` has already been disposed or `input` is invalid.
 * @supports native
 *
 * @example
 * ```ts
 * import {
 *   SIGNATURE_ALGORITHMS,
 *   generateKeyPair,
 *   sign,
 *   verify,
 * } from "ttunlov:crypto/signature";
 *
 * using pair = await generateKeyPair(SIGNATURE_ALGORITHMS.ed25519);
 * const signature = await sign(pair.privateKey, "hello world");
 * const isValid = await verify(pair.publicKey, signature, "hello world");
 * ```
 */
export async function verify(
  publicKey: VerifyingKey,
  signature: Readonly<Uint8Array>,
  input: DigestInput,
  options?: SignOptions,
): Promise<boolean> {
  const keyId = requireKeyId(publicKey, "VerifyingKey");
  const messageBytes = await readDigestInputBytes(input);
  return resolveSignatureProvider(publicKey.algorithm).verify(
    keyId,
    signature,
    messageBytes,
    options,
  );
}
