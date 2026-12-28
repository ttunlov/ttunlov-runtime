/** Shared UUID types, constants, sentinels, and generator option interfaces.
 *
 * @module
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
 */
export const NIL_UUID: UUID = "00000000-0000-0000-0000-000000000000" as UUID;

/**
 * Max UUID (all bits set to one).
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
 */
export type UUIDVariant = (typeof UUID_VARIANTS)[keyof typeof UUID_VARIANTS];

/**
 * DCE Security local domain identifiers used by UUIDv2.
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
 */
export type UUIDDceDomain = (typeof UUID_DCE_DOMAINS)[keyof typeof UUID_DCE_DOMAINS];

/**
 * Standard UUID version numbers (`1` through `8`).
 */
export type UUIDVersion = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

/**
 * Decoded metadata returned by {@link inspectUUID}.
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
 */
export interface UUIDGeneratorOptions {
  /** Random bit engine (defaults to `DEFAULT_CSPRNG_ENGINE`). */
  readonly engine?: RandomEngine;
  /** Optional 6-byte node ID for `v1`/`v2`/`v6` (defaults to a random multicast node). */
  readonly node?: Uint8Array;
  /** Optional initial 14-bit clock sequence (`0`–`16383`) for `v1`/`v2`/`v6`. */
  readonly clockSequence?: number;
  /** Enforce monotonic ordering within the same timestamp for `v1`/`v6`/`v7` (defaults to `true`). */
  readonly monotonic?: boolean;
}

/**
 * Shared timestamp override option for time-based UUID versions.
 */
export interface UUIDTimeOptions {
  /** Explicit Unix epoch milliseconds or `Temporal.Instant` (defaults to `Date.now()`). */
  readonly timestamp?: number | Temporal.Instant;
}

/**
 * Options for generating a UUIDv1.
 */
export interface UUIDv1Options extends UUIDTimeOptions {
  /** Optional 14-bit clock sequence override (`0`–`16383`). */
  readonly clockSequence?: number;
  /** Optional 6-byte node identifier override. */
  readonly node?: Uint8Array;
}

/**
 * Options for generating a DCE Security UUIDv2.
 */
export interface UUIDv2Options extends UUIDv1Options {
  /** DCE Security local domain (`UUID_DCE_DOMAINS.person`, `group`, or `organization`). */
  readonly domain: UUIDDceDomain;
  /** Unsigned 32-bit local identifier (for example, OS user ID or group ID). */
  readonly localIdentifier: number;
}

/**
 * Options for generating a UUIDv6.
 */
export type UUIDv6Options = UUIDv1Options;

/**
 * Options for generating a UUIDv7.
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
  readonly engine: RandomEngine;
  /** `true` when same-timestamp monotonic ordering is enabled for `v1`, `v6`, and `v7`. */
  readonly isMonotonic: boolean;
  /** Generates a Gregorian time-based UUIDv1. */
  v1(options?: UUIDv1Options): UUID;
  /** Generates a DCE Security UUIDv2. */
  v2(options: UUIDv2Options): UUID;
  /** Generates a name-based MD5 UUIDv3. */
  v3(namespace: UUID | Uint8Array, name: string | Uint8Array): UUID;
  /** Generates a random UUIDv4. */
  v4(): UUID;
  /** Generates a name-based SHA-1 UUIDv5. */
  v5(namespace: UUID | Uint8Array, name: string | Uint8Array): UUID;
  /** Generates a reordered Gregorian time-based UUIDv6. */
  v6(options?: UUIDv6Options): UUID;
  /** Generates a Unix-epoch time-ordered UUIDv7. */
  v7(options?: UUIDv7Options): UUID;
  /** Stamps version `8` and variant `10xx` onto a 16-byte custom payload. */
  v8(bytes: Uint8Array): UUID;
}
