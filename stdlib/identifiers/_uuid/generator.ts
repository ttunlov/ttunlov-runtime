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

/**
 * Creates a {@link UUIDGenerator} bound to `options.engine` (defaults to
 * `DEFAULT_CSPRNG_ENGINE`) with optional monotonic state and node/clock
 * sequence configuration.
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
  const engine = options?.engine ?? DEFAULT_CSPRNG_ENGINE;
  const isMonotonic = options?.monotonic ?? true;
  let cachedNode: Uint8Array<ArrayBuffer> | null =
    options?.node !== undefined ? validateNodeBytes(options.node) : null;
  let currentClockSequence: number | null =
    options?.clockSequence !== undefined ? validateClockSequence(options.clockSequence) : null;

  let lastGregorianTimestamp = -1n;
  let lastV7Milliseconds = -1;
  let lastV7Counter = 0;

  function resolveNode(override?: Uint8Array): Uint8Array<ArrayBuffer> {
    if (override !== undefined) {
      return validateNodeBytes(override);
    }
    if (cachedNode === null) {
      const randomNode = new Uint8Array(NODE_BYTE_LENGTH);
      engine.fillBytes(randomNode);
      // Set multicast bit (LSB of first octet) on random nodes.
      randomNode[0] = randomNode[0]! | 0x01;
      cachedNode = randomNode;
    }
    return cachedNode;
  }

  function resolveGregorianState(timeOptions?: UUIDv1Options): {
    readonly gregorian100ns: bigint;
    readonly clockSequence: number;
    readonly node: Uint8Array;
  } {
    const milliseconds = resolveTimestampMilliseconds(timeOptions?.timestamp);
    let gregorian100ns =
      BigInt(milliseconds) * HUNDRED_NS_PER_MILLISECOND + GREGORIAN_UNIX_EPOCH_OFFSET_100NS;
    let clockSequence =
      timeOptions?.clockSequence !== undefined
        ? validateClockSequence(timeOptions.clockSequence)
        : (currentClockSequence ?? engine.nextUint32() & MAX_CLOCK_SEQUENCE);

    if (isMonotonic && timeOptions?.timestamp === undefined) {
      if (gregorian100ns <= lastGregorianTimestamp) {
        gregorian100ns = lastGregorianTimestamp + 1n;
      }
      lastGregorianTimestamp = gregorian100ns;
    } else if (
      isMonotonic &&
      timeOptions?.clockSequence === undefined &&
      gregorian100ns < lastGregorianTimestamp
    ) {
      clockSequence = (clockSequence + 1) & MAX_CLOCK_SEQUENCE;
      lastGregorianTimestamp = gregorian100ns;
    }

    if (timeOptions?.clockSequence === undefined) {
      currentClockSequence = clockSequence;
    }

    return {
      gregorian100ns,
      clockSequence,
      node: resolveNode(timeOptions?.node),
    };
  }

  function v1(timeOptions?: UUIDv1Options): UUID {
    const state = resolveGregorianState(timeOptions);
    return formatUUID(writeGregorianV1Bytes(state.gregorian100ns, state.clockSequence, state.node));
  }

  function v2(v2Options: UUIDv2Options): UUID {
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
    const state = resolveGregorianState(v2Options);
    const bytes = writeGregorianV1Bytes(state.gregorian100ns, state.clockSequence, state.node);
    const localId = v2Options.localIdentifier >>> 0;
    bytes[0] = (localId >>> 24) & 0xff;
    bytes[1] = (localId >>> 16) & 0xff;
    bytes[2] = (localId >>> 8) & 0xff;
    bytes[3] = localId & 0xff;
    bytes[6] = (bytes[6]! & 0x0f) | 0x20;
    bytes[9] = v2Options.domain;
    return formatUUID(bytes);
  }

  function v3(namespace: UUID | Uint8Array, name: string | Uint8Array): UUID {
    const namespaceBytes = resolveUUIDBytes(namespace);
    const nameBytes = bytesFromSource(name);
    const hashed = digestSync(DIGEST_ALGORITHMS.md5, concatBytes([namespaceBytes, nameBytes]));
    stampVersionAndVariant(hashed, 3);
    return formatUUID(hashed);
  }

  function v4(): UUID {
    const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
    engine.fillBytes(bytes);
    stampVersionAndVariant(bytes, 4);
    return formatUUID(bytes);
  }

  function v5(namespace: UUID | Uint8Array, name: string | Uint8Array): UUID {
    const namespaceBytes = resolveUUIDBytes(namespace);
    const nameBytes = bytesFromSource(name);
    const hashed = digestSync(DIGEST_ALGORITHMS.sha1, concatBytes([namespaceBytes, nameBytes]));
    const truncated = hashed.slice(0, IDENTIFIER_BYTE_LENGTH);
    stampVersionAndVariant(truncated, 5);
    return formatUUID(truncated);
  }

  function v6(timeOptions?: UUIDv6Options): UUID {
    const state = resolveGregorianState(timeOptions);
    return formatUUID(writeGregorianV6Bytes(state.gregorian100ns, state.clockSequence, state.node));
  }

  function v7(timeOptions?: UUIDv7Options): UUID {
    const bytes = new Uint8Array(IDENTIFIER_BYTE_LENGTH);
    engine.fillBytes(bytes);
    let milliseconds = resolveTimestampMilliseconds(timeOptions?.timestamp);

    let randA = ((bytes[6]! & 0x0f) << 8) | bytes[7]!;
    if (isMonotonic) {
      if (milliseconds > lastV7Milliseconds) {
        // Clear MSB of 12-bit counter on new millisecond for headroom.
        randA &= 0x07ff;
        lastV7Milliseconds = milliseconds;
        lastV7Counter = randA;
      } else {
        milliseconds = lastV7Milliseconds;
        lastV7Counter += 1;
        if (lastV7Counter > MAX_RAND_A_COUNTER) {
          milliseconds += 1;
          lastV7Milliseconds = milliseconds;
          lastV7Counter = 0;
        }
        randA = lastV7Counter;
      }
    }

    writeUint48BE(bytes, milliseconds);
    bytes[6] = 0x70 | ((randA >>> 8) & 0x0f);
    bytes[7] = randA & 0xff;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    return formatUUID(bytes);
  }

  function v8(bytes: Uint8Array): UUID {
    assertIdentifierByteLength(bytes, "UUIDv8 payload");
    const copy = bytes.slice();
    stampVersionAndVariant(copy, 8);
    return formatUUID(copy);
  }

  return {
    engine,
    isMonotonic,
    v1,
    v2,
    v3,
    v4,
    v5,
    v6,
    v7,
    v8,
  };
}

const defaultUUIDGenerator: UUIDGenerator = /* #__PURE__ */ createUUIDGenerator();

