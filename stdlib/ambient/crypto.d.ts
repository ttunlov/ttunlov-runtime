/**
 * OS-backed CSPRNG, UUID v4 generation, hashing, symmetric encryption, signatures, key agreement, and key derivation on `globalThis.crypto`.
 *
 * @module globalThis/crypto
 * @category Globals
 */

/** Base dictionary identifying a cryptographic algorithm by `name`. */
interface Algorithm {
  /** Case-insensitive algorithm name (e.g., `"AES-GCM"`, `"SHA-256"`). */
  name: string;
}

/** Algorithm descriptor stored on `CryptoKey.algorithm`. */
interface KeyAlgorithm {
  /** Canonical algorithm name associated with the key. */
  name: string;
}

/** Algorithm identifier representing a cryptographic hash function. */
interface HashAlgorithmIdentifier extends Algorithm {}

/** Key generation parameters for AES algorithms (`AES-GCM`, `AES-CBC`, `AES-CTR`, `AES-KW`). */
interface AesKeyGenParams extends Algorithm {
  /** Key length in bits (`128`, `192`, or `256`). */
  length: number;
}

/** Encryption/decryption parameters for `AES-CBC`. */
interface AesCbcParams extends Algorithm {
  /** 16-byte initialization vector. */
  iv: BufferSource;
}

/** Encryption/decryption parameters for `AES-CTR`. */
interface AesCtrParams extends Algorithm {
  /** 16-byte initial counter block. */
  counter: BufferSource;
  /** Number of bits in `counter` used as the incrementing counter (`1`–`128`). */
  length: number;
}

/** Authenticated encryption/decryption parameters for `AES-GCM`. */
interface AesGcmParams extends Algorithm {
  /** Optional additional authenticated data (AAD) that is authenticated but not encrypted. */
  additionalData?: BufferSource;
  /** Unique initialization vector / nonce (12 bytes recommended). */
  iv: BufferSource;
  /** Optional authentication tag length in bits (defaults to `128`). */
  tagLength?: number;
}

/** Key generation and import parameters for `HMAC`. */
interface HmacKeyGenParams extends Algorithm {
  /** Digest algorithm identifier (e.g., `"SHA-256"`, `"SHA-384"`, `"SHA-512"`). */
  hash: AlgorithmIdentifier;
  /** Optional key length in bits. */
  length?: number;
}

/** Key generation parameters for elliptic curve algorithms (`ECDSA`, `ECDH`). */
interface EcKeyGenParams extends Algorithm {
  /** Named curve identifier (`"P-256"`, `"P-384"`, or `"P-521"`). */
  namedCurve: string;
}

/** Key derivation parameters for `ECDH` / `X25519` key agreement. */
interface EcdhKeyDeriveParams extends Algorithm {
  /** Peer's public `CryptoKey`. */
  public: CryptoKey;
}

/** Signing and verification parameters for `ECDSA`. */
interface EcdsaParams extends Algorithm {
  /** Digest algorithm identifier (e.g., `"SHA-256"`, `"SHA-384"`, `"SHA-512"`). */
  hash: AlgorithmIdentifier;
}

/** Key generation parameters for RSA algorithms (`RSASSA-PKCS1-v1_5`, `RSA-PSS`, `RSA-OAEP`). */
interface RsaHashedKeyGenParams extends Algorithm {
  /** Digest algorithm identifier (e.g., `"SHA-256"`, `"SHA-384"`, `"SHA-512"`). */
  hash: AlgorithmIdentifier;
  /** RSA modulus length in bits (e.g., `2048`, `4096`). */
  modulusLength: number;
  /** Big-endian public exponent bytes (typically `new Uint8Array([1, 0, 1])` for `65537`). */
  publicExponent: Uint8Array<ArrayBuffer>;
}

/** Encryption/decryption parameters for `RSA-OAEP`. */
interface RsaOaepParams extends Algorithm {
  /** Optional label bytes bound to the ciphertext. */
  label?: BufferSource;
}

/** Signing and verification parameters for `RSA-PSS`. */
interface RsaPssParams extends Algorithm {
  /** Random salt length in bytes. */
  saltLength: number;
}

