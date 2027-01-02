/** UUID byte encoding, parsing, validation, inspection, comparison, and v1/v6 conversion.
 *
 * @module
 * @internal
 */
import type { UUID, UUIDInfo, UUIDVariant, UUIDVersion } from "ttunlov:identifiers/_uuid/types";
import { decodeBytes as decodeHexBytes, encodeBytes as encodeHexBytes } from "ttunlov:encoding/hex";
import {
  IDENTIFIER_BYTE_LENGTH,
  assertIdentifierByteLength,
  compareIdentifierBytes,
  isAllIdentifierBytes,
  readUint48BE,
} from "ttunlov:identifiers/_internal";
import {
  GREGORIAN_UNIX_EPOCH_OFFSET_100NS,
  HUNDRED_NS_PER_MILLISECOND,
  UUID_VARIANTS,
} from "ttunlov:identifiers/_uuid/types";

const CANONICAL_UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/u;

export function resolveUUIDBytes(input: UUID | Readonly<Uint8Array>): Uint8Array {
  if (typeof input === "string") {
    return parseUUID(input);
  }
  assertIdentifierByteLength(input, "UUID");
  return input.slice();
}

export function stampVersionAndVariant<Target extends Uint8Array>(
  bytes: Target,
  version: UUIDVersion,
): Target {
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | (version << 4);
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return bytes;
}

export function writeGregorianV1Bytes(
  gregorian100ns: bigint,
  clockSequence: number,
  node: Readonly<Uint8Array>,
): Uint8Array {
  const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
  const timeLow = Number(gregorian100ns & 0xffff_ffffn);
  const timeMid = Number((gregorian100ns >> 32n) & 0xffffn);
  const timeHigh = Number((gregorian100ns >> 48n) & 0x0fffn);

  bytes[0] = (timeLow >>> 24) & 0xff;
  bytes[1] = (timeLow >>> 16) & 0xff;
  bytes[2] = (timeLow >>> 8) & 0xff;
  bytes[3] = timeLow & 0xff;
  bytes[4] = (timeMid >>> 8) & 0xff;
  bytes[5] = timeMid & 0xff;
  bytes[6] = 0x10 | ((timeHigh >>> 8) & 0x0f);
  bytes[7] = timeHigh & 0xff;
  bytes[8] = 0x80 | ((clockSequence >>> 8) & 0x3f);
  bytes[9] = clockSequence & 0xff;
  bytes.set(node, 10);
  return bytes;
}

export function writeGregorianV6Bytes(
  gregorian100ns: bigint,
  clockSequence: number,
  node: Readonly<Uint8Array>,
): Uint8Array {
  const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
  const timeHigh = Number((gregorian100ns >> 28n) & 0xffff_ffffn);
  const timeMid = Number((gregorian100ns >> 12n) & 0xffffn);
  const timeLow = Number(gregorian100ns & 0x0fffn);

  bytes[0] = (timeHigh >>> 24) & 0xff;
  bytes[1] = (timeHigh >>> 16) & 0xff;
  bytes[2] = (timeHigh >>> 8) & 0xff;
  bytes[3] = timeHigh & 0xff;
  bytes[4] = (timeMid >>> 8) & 0xff;
  bytes[5] = timeMid & 0xff;
  bytes[6] = 0x60 | ((timeLow >>> 8) & 0x0f);
  bytes[7] = timeLow & 0xff;
  bytes[8] = 0x80 | ((clockSequence >>> 8) & 0x3f);
  bytes[9] = clockSequence & 0xff;
  bytes.set(node, 10);
  return bytes;
}

function extractGregorianV1TimestampMilliseconds(bytes: Readonly<Uint8Array>): number {
  const timeLow = BigInt(
    (((bytes[0] ?? 0) << 24) |
      ((bytes[1] ?? 0) << 16) |
      ((bytes[2] ?? 0) << 8) |
      (bytes[3] ?? 0)) >>>
      0,
  );
  const timeMid = BigInt(((bytes[4] ?? 0) << 8) | (bytes[5] ?? 0));
  const timeHigh = BigInt((((bytes[6] ?? 0) & 0x0f) << 8) | (bytes[7] ?? 0));
  const gregorian100ns = (timeHigh << 48n) | (timeMid << 32n) | timeLow;
  return Number((gregorian100ns - GREGORIAN_UNIX_EPOCH_OFFSET_100NS) / HUNDRED_NS_PER_MILLISECOND);
}

