/** Shared UUID types, constants, sentinels, and generator option interfaces.
 *
 * @module ttunlov:identifiers/_uuid/types
 * @internal
 */
import type { RandomEngine } from "ttunlov:random/types";

/** 100-nanosecond intervals between Gregorian epoch (1582-10-15) and Unix epoch (1970-01-01). */
export const GREGORIAN_UNIX_EPOCH_OFFSET_100NS: bigint = 122_192_928_000_000_000n;
export const HUNDRED_NS_PER_MILLISECOND: bigint = 10_000n;

/**
 * Branded canonical lowercase UUID string
 * (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).
 *
 * @example
 * ```ts
 * import type { UUID } from "ttunlov:identifiers/uuid";
 * import { uuidv7 } from "ttunlov:identifiers/uuid";
 *
 * const id: UUID = uuidv7();
 * ```
 */
export type UUID = string & { readonly __brand: "UUID" };

/**
 * Nil UUID (all bits set to zero).
 *
 * @example
 * ```ts
 * import { NIL_UUID } from "ttunlov:identifiers/uuid";
 *
 * console.log(NIL_UUID); // "00000000-0000-0000-0000-000000000000"
 * ```
 */
export const NIL_UUID: UUID = "00000000-0000-0000-0000-000000000000" as UUID;

/**
 * Max UUID (all bits set to one).
 *
 * @example
 * ```ts
 * import { MAX_UUID } from "ttunlov:identifiers/uuid";
 *
 * console.log(MAX_UUID); // "ffffffff-ffff-ffff-ffff-ffffffffffff"
 * ```
 */
export const MAX_UUID: UUID = "ffffffff-ffff-ffff-ffff-ffffffffffff" as UUID;

/**
 * Well-known namespace identifiers for name-based UUIDs (`v3` and `v5`).
 *
 * @example
 * ```ts
 * import { UUID_NAMESPACES, uuidv5 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv5(UUID_NAMESPACES.dns, "www.example.com");
 * ```
 */
export const UUID_NAMESPACES: {
  readonly dns: UUID;
  readonly url: UUID;
  readonly oid: UUID;
  readonly x500: UUID;
} = {
  dns: "6ba7b810-9dad-11d1-80b4-00c04fd430c8" as UUID,
  url: "6ba7b811-9dad-11d1-80b4-00c04fd430c8" as UUID,
  oid: "6ba7b812-9dad-11d1-80b4-00c04fd430c8" as UUID,
  x500: "6ba7b814-9dad-11d1-80b4-00c04fd430c8" as UUID,
};

/**
 * UUID variant classifications.
 *
 * @example
 * ```ts
 * import { UUID_VARIANTS } from "ttunlov:identifiers/uuid";
 *
 * console.log(UUID_VARIANTS.rfc9562);
 * ```
 */
export const UUID_VARIANTS: {
  readonly ncs: "ncs";
  readonly rfc9562: "rfc9562";
  readonly microsoft: "microsoft";
  readonly future: "future";
} = {
  ncs: "ncs",
  rfc9562: "rfc9562",
  microsoft: "microsoft",
  future: "future",
} as const;

/**
 * Union of UUID variant classifications.
 *
 * @example
 * ```ts
 * import type { UUIDVariant } from "ttunlov:identifiers/uuid";
 * import { UUID_VARIANTS } from "ttunlov:identifiers/uuid";
 *
 * const variant: UUIDVariant = UUID_VARIANTS.rfc9562;
 * console.log(variant);
 * ```
 */
export type UUIDVariant = (typeof UUID_VARIANTS)[keyof typeof UUID_VARIANTS];

/**
 * DCE Security local domain identifiers used by UUIDv2.
 *
 * @example
 * ```ts
 * import { UUID_DCE_DOMAINS, uuidv2 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv2({ domain: UUID_DCE_DOMAINS.person, localIdentifier: 1000 });
 * console.log(id);
 * ```
 */
export const UUID_DCE_DOMAINS: {
  readonly person: 0;
  readonly group: 1;
  readonly organization: 2;
} = {
  person: 0,
  group: 1,
  organization: 2,
} as const;

