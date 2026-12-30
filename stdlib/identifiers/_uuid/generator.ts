/** Stateful and default UUID generator implementations covering versions v1 through v8.
 *
 * @module
 * @internal
 */
import type {
  UUID,
  UUIDGenerator,
  UUIDGeneratorOptions,
  UUIDv1Options,
  UUIDv2Options,
  UUIDv6Options,
  UUIDv7Options,
} from "ttunlov:identifiers/_uuid/types";
import { concatBytes } from "ttunlov:bytes/buffer";
import { bytesFromSource } from "ttunlov:bytes/codec";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import {
  IDENTIFIER_BYTE_LENGTH,
  assertIdentifierByteLength,
  resolveTimestampMilliseconds,
  writeUint48BE,
} from "ttunlov:identifiers/_internal";
import {
  formatUUID,
  resolveUUIDBytes,
  stampVersionAndVariant,
  writeGregorianV1Bytes,
  writeGregorianV6Bytes,
} from "ttunlov:identifiers/_uuid/codec";
import {
  GREGORIAN_UNIX_EPOCH_OFFSET_100NS,
  HUNDRED_NS_PER_MILLISECOND,
  UUID_DCE_DOMAINS,
} from "ttunlov:identifiers/_uuid/types";
import { DEFAULT_CSPRNG_ENGINE } from "ttunlov:random/_internal";

const MAX_CLOCK_SEQUENCE = 0x3fff;
const MAX_RAND_A_COUNTER = 0x0fff;
const NODE_BYTE_LENGTH = 6;
const MAX_UINT32 = 0xffff_ffff;

function validateNodeBytes(node: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!(node instanceof Uint8Array)) {
    throw new TypeError("Expected Uint8Array for UUID node");
  }
  if (node.byteLength !== NODE_BYTE_LENGTH) {
    throw new RangeError(`Expected ${NODE_BYTE_LENGTH}-byte UUID node, got ${node.byteLength}`);
  }
  return node.slice();
}

function validateClockSequence(clockSequence: number): number {
  if (!Number.isInteger(clockSequence) || clockSequence < 0 || clockSequence > MAX_CLOCK_SEQUENCE) {
    throw new RangeError(
      `Expected integer clockSequence in [0, ${MAX_CLOCK_SEQUENCE}], got ${clockSequence}`,
    );
  }
  return clockSequence;
}

interface UUIDGeneratorState {
  readonly engine: NonNullable<UUIDGeneratorOptions["engine"]>;
  readonly isMonotonic: boolean;
  cachedNode: Uint8Array<ArrayBuffer> | null;
  currentClockSequence: number | null;
  lastGregorianTimestamp: bigint;
  lastV7Milliseconds: number;
  lastV7Counter: number;
}

function resolveGeneratorNode(
  state: UUIDGeneratorState,
  override?: Uint8Array,
): Uint8Array<ArrayBuffer> {
  if (override !== undefined) {
    return validateNodeBytes(override);
  }
  if (state.cachedNode === null) {
    const randomNode = new Uint8Array(NODE_BYTE_LENGTH);
    state.engine.fillBytes(randomNode);
    // Set multicast bit (LSB of first octet) on random nodes.
    randomNode[0] = (randomNode[0] ?? 0) | 0x01;
    state.cachedNode = randomNode;
  }
  return state.cachedNode;
}

function resolveGregorianState(
  state: UUIDGeneratorState,
  timeOptions?: UUIDv1Options,
): {
  readonly gregorian100ns: bigint;
  readonly clockSequence: number;
  readonly node: Uint8Array;
} {
  const milliseconds = resolveTimestampMilliseconds(timeOptions?.timestamp);
  let gregorian100ns =
    BigInt(milliseconds) * HUNDRED_NS_PER_MILLISECOND + GREGORIAN_UNIX_EPOCH_OFFSET_100NS;
  let clockSequence =
    timeOptions?.clockSequence === undefined
      ? (state.currentClockSequence ?? state.engine.nextUint32() & MAX_CLOCK_SEQUENCE)
      : validateClockSequence(timeOptions.clockSequence);

  if (state.isMonotonic && timeOptions?.timestamp === undefined) {
    if (gregorian100ns <= state.lastGregorianTimestamp) {
      gregorian100ns = state.lastGregorianTimestamp + 1n;
    }
    state.lastGregorianTimestamp = gregorian100ns;
  } else if (
    state.isMonotonic &&
    timeOptions?.clockSequence === undefined &&
    gregorian100ns < state.lastGregorianTimestamp
  ) {
    clockSequence = (clockSequence + 1) & MAX_CLOCK_SEQUENCE;
    state.lastGregorianTimestamp = gregorian100ns;
  }

  if (timeOptions?.clockSequence === undefined) {
    state.currentClockSequence = clockSequence;
  }

  return {
    gregorian100ns,
    clockSequence,
    node: resolveGeneratorNode(state, timeOptions?.node),
  };
}