/**
 * Generates a Gregorian time-based UUIDv1 using the default CSPRNG generator.
 *
 * @supports native
 */
export const uuidv1: UUIDGenerator["v1"] = defaultUUIDGenerator.v1;

/**
 * Generates a DCE Security UUIDv2 using the default CSPRNG generator.
 *
 * @supports native
 */
export const uuidv2: UUIDGenerator["v2"] = defaultUUIDGenerator.v2;

/**
 * Generates a name-based MD5 UUIDv3.
 *
 * @supports native
 */
export const uuidv3: UUIDGenerator["v3"] = defaultUUIDGenerator.v3;

/**
 * Generates a random UUIDv4 using the default CSPRNG generator.
 *
 * @supports native
 */
export const uuidv4: UUIDGenerator["v4"] = defaultUUIDGenerator.v4;

/**
 * Generates a name-based SHA-1 UUIDv5.
 *
 * @supports native
 */
export const uuidv5: UUIDGenerator["v5"] = defaultUUIDGenerator.v5;

/**
 * Generates a reordered Gregorian time-based UUIDv6 using the default CSPRNG generator.
 *
 * @supports native
 */
export const uuidv6: UUIDGenerator["v6"] = defaultUUIDGenerator.v6;

/**
 * Generates a Unix-epoch time-ordered UUIDv7 using the default CSPRNG generator.
 *
 * @supports native
 */
export const uuidv7: UUIDGenerator["v7"] = defaultUUIDGenerator.v7;

/** Stamps version `8` and variant `10xx` onto a 16-byte custom payload. */
export const uuidv8: UUIDGenerator["v8"] = defaultUUIDGenerator.v8;
