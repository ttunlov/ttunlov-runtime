/**
 * Declarative unsigned and HMAC-SHA256 signed cookie handles for `ttunlov:webapp/cookies`.
 *
 * @module ttunlov:webapp/_cookies/handles
 * @internal
 */
import type {
  CookieHandle,
  CookieOptions,
  CookieSecret,
  SignedCookieHandle,
  SignedCookieOptions,
} from "ttunlov:webapp/_cookies/types";
import { copyBytes } from "ttunlov:bytes/buffer";
import { sha256 } from "ttunlov:crypto/digest/sha";
import { signHMAC, verifyHMAC } from "ttunlov:crypto/message-authentication";
import { decodeBytes, encodeBytes } from "ttunlov:encoding/base64url";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";
import { getCookies } from "ttunlov:webapp/_cookies/jar";
import { assertValidCookieName, extractDeleteScope } from "ttunlov:webapp/_cookies/types";

function decodeBase64URL(encoded: string): Uint8Array | null {
  if (encoded.length === 0 || !/^[A-Za-z0-9\-_]+$/u.test(encoded)) {
    return null;
  }
  try {
    return decodeBytes(encoded);
  } catch {
    return null;
  }
}

function normalizeSecretBytes(secret: CookieSecret): Uint8Array {
  const rawBytes = typeof secret === "string" ? encodeUTF8Text(secret) : secret;
  if (rawBytes.byteLength === 0) {
    throw new RangeError("Cookie signing secret must not be empty");
  }
  return copyBytes(rawBytes);
}

function isSecretArray(
  secrets: CookieSecret | readonly CookieSecret[],
): secrets is readonly CookieSecret[] {
  return Array.isArray(secrets);
}

function normalizeSecretsList(
  secrets: CookieSecret | readonly CookieSecret[],
): readonly Uint8Array[] {
  const list: readonly CookieSecret[] = isSecretArray(secrets) ? secrets : [secrets];
  if (list.length === 0) {
    throw new RangeError("defineSignedCookie() requires at least one signing secret");
  }
  return list.map((secret) => normalizeSecretBytes(secret));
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
  const { secrets, ...cookieAttributes } = options;
  const rawCookie = defineCookie(name, cookieAttributes);
  const normalizedSecrets = normalizeSecretsList(secrets);

  return {
    delete: rawCookie.delete,
    async get(): Promise<string | undefined> {
      const signedValue = rawCookie.get();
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

      const payloadBytes = encodeUTF8Text(payload);
      const verificationResults = await Promise.all(
        normalizedSecrets.map((secretBytes) =>
          verifyHMAC(sha256, secretBytes, signatureBytes, payloadBytes),
        ),
      );
      return verificationResults.includes(true) ? payload : undefined;
    },
    async has(): Promise<boolean> {
      return (await this.get()) !== undefined;
    },
    name,
    options: rawCookie.options,
    async set(value: string, overrides: CookieOptions = {}): Promise<void> {
      const primarySecret = normalizedSecrets[0];
      if (primarySecret === undefined) {
        throw new Error("Cookie signing key list is empty");
      }
      const payloadBytes = encodeUTF8Text(value);
      const signatureBytes = await signHMAC(sha256, primarySecret, payloadBytes);
      const encodedSignature = encodeBytes(signatureBytes);
      rawCookie.set(`${value}.${encodedSignature}`, overrides);
    },
  };
}