function generateUUIDv2(state: UUIDGeneratorState, v2Options: UUIDv2Options): UUID {
  if (
    v2Options.domain !== UUID_DCE_DOMAINS.person &&
    v2Options.domain !== UUID_DCE_DOMAINS.group &&
    v2Options.domain !== UUID_DCE_DOMAINS.organization
  ) {
    throw new RangeError(`Invalid UUIDv2 DCE domain: ${String(v2Options.domain)}`);
  }
  if (
    !Number.isInteger(v2Options.localIdentifier) ||
    v2Options.localIdentifier < 0 ||
    v2Options.localIdentifier > MAX_UINT32
  ) {
    throw new RangeError(
      `Expected uint32 localIdentifier in [0, ${MAX_UINT32}], got ${v2Options.localIdentifier}`,
    );
  }
  const gregorian = resolveGregorianState(state, v2Options);
  const bytes = writeGregorianV1Bytes(
    gregorian.gregorian100ns,
    gregorian.clockSequence,
    gregorian.node,
  );
  const localId = v2Options.localIdentifier >>> 0;
  bytes[0] = (localId >>> 24) & 0xff;
  bytes[1] = (localId >>> 16) & 0xff;
  bytes[2] = (localId >>> 8) & 0xff;
  bytes[3] = localId & 0xff;
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x20;
  bytes[9] = v2Options.domain;
  return formatUUID(bytes);
}

function generateUUIDv7(state: UUIDGeneratorState, timeOptions?: UUIDv7Options): UUID {
  const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
  state.engine.fillBytes(bytes);
  let milliseconds = resolveTimestampMilliseconds(timeOptions?.timestamp);

  let randA = (((bytes[6] ?? 0) & 0x0f) << 8) | (bytes[7] ?? 0);
  if (state.isMonotonic) {
    if (milliseconds > state.lastV7Milliseconds) {
      // Clear MSB of 12-bit counter on new millisecond for headroom.
      randA &= 0x07ff;
      state.lastV7Milliseconds = milliseconds;
      state.lastV7Counter = randA;
    } else {
      milliseconds = state.lastV7Milliseconds;
      state.lastV7Counter += 1;
      if (state.lastV7Counter > MAX_RAND_A_COUNTER) {
        milliseconds += 1;
        state.lastV7Milliseconds = milliseconds;
        state.lastV7Counter = 0;
      }
      randA = state.lastV7Counter;
    }
  }

  writeUint48BE(bytes, milliseconds);
  bytes[6] = 0x70 | ((randA >>> 8) & 0x0f);
  bytes[7] = randA & 0xff;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  return formatUUID(bytes);
}

function generateUUIDv3(namespace: UUID | Uint8Array, name: string | Uint8Array): UUID {
  const namespaceBytes = resolveUUIDBytes(namespace);
  const nameBytes = bytesFromSource(name);
  const hashed = digestSync(DIGEST_ALGORITHMS.md5, concatBytes([namespaceBytes, nameBytes]));
  stampVersionAndVariant(hashed, 3);
  return formatUUID(hashed);
}

function generateUUIDv5(namespace: UUID | Uint8Array, name: string | Uint8Array): UUID {
  const namespaceBytes = resolveUUIDBytes(namespace);
  const nameBytes = bytesFromSource(name);
  const hashed = digestSync(DIGEST_ALGORITHMS.sha1, concatBytes([namespaceBytes, nameBytes]));
  const truncated = hashed.slice(0, IDENTIFIER_BYTE_LENGTH);
  stampVersionAndVariant(truncated, 5);
  return formatUUID(truncated);
}

function generateUUIDv8(bytes: Uint8Array): UUID {
  assertIdentifierByteLength(bytes, "UUIDv8 payload");
  const copy = bytes.slice();
  stampVersionAndVariant(copy, 8);
  return formatUUID(copy);
}

/**
 * Creates a {@link UUIDGenerator} using `options.engine` (or the default CSPRNG
 * when omitted) with optional monotonic state and node/clock sequence
 * configuration.
 *
 * @param options Optional generator configuration.
 * @returns A {@link UUIDGenerator} handle.
 * @supports native
 *
 * @example
 * ```ts
 * import { createChaCha12Engine } from "ttunlov:random/chacha12";
 * import { createUUIDGenerator } from "ttunlov:identifiers/uuid";
 *
 * const generator = createUUIDGenerator({ engine: createChaCha12Engine({ seed: 42 }) });
 * const deterministic = generator.v4();
 * ```
 */