function extractGregorianV6TimestampMilliseconds(bytes: Readonly<Uint8Array>): number {
  const timeHigh = BigInt(
    (((bytes[0] ?? 0) << 24) |
      ((bytes[1] ?? 0) << 16) |
      ((bytes[2] ?? 0) << 8) |
      (bytes[3] ?? 0)) >>>
      0,
  );
  const timeMid = BigInt(((bytes[4] ?? 0) << 8) | (bytes[5] ?? 0));
  const timeLow = BigInt((((bytes[6] ?? 0) & 0x0f) << 8) | (bytes[7] ?? 0));
  const gregorian100ns = (timeHigh << 28n) | (timeMid << 12n) | timeLow;
  return Number((gregorian100ns - GREGORIAN_UNIX_EPOCH_OFFSET_100NS) / HUNDRED_NS_PER_MILLISECOND);
}

/**
 * Formats a 16-byte buffer as a canonical lowercase branded {@link UUID}.
 *
 * @param bytes 16-byte UUID buffer.
 * @returns Canonical lowercase branded {@link UUID}.
 * @throws `RangeError` When `bytes.byteLength !== 16`.
 *
 * @example
 * ```ts
 * import { formatUUID } from "ttunlov:identifiers/uuid";
 *
 * const nil = formatUUID(new Uint8Array(16));
 * ```
 */