/** Key derivation parameters for `HKDF`. */
interface HkdfParams extends Algorithm {
  /** Digest algorithm identifier (e.g., `"SHA-256"`). */
  hash: AlgorithmIdentifier;
  /** Application-specific context/info bytes for the HKDF expand step. */
  info: BufferSource;
  /** Salt bytes for the HKDF extract step. */
  salt: BufferSource;
}

/** Key derivation parameters for `PBKDF2`. */
interface Pbkdf2Params extends Algorithm {
  /** Digest algorithm identifier (e.g., `"SHA-256"`). */
  hash: AlgorithmIdentifier;
  /** Number of PBKDF2 iterations. */
  iterations: number;
  /** Cryptographically random salt bytes. */
  salt: BufferSource;
}

/** JSON Web Key representation used with `"jwk"` import/export. */
interface JsonWebKey {
  /** Intended algorithm identifier (e.g., `"A256GCM"`, `"ES256"`). */
  alg?: string;
  /** Curve name for EC / OKP keys (e.g., `"P-256"`, `"Ed25519"`, `"X25519"`). */
  crv?: string;
  /** Base64url-encoded private key value. */
  d?: string;
  /** Base64url-encoded RSA first factor CRT exponent. */
  dp?: string;
  /** Base64url-encoded RSA second factor CRT exponent. */
  dq?: string;
  /** Base64url-encoded RSA public exponent. */
  e?: string;
  /** Whether the key is extractable. */
  ext?: boolean;
  /** Base64url-encoded symmetric key value (`kty: "oct"`). */
  k?: string;
  /** Permitted key operations. */
  key_ops?: string[];
  /** Key type (`"RSA"`, `"EC"`, `"OKP"`, or `"oct"`). */
  kty?: string;
  /** Base64url-encoded RSA modulus. */
  n?: string;
  /** Base64url-encoded RSA first prime factor. */
  p?: string;
  /** Base64url-encoded RSA second prime factor. */
  q?: string;
  /** Base64url-encoded RSA first CRT coefficient. */
  qi?: string;
  /** Intended public key use (`"sig"` or `"enc"`). */
  use?: string;
  /** Base64url-encoded EC / OKP X coordinate. */
  x?: string;
  /** Base64url-encoded EC Y coordinate. */
  y?: string;
}

/**
 * Algorithm name string or parameter object passed to `SubtleCrypto` methods.
 *
 * @example
 * ```ts
 * const alg: AlgorithmIdentifier = { name: "SHA-256" };
 * const digest = await crypto.subtle.digest(alg, new TextEncoder().encode("abc"));
 * console.log(digest.byteLength);
 * ```
 */
type AlgorithmIdentifier =
  | Algorithm
  | AesKeyGenParams
  | AesCbcParams
  | AesCtrParams
  | AesGcmParams
  | HmacKeyGenParams
  | EcKeyGenParams
  | EcdhKeyDeriveParams
  | EcdsaParams
  | RsaHashedKeyGenParams
  | RsaOaepParams
  | RsaPssParams
  | HkdfParams
  | Pbkdf2Params
  | string;

/**
 * Key serialization format accepted by `importKey()`, `exportKey()`,
 * `wrapKey()`, and `unwrapKey()`.
 *
 * @example
 * ```ts
 * const format: KeyFormat = "spki";
 * const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
 * const exported = await crypto.subtle.exportKey(format, pair.publicKey);
 * console.log(exported.byteLength);
 * ```
 */
type KeyFormat = "jwk" | "pkcs8" | "raw" | "spki";

/**
 * Classification of a `CryptoKey` instance (`"public"`, `"private"`, or
 * `"secret"`).
 *
 * @example
 * ```ts
 * const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]);
 * const type: KeyType = key.type;
 * console.log(type);
 * ```
 */
type KeyType = "private" | "public" | "secret";

/**
 * Cryptographic operation permitted for a `CryptoKey`.
 *
 * @example
 * ```ts
 * const usages: readonly KeyUsage[] = ["encrypt", "decrypt"];
 * const aesKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, false, usages);
 * console.log(aesKey.usages);
 * ```
 */
type KeyUsage =
  | "decrypt"
  | "deriveBits"
  | "deriveKey"
  | "encrypt"
  | "sign"
  | "unwrapKey"
  | "verify"
  | "wrapKey";