export function createUUIDGenerator(options?: UUIDGeneratorOptions): UUIDGenerator {
  const state: UUIDGeneratorState = {
    engine: options?.engine ?? DEFAULT_CSPRNG_ENGINE,
    isMonotonic: options?.monotonic ?? true,
    cachedNode: options?.node === undefined ? null : validateNodeBytes(options.node),
    currentClockSequence:
      options?.clockSequence === undefined ? null : validateClockSequence(options.clockSequence),
    lastGregorianTimestamp: -1n,
    lastV7Milliseconds: -1,
    lastV7Counter: 0,
  };

  function v1(timeOptions?: UUIDv1Options): UUID {
    const gregorian = resolveGregorianState(state, timeOptions);
    return formatUUID(
      writeGregorianV1Bytes(gregorian.gregorian100ns, gregorian.clockSequence, gregorian.node),
    );
  }

  function v2(v2Options: UUIDv2Options): UUID {
    return generateUUIDv2(state, v2Options);
  }

  function v4(): UUID {
    const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
    state.engine.fillBytes(bytes);
    stampVersionAndVariant(bytes, 4);
    return formatUUID(bytes);
  }

  function v6(timeOptions?: UUIDv6Options): UUID {
    const gregorian = resolveGregorianState(state, timeOptions);
    return formatUUID(
      writeGregorianV6Bytes(gregorian.gregorian100ns, gregorian.clockSequence, gregorian.node),
    );
  }

  function v7(timeOptions?: UUIDv7Options): UUID {
    return generateUUIDv7(state, timeOptions);
  }

  return {
    engine: state.engine,
    isMonotonic: state.isMonotonic,
    v1,
    v2,
    v3: generateUUIDv3,
    v4,
    v5: generateUUIDv5,
    v6,
    v7,
    v8: generateUUIDv8,
  };
}

const defaultUUIDGenerator: UUIDGenerator = /* #__PURE__ */ createUUIDGenerator();

/**
 * Generates a Gregorian time-based UUIDv1 using the default CSPRNG generator.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { uuidv1 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv1();
 * console.log(id);
 * ```
 */
export const uuidv1: UUIDGenerator["v1"] = defaultUUIDGenerator.v1;

/**
 * Generates a DCE Security UUIDv2 using the default CSPRNG generator.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { UUID_DCE_DOMAINS, uuidv2 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv2({ domain: UUID_DCE_DOMAINS.person, localIdentifier: 1000 });
 * console.log(id);
 * ```
 */
export const uuidv2: UUIDGenerator["v2"] = defaultUUIDGenerator.v2;

/**
 * Generates a name-based MD5 UUIDv3.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { UUID_NAMESPACES, uuidv3 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv3(UUID_NAMESPACES.dns, "example.com");
 * console.log(id);
 * ```
 */
export const uuidv3: UUIDGenerator["v3"] = defaultUUIDGenerator.v3;

/**
 * Generates a random UUIDv4 using the default CSPRNG generator.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { uuidv4 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv4();
 * console.log(id);
 * ```
 */
export const uuidv4: UUIDGenerator["v4"] = defaultUUIDGenerator.v4;

/**
 * Generates a name-based SHA-1 UUIDv5.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { UUID_NAMESPACES, uuidv5 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv5(UUID_NAMESPACES.url, "https://example.com");
 * console.log(id);
 * ```
 */
export const uuidv5: UUIDGenerator["v5"] = defaultUUIDGenerator.v5;

/**
 * Generates a reordered Gregorian time-based UUIDv6 using the default CSPRNG generator.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { uuidv6 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv6();
 * console.log(id);
 * ```
 */
export const uuidv6: UUIDGenerator["v6"] = defaultUUIDGenerator.v6;

/**
 * Generates a Unix-epoch time-ordered UUIDv7 using the default CSPRNG generator.
 *
 * @supports native
 *
 * @example
 * ```ts
 * import { uuidv7 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv7();
 * console.log(id);
 * ```
 */
export const uuidv7: UUIDGenerator["v7"] = defaultUUIDGenerator.v7;

/**
 * Stamps version `8` and variant `10xx` onto a 16-byte custom payload.
 *
 * @example
 * ```ts
 * import { uuidv8 } from "ttunlov:identifiers/uuid";
 *
 * const id = uuidv8(new Uint8Array(16));
 * console.log(id);
 * ```
 */
export const uuidv8: UUIDGenerator["v8"] = defaultUUIDGenerator.v8;