/**
 * Valid DCE Security local domain identifier for UUIDv2.
 *
 * @example
 * ```ts
 * import type { UUIDDceDomain } from "ttunlov:identifiers/uuid";
 * import { UUID_DCE_DOMAINS } from "ttunlov:identifiers/uuid";
 *
 * const domain: UUIDDceDomain = UUID_DCE_DOMAINS.group;
 * console.log(domain);
 * ```
 */
export type UUIDDceDomain = (typeof UUID_DCE_DOMAINS)[keyof typeof UUID_DCE_DOMAINS];

/**
 * Standard UUID version numbers (`1` through `8`).
 *
 * @example
 * ```ts
 * import type { UUIDVersion } from "ttunlov:identifiers/uuid";
 *
 * const version: UUIDVersion = 7;
 * console.log(version);
 * ```
 */
export type UUIDVersion = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/**
 * Decoded metadata returned by {@link inspectUUID}.
 *
 * @example
 * ```ts
 * import type { UUIDInfo } from "ttunlov:identifiers/uuid";
 * import { inspectUUID, uuidv7 } from "ttunlov:identifiers/uuid";
 *
 * const info: UUIDInfo = inspectUUID(uuidv7());
 * console.log(info.version, info.timestampMilliseconds);
 * ```
 */
export interface UUIDInfo {
  /** UUID variant classification. */
  readonly variant: UUIDVariant;
  /** Version number (`1`–`8`) for standard UUIDs, or `null` for Nil/Max/non-standard variants. */
  readonly version: UUIDVersion | null;
  /** `true` when all 128 bits are zero (`NIL_UUID`). */
  readonly isNil: boolean;
  /** `true` when all 128 bits are one (`MAX_UUID`). */
  readonly isMax: boolean;
  /** Unix epoch milliseconds for `v1`, `v6`, and `v7`, or `null` otherwise. */
  readonly timestampMilliseconds: number | null;
}

/**
 * Configuration options for {@link createUUIDGenerator}.
 *
 * @example
 * ```ts
 * import type { UUIDGeneratorOptions } from "ttunlov:identifiers/uuid";
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 *
 * const options: UUIDGeneratorOptions = {
 *   engine: createChaCha12Engine({ seed: 42 }),
 *   monotonic: true,
 * };
 * console.log(options.monotonic);
 * ```
 */
export interface UUIDGeneratorOptions {
  /** Random bit engine. Uses the default CSPRNG when omitted. */
  readonly engine?: Readonly<RandomEngine>;
  /** Optional 6-byte node ID for `v1`/`v2`/`v6`. Uses a random multicast node when omitted. */
  readonly node?: Readonly<Uint8Array>;
  /** Optional initial 14-bit clock sequence (`0`–`16383`) for `v1`/`v2`/`v6`. */
  readonly clockSequence?: number;
  /**
   * Enforces monotonic ordering within the same timestamp for `v1`, `v6`, and `v7`.
   *
   * @default `true`
   */
  readonly monotonic?: boolean;
}

/**
 * Shared timestamp override option for time-based UUID versions.
 *
 * @example
 * ```ts
 * import type { UUIDTimeOptions } from "ttunlov:identifiers/uuid";
 *
 * const options: UUIDTimeOptions = { timestamp: 1_700_000_000_000 };
 * console.log(options.timestamp);
 * ```
 */
export interface UUIDTimeOptions {
  /**
   * Explicit Unix epoch milliseconds or `Temporal.Instant`.
   *
   * @default `Date.now()`
   */
  readonly timestamp?: number | Readonly<Temporal.Instant>;
}

/**
 * Options for generating a UUIDv1.
 *
 * @example
 * ```ts
 * import type { UUIDv1Options } from "ttunlov:identifiers/uuid";
 * import { uuidv1 } from "ttunlov:identifiers/uuid";
 *
 * const options: UUIDv1Options = { clockSequence: 1 };
 * console.log(uuidv1(options));
 * ```
 */
export interface UUIDv1Options extends UUIDTimeOptions {
  /** Optional 14-bit clock sequence override (`0`–`16383`). */
  readonly clockSequence?: number;
  /** Optional 6-byte node identifier override. */
  readonly node?: Readonly<Uint8Array>;
}