/**
 * Opaque cryptographic key handle managed by `SubtleCrypto`, with algorithm
 * metadata and usage constraints.
 *
 * @example
 * ```ts
 * const hmacKey = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, [
 *   "sign",
 *   "verify",
 * ]);
 *
 * console.log(hmacKey.type, hmacKey.extractable, hmacKey.usages);
 * ```
 */
interface CryptoKey {
  /** Algorithm descriptor associated with the key. */
  readonly algorithm: KeyAlgorithm;
  /** Whether the key material can be exported via `exportKey()` or `wrapKey()`. */
  readonly extractable: boolean;
  /** Classification of the key (`"secret"`, `"public"`, or `"private"`). */
  readonly type: KeyType;
  /** Operations permitted with this key. */
  readonly usages: readonly KeyUsage[];
}

/**
 * Asymmetric key pair containing `privateKey` and `publicKey` handles produced
 * by `SubtleCrypto.generateKey()`.
 *
 * @example
 * ```ts
 * const ed25519Pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
 * console.log(ed25519Pair.publicKey.type, ed25519Pair.privateKey.type);
 * ```
 */
interface CryptoKeyPair {
  /** The private key of the pair. */
  privateKey: CryptoKey;
  /** The public key of the pair. */
  publicKey: CryptoKey;
}

/**
 * Asynchronous cryptographic primitives exposed at `crypto.subtle`.
 *
 * Supported algorithms:
 * - **Symmetric Encryption / Key Wrapping:** `AES-GCM`, `AES-CBC`, `AES-CTR`,
 *   `AES-KW`, `ChaCha20-Poly1305`
 * - **Signatures & Key Agreement:** `Ed25519`, `X25519`, `ECDSA` (`P-256`,
 *   `P-384`, `P-521`), `ECDH` (`P-256`, `P-384`, `P-521`),
 *   `RSASSA-PKCS1-v1_5`, `RSA-PSS`, `RSA-OAEP`
 * - **Digests, MACs & KDFs:** `SHA-256`, `SHA-384`, `SHA-512` (and `SHA-1` for
 *   digest/HMAC/PBKDF2 legacy spec compliance), `HMAC`, `HKDF`, `PBKDF2`
 */
