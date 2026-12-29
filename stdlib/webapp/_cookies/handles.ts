/**
 * Declarative unsigned and HMAC-SHA256 signed cookie handles for `ttunlov:webapp/cookies`.
 *
 * @module
 * @internal
 */
import type {
  CookieHandle,
  CookieOptions,
  CookieSecret,
  SignedCookieHandle,
  SignedCookieOptions,
} from "ttunlov:webapp/_cookies/types";
import { decodeBytes, encodeBytes } from "ttunlov:encoding/base64url";
import { getCookies } from "ttunlov:webapp/_cookies/jar";
import { assertValidCookieName, extractDeleteScope } from "ttunlov:webapp/_cookies/types";

const textEncoder = new TextEncoder();

function decodeBase64URL(encoded: string): Uint8Array<ArrayBuffer> | null {
  if (encoded.length === 0 || !/^[A-Za-z0-9\-_]+$/u.test(encoded)) {
    return null;
  }
  try {
    return decodeBytes(encoded);
  } catch {
    return null;
  }
}

function normalizeSecretBytes(secret: CookieSecret): Uint8Array<ArrayBuffer> {
  const rawBytes = typeof secret === "string" ? textEncoder.encode(secret) : secret;
  if (rawBytes.byteLength === 0) {
    throw new RangeError("Cookie signing secret must not be empty");
  }
  const copy = new Uint8Array(new ArrayBuffer(rawBytes.byteLength));
  copy.set(rawBytes);
  return copy;
}

function normalizeSecretsList(
  secrets: CookieSecret | readonly CookieSecret[],
): readonly Uint8Array<ArrayBuffer>[] {
  const list =
    typeof secrets === "string" || secrets instanceof Uint8Array ? [secrets] : [...secrets];
  if (list.length === 0) {
    throw new RangeError("defineSignedCookie() requires at least one signing secret");
  }
  return list.map((secret) => normalizeSecretBytes(secret));
}

function importHMACKey(secretBytes: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", secretBytes, { hash: "SHA-256", name: "HMAC" }, false, [
    "sign",
    "verify",
  ]);
}

/**
 * Declares a reusable unsigned cookie handle bound to `name` and default
 * `options`, ensuring `set()` and `delete()` always share the same scope.
 *
 * @param name Cookie name.
 * @param options Optional default attributes applied to `set()` and `delete()`.
 * @returns Declarative `CookieHandle`.
 * @throws `TypeError` If `name` is not a valid cookie token.
 *
 * @example
 * ```ts
 * import { defineCookie } from "ttunlov:webapp/cookies";
 *
 * const themeCookie = defineCookie("theme", { httpOnly: false, path: "/" });
 * ```
 */
export function defineCookie(name: string, options: CookieOptions = {}): CookieHandle {
  assertValidCookieName(name);
  const frozenOptions: CookieOptions = { ...options };
  const deleteScope = extractDeleteScope(frozenOptions);

  return {
    delete(): void {
      getCookies().delete(name, deleteScope);
    },
    get(): string | undefined {
      return getCookies().get(name);
    },
    has(): boolean {
      return getCookies().has(name);
    },
    name,
    options: frozenOptions,
    set(value: string, overrides: CookieOptions = {}): void {
      getCookies().set(name, value, { ...frozenOptions, ...overrides });
    },
  };
}

/**
 * Declares a reusable HMAC-SHA256 signed cookie handle supporting both single
 * secrets and ordered key-rotation arrays (`secrets[0]` signs new values, every
 * key in `secrets` is accepted during verification).
 *
 * Tampered, unsigned, or malformed cookie values fail verification and return
 * `undefined` from `get()`.
 *
 * @param name Cookie name.
 * @param options Cookie attributes and HMAC-SHA256 `secrets`.
 * @returns Declarative `SignedCookieHandle`.
 * @throws `RangeError` If `secrets` is empty or contains an empty secret.
 * @throws `TypeError` If `name` is not a valid cookie token.
 *
 * @example
 * ```ts
 * import { COOKIE_SAME_SITE, defineSignedCookie } from "ttunlov:webapp/cookies";
 *
 * const sessionCookie = defineSignedCookie("session", {
 *   httpOnly: true,
 *   maxAgeSeconds: 60 * 60 * 24 * 7,
 *   path: "/",
 *   sameSite: COOKIE_SAME_SITE.lax,
 *   secrets: ["current-secret", "previous-secret"],
 * });
 * ```
 */
export function defineSignedCookie(name: string, options: SignedCookieOptions): SignedCookieHandle {
  assertValidCookieName(name);
  const { secrets, ...cookieAttributes } = options;
  const normalizedSecrets = normalizeSecretsList(secrets);
  const frozenOptions: CookieOptions = { ...cookieAttributes };
  const deleteScope = extractDeleteScope(frozenOptions);

  let cachedKeysPromise: Promise<readonly CryptoKey[]> | undefined;
  const getKeys = (): Promise<readonly CryptoKey[]> => {
    if (cachedKeysPromise === undefined) {
      cachedKeysPromise = Promise.all(
        normalizedSecrets.map((secretBytes) => importHMACKey(secretBytes)),
      );
    }
    return cachedKeysPromise;
  };

  return {
    delete(): void {
      getCookies().delete(name, deleteScope);
    },
    async get(): Promise<string | undefined> {
      const signedValue = getCookies().get(name);
      if (signedValue === undefined) {
        return undefined;
      }

      const separatorIndex = signedValue.lastIndexOf(".");
      if (separatorIndex < 0) {
        return undefined;
      }

      const payload = signedValue.slice(0, separatorIndex);
      const encodedSignature = signedValue.slice(separatorIndex + 1);
      const signatureBytes = decodeBase64URL(encodedSignature);
      if (signatureBytes === null) {
        return undefined;
      }

      const payloadBytes = textEncoder.encode(payload);
      const keys = await getKeys();
      const verificationResults = await Promise.all(
        keys.map((key) => crypto.subtle.verify("HMAC", key, signatureBytes, payloadBytes)),
      );
      return verificationResults.includes(true) ? payload : undefined;
    },
    async has(): Promise<boolean> {
      return (await this.get()) !== undefined;
    },
    name,
    options: frozenOptions,
    async set(value: string, overrides: CookieOptions = {}): Promise<void> {
      const keys = await getKeys();
      const primaryKey = keys[0];
      if (primaryKey === undefined) {
        throw new Error("Cookie signing key list is empty");
      }
      const payloadBytes = textEncoder.encode(value);
      const signatureBuffer = await crypto.subtle.sign("HMAC", primaryKey, payloadBytes);
      const encodedSignature = encodeBytes(new Uint8Array(signatureBuffer));
      getCookies().set(name, `${value}.${encodedSignature}`, {
        ...frozenOptions,
        ...overrides,
      });
    },
  };
}