/**
 * Options for generating a DCE Security UUIDv2.
 *
 * @example
 * ```ts
 * import type { UUIDv2Options } from "ttunlov:identifiers/uuid";
 * import { UUID_DCE_DOMAINS, uuidv2 } from "ttunlov:identifiers/uuid";
 *
 * const options: UUIDv2Options = {
 *   domain: UUID_DCE_DOMAINS.person,
 *   localIdentifier: 1000,
 * };
 * console.log(uuidv2(options));
 * ```
 */
export interface UUIDv2Options extends UUIDv1Options {
  /** DCE Security local domain (`UUID_DCE_DOMAINS.person`, `group`, or `organization`). */
  readonly domain: UUIDDceDomain;
  /** Unsigned 32-bit local identifier (for example, OS user ID or group ID). */
  readonly localIdentifier: number;
}

/**
 * Options for generating a UUIDv6.
 *
 * @example
 * ```ts
 * import type { UUIDv6Options } from "ttunlov:identifiers/uuid";
 * import { uuidv6 } from "ttunlov:identifiers/uuid";
 *
 * const options: UUIDv6Options = { clockSequence: 1 };
 * console.log(uuidv6(options));
 * ```
 */
export type UUIDv6Options = UUIDv1Options;

/**
 * Options for generating a UUIDv7.
 *
 * @example
 * ```ts
 * import type { UUIDv7Options } from "ttunlov:identifiers/uuid";
 * import { uuidv7 } from "ttunlov:identifiers/uuid";
 *
 * const options: UUIDv7Options = { timestamp: 1_700_000_000_000 };
 * console.log(uuidv7(options));
 * ```
 */
export type UUIDv7Options = UUIDTimeOptions;

/**
 * Stateful UUID generator bound to a {@link RandomEngine}.
 *
 * @example
 * ```ts
 * import type { UUIDGenerator } from "ttunlov:identifiers/uuid";
 * import { createUUIDGenerator } from "ttunlov:identifiers/uuid";
 *
 * const generator: UUIDGenerator = createUUIDGenerator();
 * const id = generator.v7();
 * ```
 */
export interface UUIDGenerator {
  /** Underlying random bit engine. */
  readonly engine: Readonly<RandomEngine>;
  /** `true` when same-timestamp monotonic ordering is enabled for `v1`, `v6`, and `v7`. */
  readonly isMonotonic: boolean;
  /**
   * Generates a Gregorian time-based UUIDv1.
   *
   * @param options Optional timestamp, clock sequence, and node overrides.
   * @returns Generated UUIDv1.
   */
  v1(options?: UUIDv1Options): UUID;
  /**
   * Generates a DCE Security UUIDv2.
   *
   * @param options Domain, local identifier, and optional timestamp overrides.
   * @returns Generated UUIDv2.
   */
  v2(options: UUIDv2Options): UUID;
  /**
   * Generates a name-based MD5 UUIDv3.
   *
   * @param namespace Namespace UUID string or 16-byte buffer.
   * @param name Input name string or bytes.
   * @returns Generated UUIDv3.
   */
  v3(namespace: UUID | Readonly<Uint8Array>, name: string | Readonly<Uint8Array>): UUID;
  /**
   * Generates a random UUIDv4.
   *
   * @returns Generated UUIDv4.
   */
  v4(): UUID;
  /**
   * Generates a name-based SHA-1 UUIDv5.
   *
   * @param namespace Namespace UUID string or 16-byte buffer.
   * @param name Input name string or bytes.
   * @returns Generated UUIDv5.
   */
  v5(namespace: UUID | Readonly<Uint8Array>, name: string | Readonly<Uint8Array>): UUID;
  /**
   * Generates a reordered Gregorian time-based UUIDv6.
   *
   * @param options Optional timestamp, clock sequence, and node overrides.
   * @returns Generated UUIDv6.
   */
  v6(options?: UUIDv6Options): UUID;
  /**
   * Generates a Unix-epoch time-ordered UUIDv7.
   *
   * @param options Optional timestamp override.
   * @returns Generated UUIDv7.
   */
  v7(options?: UUIDv7Options): UUID;
  /**
   * Stamps version `8` and variant `10xx` onto a 16-byte custom payload.
   *
   * @param bytes 16-byte custom payload.
   * @returns Generated UUIDv8.
   */
  v8(bytes: Readonly<Uint8Array>): UUID;
}