interface SubtleCrypto {
  /**
   * Decrypts `data` using `algorithm` and `key`.
   *
   * @param algorithm Encryption algorithm parameters (such as `{ name: "AES-GCM", iv }`, `{ name: "ChaCha20-Poly1305", iv }`, `AES-CBC`, `AES-CTR`, or `RSA-OAEP`).
   * @param key A `CryptoKey` with `"decrypt"` in `usages`.
   * @param data Ciphertext bytes.
   * @returns Promise resolving to an `ArrayBuffer` containing the plaintext.
   * @throws `DOMException` When `key.usages` lacks `"decrypt"` (`"InvalidAccessError"`), or authentication tag verification or padding fails (`"OperationError"`).
   *
   * @example
   * ```ts
   * const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
   *   "encrypt",
   *   "decrypt",
   * ]);
   * const iv = crypto.getRandomValues(new Uint8Array(12));
   * const plaintext = new TextEncoder().encode("secret payload");
   *
   * const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);
   * const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
   * console.log(new TextDecoder().decode(decrypted));
   * ```
   */
  decrypt(algorithm: AlgorithmIdentifier, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>;

  /**
   * Derives `length` bits of raw key material from `baseKey` using `ECDH`,
   * `X25519`, `HKDF`, or `PBKDF2`.
   *
   * @param algorithm Key derivation parameters.
   * @param baseKey Base `CryptoKey` with `"deriveBits"` usage.
   * @param length Number of bits to derive (a multiple of 8 for KDFs, or optional/null for `ECDH`/`X25519` to derive full coordinate bytes).
   * @returns Promise resolving to an `ArrayBuffer` containing the derived bits.
   * @throws `DOMException` When `"deriveBits"` usage is missing (`"InvalidAccessError"`), or `length` is invalid (`"OperationError"`).
   *
   * @example
   * ```ts
   * const alice = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
   * const bob = await crypto.subtle.generateKey("X25519", false, ["deriveBits"]);
   *
   * const sharedSecret = await crypto.subtle.deriveBits(
   *   { name: "X25519", public: bob.publicKey },
   *   alice.privateKey,
   *   256,
   * );
   * console.log(new Uint8Array(sharedSecret).toHex());
   * ```
   */
  deriveBits(
    algorithm: AlgorithmIdentifier,
    baseKey: CryptoKey,
    length?: number | null,
  ): Promise<ArrayBuffer>;

  /**
   * Derives a `CryptoKey` from `baseKey` using `ECDH`, `X25519`, `HKDF`, or
   * `PBKDF2`.
   *
   * @param algorithm Key derivation parameters.
   * @param baseKey Base `CryptoKey` with `"deriveKey"` usage.
   * @param derivedKeyType Target algorithm for the derived key (e.g., `{ name: "AES-GCM", length: 256 }`).
   * @param extractable Whether the derived key may be exported.
   * @param keyUsages Permitted usages for the derived key.
   * @returns Promise resolving to the derived `CryptoKey`.
   * @throws `DOMException` When usages are invalid or the algorithm is unsupported or mismatched (`"InvalidAccessError"` or `"NotSupportedError"`).
   *
   * @example
   * ```ts
   * const passwordBytes = new TextEncoder().encode("correct horse battery staple");
   * const baseKey = await crypto.subtle.importKey("raw", passwordBytes, "PBKDF2", false, ["deriveKey"]);
   *
   * const aesKey = await crypto.subtle.deriveKey(
   *   {
   *     name: "PBKDF2",
   *     salt: crypto.getRandomValues(new Uint8Array(16)),
   *     iterations: 100_000,
   *     hash: "SHA-256",
   *   },
   *   baseKey,
   *   { name: "AES-GCM", length: 256 },
   *   false,
   *   ["encrypt", "decrypt"],
   * );
   *
   * console.log(aesKey.algorithm.name);
   * ```
   */
  deriveKey(
    algorithm: AlgorithmIdentifier,
    baseKey: CryptoKey,
    derivedKeyType: AlgorithmIdentifier,
    extractable: boolean,
    keyUsages: readonly KeyUsage[],
  ): Promise<CryptoKey>;

  /**
   * Computes a cryptographic hash digest of `data` using `"SHA-256"`,
   * `"SHA-384"`, `"SHA-512"`, or `"SHA-1"`.
   *
   * @param algorithm Digest algorithm name or `{ name }`.
   * @param data Input bytes to hash.
   * @returns Promise resolving to an `ArrayBuffer` containing the raw digest bytes.
   * @throws `DOMException` When `algorithm` is not a supported digest algorithm (`"NotSupportedError"`).
   *
   * @example
   * ```ts
   * const payload = new TextEncoder().encode("hello ttunlov");
   * const hash = await crypto.subtle.digest("SHA-256", payload);
   * console.log(new Uint8Array(hash).toHex());
   * ```
   */
  digest(algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer>;

  /**
   * Encrypts `data` using `algorithm` and `key`.
   *
   * @param algorithm Encryption algorithm parameters (`AES-GCM`, `AES-CBC`, `AES-CTR`, `ChaCha20-Poly1305`, or `RSA-OAEP`).
   * @param key A `CryptoKey` with `"encrypt"` in `usages`.
   * @param data Plaintext bytes.
   * @returns Promise resolving to an `ArrayBuffer` containing the ciphertext (and authentication tag for AEAD algorithms).
   * @throws `DOMException` When `key.usages` lacks `"encrypt"` (`"InvalidAccessError"`), or encryption fails (`"OperationError"`).
   *
   * @example
   * ```ts
   * const key = await crypto.subtle.generateKey("ChaCha20-Poly1305", false, ["encrypt", "decrypt"]);
   * const iv = crypto.getRandomValues(new Uint8Array(12));
   * const ciphertext = await crypto.subtle.encrypt(
   *   { name: "ChaCha20-Poly1305", iv },
   *   key,
   *   new TextEncoder().encode("authenticated message"),
   * );
   * console.log(`Encrypted byte length: ${ciphertext.byteLength}`);
   * ```
   */
  encrypt(algorithm: AlgorithmIdentifier, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>;

  /**
   * Exports an extractable `CryptoKey` as a `JsonWebKey` (`"jwk"`).
   *
   * @param format `"jwk"` output format.
   * @param key A `CryptoKey` with `extractable === true`.
   * @returns Promise resolving to the exported `JsonWebKey`.
   * @throws `DOMException` When `key.extractable` is `false` (`"InvalidAccessError"`), or the format is incompatible with `key.type` (`"NotSupportedError"`).
   */
  exportKey(format: "jwk", key: CryptoKey): Promise<JsonWebKey>;
  /**
   * Exports an extractable `CryptoKey` in `"raw"`, `"pkcs8"`, or `"spki"`
   * binary format.
   *
   * @param format Output key format (`"raw"`, `"pkcs8"`, or `"spki"`).
   * @param key A `CryptoKey` with `extractable === true`.
   * @returns Promise resolving to an `ArrayBuffer` containing the serialized key bytes.
   * @throws `DOMException` When `key.extractable` is `false` (`"InvalidAccessError"`), or the format is incompatible with `key.type` (`"NotSupportedError"`).
   *
   * @example
   * ```ts
   * const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
   * const spki = await crypto.subtle.exportKey("spki", pair.publicKey);
   * console.log(`SPKI bytes: ${spki.byteLength}`);
   * ```
   */
  exportKey(format: Exclude<KeyFormat, "jwk">, key: CryptoKey): Promise<ArrayBuffer>;

  /**
   * Generates a new asymmetric `CryptoKeyPair`.
   *
   * @param algorithm Asymmetric key generation parameters (`RsaHashedKeyGenParams`, `EcKeyGenParams`, `"Ed25519"`, or `"X25519"`).
   * @param extractable Whether the generated private key material can be exported.
   * @param keyUsages Permitted operations for the generated keys.
   * @returns Promise resolving to the generated `CryptoKeyPair`.
   * @throws `DOMException` When usages are invalid or parameters are unsupported (`"SyntaxError"` or `"NotSupportedError"`).
   *
   * @example
   * ```ts
   * const ecdsaPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
   *   "sign",
   *   "verify",
   * ]);
   * console.log(ecdsaPair.publicKey.algorithm.name);
   * ```
   */
  generateKey(
    algorithm: RsaHashedKeyGenParams | EcKeyGenParams | "Ed25519" | "X25519",
    extractable: boolean,
    keyUsages: readonly KeyUsage[],
  ): Promise<CryptoKeyPair>;
  /**
   * Generates a new symmetric `CryptoKey`.
   *
   * @param algorithm Symmetric key generation parameters (`AesKeyGenParams`, `HmacKeyGenParams`, or `"ChaCha20-Poly1305"`).
   * @param extractable Whether the generated secret key material can be exported.
   * @param keyUsages Permitted operations for the generated key.
   * @returns Promise resolving to the generated `CryptoKey`.
   * @throws `DOMException` When usages are invalid or parameters are unsupported (`"SyntaxError"` or `"NotSupportedError"`).
   */
  generateKey(
    algorithm: AesKeyGenParams | HmacKeyGenParams | "ChaCha20-Poly1305",
    extractable: boolean,
    keyUsages: readonly KeyUsage[],
  ): Promise<CryptoKey>;

  /**
   * Imports a `JsonWebKey` (`"jwk"`) into a `CryptoKey`.
   *
   * @param format `"jwk"` input format.
   * @param keyData JWK object to import.
   * @param algorithm Target algorithm parameters.
   * @param extractable Whether the imported key may be exported later.
   * @param keyUsages Permitted usages.
   * @returns Promise resolving to the imported `CryptoKey`.
   * @throws `DOMException` When `keyData` is malformed (`"DataError"`), or `keyUsages` is invalid for the key type (`"SyntaxError"`).
   */
  importKey(
    format: "jwk",
    keyData: JsonWebKey,
    algorithm: AlgorithmIdentifier,
    extractable: boolean,
    keyUsages: readonly KeyUsage[],
  ): Promise<CryptoKey>;
  /**
   * Imports binary key material (`"raw"`, `"pkcs8"`, or `"spki"`) into a
   * `CryptoKey`.
   *
   * @param format Input format (`"raw"`, `"pkcs8"`, or `"spki"`).
   * @param keyData Serialized key bytes.
   * @param algorithm Target algorithm parameters.
   * @param extractable Whether the imported key may be exported later.
   * @param keyUsages Permitted usages.
   * @returns Promise resolving to the imported `CryptoKey`.
   * @throws `DOMException` When `keyData` is malformed (`"DataError"`), or `keyUsages` is invalid for the key type (`"SyntaxError"`).
   *
   * @example
   * ```ts
   * const rawSecret = crypto.getRandomValues(new Uint8Array(32));
   * const hkdfKey = await crypto.subtle.importKey("raw", rawSecret, "HKDF", false, ["deriveBits"]);
   * console.log(hkdfKey.type);
   * ```
   */
  importKey(
    format: Exclude<KeyFormat, "jwk">,
    keyData: BufferSource,
    algorithm: AlgorithmIdentifier,
    extractable: boolean,
    keyUsages: readonly KeyUsage[],
  ): Promise<CryptoKey>;

  /**
   * Computes a digital signature or MAC over `data` using `algorithm` and
   * `key`.
   *
   * @param algorithm Signing algorithm (`Ed25519`, `ECDSA`, `RSASSA-PKCS1-v1_5`, `RSA-PSS`, or `HMAC`).
   * @param key A `CryptoKey` with `"sign"` in `usages`.
   * @param data Message bytes to sign.
   * @returns Promise resolving to an `ArrayBuffer` containing the signature or MAC bytes.
   * @throws `DOMException` When `key.usages` lacks `"sign"` (`"InvalidAccessError"`).
   *
   * @example
   * ```ts
   * const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
   * const message = new TextEncoder().encode("signed-payload");
   * const signature = await crypto.subtle.sign("Ed25519", pair.privateKey, message);
   * console.log(`Signature bytes: ${signature.byteLength}`);
   * ```
   */
  sign(algorithm: AlgorithmIdentifier, key: CryptoKey, data: BufferSource): Promise<ArrayBuffer>;

  /**
   * Decrypts `wrappedKey` using `unwrappingKey` and imports the unwrapped
   * material as a `CryptoKey`.
   *
   * @param format Format of the wrapped key payload (`"raw"`, `"pkcs8"`, `"spki"`, or `"jwk"`).
   * @param wrappedKey Encrypted key bytes.
   * @param unwrappingKey Key with `"unwrapKey"` usage.
   * @param unwrapAlgorithm Algorithm used to decrypt `wrappedKey` (such as `"AES-KW"` or `{ name: "AES-GCM", iv }`).
   * @param unwrappedKeyAlgorithm Algorithm of the resulting `CryptoKey`.
   * @param extractable Whether the unwrapped key can be exported.
   * @param keyUsages Permitted usages on the unwrapped key.
   * @returns Promise resolving to the unwrapped `CryptoKey`.
   * @throws `DOMException` When unwrapping fails or usages are invalid (`"InvalidAccessError"` or `"OperationError"`).
   *
   * @example
   * ```ts
   * const kek = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, false, [
   *   "wrapKey",
   *   "unwrapKey",
   * ]);
   * const dek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
   *   "encrypt",
   *   "decrypt",
   * ]);
   *
   * const wrapped = await crypto.subtle.wrapKey("raw", dek, kek, "AES-KW");
   * const unwrapped = await crypto.subtle.unwrapKey(
   *   "raw",
   *   wrapped,
   *   kek,
   *   "AES-KW",
   *   { name: "AES-GCM", length: 256 },
   *   false,
   *   ["encrypt", "decrypt"],
   * );
   * console.log(unwrapped.algorithm.name);
   * ```
   */
  unwrapKey(
    format: KeyFormat,
    wrappedKey: BufferSource,
    unwrappingKey: CryptoKey,
    unwrapAlgorithm: AlgorithmIdentifier,
    unwrappedKeyAlgorithm: AlgorithmIdentifier,
    extractable: boolean,
    keyUsages: readonly KeyUsage[],
  ): Promise<CryptoKey>;

  /**
   * Verifies `signature` against `data` using `algorithm` and `key`.
   *
   * @param algorithm Verification algorithm matching `key`.
   * @param key A `CryptoKey` with `"verify"` in `usages`.
   * @param signature Signature or MAC bytes to check.
   * @param data Original message bytes.
   * @returns Promise resolving to `true` if the signature is valid, or `false` if not.
   * @throws `DOMException` When `key.usages` lacks `"verify"` (`"InvalidAccessError"`).
   *
   * @example
   * ```ts
   * const pair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
   * const data = new TextEncoder().encode("message");
   * const sig = await crypto.subtle.sign("Ed25519", pair.privateKey, data);
   * const valid = await crypto.subtle.verify("Ed25519", pair.publicKey, sig, data);
   * console.log(`Signature valid: ${valid}`);
   * ```
   */
  verify(
    algorithm: AlgorithmIdentifier,
    key: CryptoKey,
    signature: BufferSource,
    data: BufferSource,
  ): Promise<boolean>;

  /**
   * Exports an extractable `key` in `format` and encrypts it using
   * `wrappingKey` and `wrapAlgorithm`.
   *
   * @param format Serialization format (`"raw"`, `"pkcs8"`, `"spki"`, or `"jwk"`).
   * @param key Extractable `CryptoKey` to wrap.
   * @param wrappingKey Key with `"wrapKey"` usage.
   * @param wrapAlgorithm Wrapping encryption algorithm (such as `"AES-KW"` or `{ name: "AES-GCM", iv }`).
   * @returns Promise resolving to an `ArrayBuffer` containing the encrypted key bytes.
   * @throws `DOMException` When `key.extractable` is `false` or `wrappingKey.usages` lacks `"wrapKey"` (`"InvalidAccessError"`).
   *
   * @example
   * ```ts
   * const kek = await crypto.subtle.generateKey({ name: "AES-KW", length: 256 }, false, [
   *   "wrapKey",
   *   "unwrapKey",
   * ]);
   * const hmac = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign"]);
   *
   * const wrappedBytes = await crypto.subtle.wrapKey("raw", hmac, kek, "AES-KW");
   * console.log(`Wrapped key length: ${wrappedBytes.byteLength}`);
   * ```
   */
  wrapKey(
    format: KeyFormat,
    key: CryptoKey,
    wrappingKey: CryptoKey,
    wrapAlgorithm: AlgorithmIdentifier,
  ): Promise<ArrayBuffer>;
}

/**
 * Top-level cryptographic interface exposed as `globalThis.crypto`, providing
 * synchronous OS-backed CSPRNG helpers and asynchronous `SubtleCrypto`
 * operations.
 */
interface Crypto {
  /** Asynchronous cryptographic operations (`SubtleCrypto`). */
  readonly subtle: SubtleCrypto;

  /**
   * Fills the integer-typed `ArrayBufferView` `array` in place with
   * cryptographically strong random values from the OS CSPRNG and returns
   * `array`.
   *
   * @param array An integer TypedArray (`Int8Array`, `Uint8Array`, `Uint8ClampedArray`, `Int16Array`, `Uint16Array`, `Int32Array`, `Uint32Array`, `BigInt64Array`, `BigUint64Array`).
   * @returns The same `array` instance, filled with random bytes.
   * @throws `DOMException` When `array.byteLength > 65536` (`"QuotaExceededError"`), or `array` is a floating-point view or `DataView` (`"TypeMismatchError"`).
   *
   * @example
   * ```ts
   * const nonce = crypto.getRandomValues(new Uint8Array(12));
   * console.log(nonce.toHex());
   * ```
   */
  getRandomValues<T extends ArrayBufferView>(array: T): T;

  /**
   * Generates a cryptographically random version 4 UUID
   * string in lowercase hexadecimal format.
   *
   * @returns A 36-character UUID v4 string.
   *
   * @example
   * ```ts
   * const requestId = crypto.randomUUID();
   * console.log(`Request ID: ${requestId}`);
   * ```
   */
  randomUUID(): `${string}-${string}-${string}-${string}-${string}`;
}

/**
 * Global `Crypto` singleton exposed on `globalThis`.
 *
 * @example
 * ```ts
 * const id = crypto.randomUUID();
 * const bytes = crypto.getRandomValues(new Uint8Array(16));
 * console.log(id, bytes.toHex());
 * ```
 */
declare const crypto: Crypto;