export function formatUUID(bytes: Readonly<Uint8Array>): UUID {
  assertIdentifierByteLength(bytes, "UUID");
  const hex = encodeHexBytes(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}` as UUID;
}

/**
 * Parses a canonical 36-character UUID string (case-insensitive) into its
 * 16-byte big-endian representation.
 *
 * @param input Canonical UUID string (`xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`).
 * @returns 16-byte UUID buffer.
 * @throws `SyntaxError` When `input` is not a valid canonical UUID string.
 *
 * @example
 * ```ts
 * import { parseUUID, UUID_NAMESPACES } from "ttunlov:identifiers/uuid";
 *
 * const bytes = parseUUID(UUID_NAMESPACES.dns);
 * ```
 */
export function parseUUID(input: string): Uint8Array {
  if (typeof input !== "string" || !CANONICAL_UUID_PATTERN.test(input)) {
    throw new SyntaxError(`Invalid canonical UUID string: ${input}`);
  }
  const compactHex =
    input.slice(0, 8) +
    input.slice(9, 13) +
    input.slice(14, 18) +
    input.slice(19, 23) +
    input.slice(24, 36);
  return decodeHexBytes(compactHex);
}

/**
 * Type guard returning `true` when `value` is a valid canonical UUID string.
 *
 * @param value Candidate value to validate.
 * @returns `true` if `value` matches canonical UUID syntax.
 *
 * @example
 * ```ts
 * import { isUUID, NIL_UUID } from "ttunlov:identifiers/uuid";
 *
 * if (isUUID(NIL_UUID)) {
 *   console.log(NIL_UUID);
 * }
 * ```
 */
export function isUUID(value: unknown): value is UUID {
  return typeof value === "string" && CANONICAL_UUID_PATTERN.test(value);
}

/**
 * Inspects a UUID string or 16-byte buffer and extracts its variant,
 * version, Nil/Max flags, and embedded timestamp (for `v1`, `v6`, and `v7`).
 *
 * @param input Branded {@link UUID} string or 16-byte `Uint8Array`.
 * @returns Decoded {@link UUIDInfo} metadata.
 *
 * @example
 * ```ts
 * import { inspectUUID, uuidv7 } from "ttunlov:identifiers/uuid";
 *
 * const info = inspectUUID(uuidv7());
 * console.log(info.version, info.timestampMilliseconds);
 * ```
 */
export function inspectUUID(input: UUID | Readonly<Uint8Array>): UUIDInfo {
  const bytes = resolveUUIDBytes(input);
  const isNil = isAllIdentifierBytes(bytes, 0x00);
  const isMax = isAllIdentifierBytes(bytes, 0xff);

  const variantByte = bytes[8] ?? 0;
  let variant: UUIDVariant;
  if ((variantByte & 0x80) === 0x00) {
    variant = UUID_VARIANTS.ncs;
  } else if ((variantByte & 0xc0) === 0x80) {
    variant = UUID_VARIANTS.rfc9562;
  } else if ((variantByte & 0xe0) === 0xc0) {
    variant = UUID_VARIANTS.microsoft;
  } else {
    variant = UUID_VARIANTS.future;
  }

  let version: UUIDVersion | null = null;
  let timestampMilliseconds: number | null = null;
  if (!isNil && !isMax && variant === UUID_VARIANTS.rfc9562) {
    const rawVersion = ((bytes[6] ?? 0) >>> 4) & 0x0f;
    if (rawVersion >= 1 && rawVersion <= 8) {
      version = rawVersion as UUIDVersion;
      if (version === 1) {
        timestampMilliseconds = extractGregorianV1TimestampMilliseconds(bytes);
      } else if (version === 6) {
        timestampMilliseconds = extractGregorianV6TimestampMilliseconds(bytes);
      } else if (version === 7) {
        timestampMilliseconds = readUint48BE(bytes);
      }
    }
  }

  return {
    variant,
    version,
    isNil,
    isMax,
    timestampMilliseconds,
  };
}

/**
 * Compares two UUIDs in unsigned 128-bit big-endian (lexicographic) order.
 *
 * @param left First UUID string or 16-byte buffer.
 * @param right Second UUID string or 16-byte buffer.
 * @returns `-1` if `left < right`, `0` if equal, or `1` if `left > right`.
 *
 * @example
 * ```ts
 * import { MAX_UUID, NIL_UUID, compareUUID } from "ttunlov:identifiers/uuid";
 *
 * console.log(compareUUID(NIL_UUID, MAX_UUID)); // -1
 * ```
 */
export function compareUUID(
  left: UUID | Readonly<Uint8Array>,
  right: UUID | Readonly<Uint8Array>,
): -1 | 0 | 1 {
  return compareIdentifierBytes(resolveUUIDBytes(left), resolveUUIDBytes(right));
}

/**
 * Losslessly reorders a UUIDv1 into a lexicographically sortable UUIDv6.
 *
 * @param input UUIDv1 string or 16-byte buffer.
 * @returns Equivalent UUIDv6.
 * @throws `RangeError` When `input` is not a version 1 UUID.
 *
 * @example
 * ```ts
 * import { convertUUIDv1ToV6, uuidv1 } from "ttunlov:identifiers/uuid";
 *
 * const ordered = convertUUIDv1ToV6(uuidv1());
 * console.log(ordered);
 * ```
 */
export function convertUUIDv1ToV6(input: UUID | Readonly<Uint8Array>): UUID {
  const bytes = resolveUUIDBytes(input);
  const info = inspectUUID(bytes);
  if (info.version !== 1) {
    throw new RangeError(`Expected a UUIDv1 input, got version ${String(info.version)}`);
  }
  const timeLow = BigInt(
    (((bytes[0] ?? 0) << 24) |
      ((bytes[1] ?? 0) << 16) |
      ((bytes[2] ?? 0) << 8) |
      (bytes[3] ?? 0)) >>>
      0,
  );
  const timeMid = BigInt(((bytes[4] ?? 0) << 8) | (bytes[5] ?? 0));
  const timeHigh = BigInt((((bytes[6] ?? 0) & 0x0f) << 8) | (bytes[7] ?? 0));
  const gregorian100ns = (timeHigh << 48n) | (timeMid << 32n) | timeLow;
  const clockSequence = (((bytes[8] ?? 0) & 0x3f) << 8) | (bytes[9] ?? 0);
  return formatUUID(writeGregorianV6Bytes(gregorian100ns, clockSequence, bytes.subarray(10, 16)));
}

/**
 * Losslessly converts a UUIDv6 back into its field-compatible UUIDv1
 * representation.
 *
 * @param input UUIDv6 string or 16-byte buffer.
 * @returns Equivalent UUIDv1.
 * @throws `RangeError` When `input` is not a version 6 UUID.
 *
 * @example
 * ```ts
 * import { convertUUIDv6ToV1, uuidv6 } from "ttunlov:identifiers/uuid";
 *
 * const legacy = convertUUIDv6ToV1(uuidv6());
 * console.log(legacy);
 * ```
 */
export function convertUUIDv6ToV1(input: UUID | Readonly<Uint8Array>): UUID {
  const bytes = resolveUUIDBytes(input);
  const info = inspectUUID(bytes);
  if (info.version !== 6) {
    throw new RangeError(`Expected a UUIDv6 input, got version ${String(info.version)}`);
  }
  const timeHigh = BigInt(
    (((bytes[0] ?? 0) << 24) |
      ((bytes[1] ?? 0) << 16) |
      ((bytes[2] ?? 0) << 8) |
      (bytes[3] ?? 0)) >>>
      0,
  );
  const timeMid = BigInt(((bytes[4] ?? 0) << 8) | (bytes[5] ?? 0));
  const timeLow = BigInt((((bytes[6] ?? 0) & 0x0f) << 8) | (bytes[7] ?? 0));
  const gregorian100ns = (timeHigh << 28n) | (timeMid << 12n) | timeLow;
  const clockSequence = (((bytes[8] ?? 0) & 0x3f) << 8) | (bytes[9] ?? 0);
  return formatUUID(writeGregorianV1Bytes(gregorian100ns, clockSequence, bytes.subarray(10, 16)));
}
