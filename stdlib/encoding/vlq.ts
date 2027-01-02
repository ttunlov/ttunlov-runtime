/* oxlint-disable unicorn/prefer-code-point -- hot ASCII-only Base64-VLQ scanner uses charCodeAt */
/**
 * Base64 Variable-Length Quantity (VLQ) signed integer
 * encoding and decoding for individual values, integer arrays, and
 * `TransformStream` pipelines (Source Map v3 compatible).
 *
 * @module ttunlov:encoding/vlq
 */

import { BASE64_ALPHABET, BASE64_DECODE_TABLE } from "ttunlov:encoding/_internal/alphabets";

const VLQ_BASE_SHIFT = 5;
const VLQ_BASE = 1 << VLQ_BASE_SHIFT;
const VLQ_BASE_MASK = VLQ_BASE - 1;
const VLQ_CONTINUATION_BIT = VLQ_BASE;

/**
 * Result of decoding a single Base64-VLQ integer from a string at a given offset.
 *
 * @example
 * ```ts
 * import type { DecodedVLQValue } from "ttunlov:encoding/vlq";
 * import { decodeValue } from "ttunlov:encoding/vlq";
 *
 * const step: DecodedVLQValue = decodeValue("gB", 0);
 * ```
 */
export interface DecodedVLQValue {
  /** Index immediately after the last consumed Base64-VLQ character. */
  readonly nextIndex: number;
  /** Decoded signed integer value. */
  readonly value: number;
}

/**
 * Encodes a single signed integer into its Base64-VLQ string representation.
 *
 * @param value Finite integer to encode.
 * @returns Base64-VLQ encoded string.
 * @throws `RangeError` When `value` is not a safe integer.
 *
 * @example
 * ```ts
 * import { encodeValue } from "ttunlov:encoding/vlq";
 *
 * const encoded = encodeValue(16); // "gB"
 * ```
 */
export function encodeValue(value: number): string {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`VLQ value must be a safe integer, received ${String(value)}`);
  }
  let remaining = value < 0 ? Math.abs(value) * 2 + 1 : value * 2;
  let encoded = "";

  do {
    let digit = remaining & VLQ_BASE_MASK;
    remaining = Math.floor(remaining / VLQ_BASE);
    if (remaining > 0) {
      digit |= VLQ_CONTINUATION_BIT;
    }
    encoded += BASE64_ALPHABET.charAt(digit);
  } while (remaining > 0);

  return encoded;
}

function decodeSingleVLQ(encoded: string, startIndex: number): DecodedVLQValue | null {
  let cursor = startIndex;
  let unsignedValue = 0;
  let shift = 0;

  while (cursor < encoded.length) {
    const characterCode = encoded.charCodeAt(cursor);
    const digit = characterCode < 128 ? (BASE64_DECODE_TABLE[characterCode] ?? -1) : -1;
    if (digit === -1) {
      throw new SyntaxError(
        `Invalid Base64 VLQ character '${encoded.charAt(cursor)}' at offset ${String(cursor)}`,
      );
    }
    cursor += 1;
    const isContinuation = (digit & VLQ_CONTINUATION_BIT) !== 0;
    unsignedValue += (digit & VLQ_BASE_MASK) << shift;
    shift += VLQ_BASE_SHIFT;

    if (!isContinuation) {
      const isNegative = (unsignedValue & 1) === 1;
      const magnitude = unsignedValue >>> 1;
      return {
        nextIndex: cursor,
        value: isNegative ? -magnitude : magnitude,
      };
    }

    if (shift > 30) {
      throw new SyntaxError(`VLQ value overflow at offset ${String(startIndex)}`);
    }
  }

  return null;
}

function decodeVLQSequence(
  encoded: string,
  allowTrailingContinuation: boolean,
): { readonly nextIndex: number; readonly values: number[] } {
  const values: number[] = [];
  let cursor = 0;
  while (cursor < encoded.length) {
    const step = decodeSingleVLQ(encoded, cursor);
    if (step === null) {
      if (allowTrailingContinuation) {
        return { nextIndex: cursor, values };
      }
      throw new SyntaxError(`Truncated Base64 VLQ sequence at offset ${String(cursor)}`);
    }
    values.push(step.value);
    cursor = step.nextIndex;
  }
  return { nextIndex: cursor, values };
}

/**
 * Decodes a single signed Base64-VLQ integer starting at `startIndex`.
 *
 * @param encoded Base64-VLQ string.
 * @param startIndex Character offset at which to begin decoding (defaults to `0`).
 * @returns Decoded integer and the next cursor offset.
 * @throws `SyntaxError` When an invalid Base64 character, overflow, or truncated continuation sequence is encountered.
 *
 * @example
 * ```ts
 * import { decodeValue } from "ttunlov:encoding/vlq";
 *
 * const decoded = decodeValue("gB"); // { nextIndex: 2, value: 16 }
 * ```
 */
export function decodeValue(encoded: string, startIndex = 0): DecodedVLQValue {
  const decoded = decodeSingleVLQ(encoded, startIndex);
  if (decoded === null) {
    throw new SyntaxError(`Truncated Base64 VLQ sequence at offset ${String(startIndex)}`);
  }
  return decoded;
}

/**
 * Encodes an array of signed integers into a concatenated Base64-VLQ string.
 *
 * @param values Signed integers to encode.
 * @returns Concatenated Base64-VLQ string.
 *
 * @example
 * ```ts
 * import { encode } from "ttunlov:encoding/vlq";
 *
 * const encoded = encode([0, 0, 16, 1]); // "AAgBC"
 * ```
 */
export function encode(values: readonly number[]): string {
  let output = "";
  for (let index = 0; index < values.length; index += 1) {
    output += encodeValue(values[index] ?? 0);
  }
  return output;
}

/**
 * Decodes a concatenated Base64-VLQ string into an array of signed integers.
 *
 * @param encoded Base64-VLQ string to decode.
 * @returns Decoded signed integers in order.
 * @throws `SyntaxError` When `encoded` contains invalid characters, overflow, or a truncated sequence.
 *
 * @example
 * ```ts
 * import { decode } from "ttunlov:encoding/vlq";
 *
 * const values = decode("AAgBC"); // [0, 0, 16, 1]
 * ```
 */
export function decode(encoded: string): number[] {
  return decodeVLQSequence(encoded, false).values;
}

/**
 * Creates a `TransformStream` that incrementally encodes signed integers (or
 * arrays of signed integers) into Base64-VLQ strings.
 *
 * @returns `TransformStream` converting signed integer chunks into Base64-VLQ strings.
 *
 * @example
 * ```ts
 * import { createEncodeStream } from "ttunlov:encoding/vlq";
 *
 * const stream = createEncodeStream();
 * ```
 */
export function createEncodeStream(): TransformStream<readonly number[] | number, string> {
  return new TransformStream<readonly number[] | number, string>({
    transform(chunk, controller: TransformStreamDefaultController<string>) {
      if (typeof chunk === "number") {
        controller.enqueue(encodeValue(chunk));
        return;
      }
      if (chunk.length > 0) {
        controller.enqueue(encode(chunk));
      }
    },
  });
}

/**
 * Creates a `TransformStream` that incrementally decodes Base64-VLQ text
 * chunks into arrays of signed integers, buffering incomplete continuation
 * sequences across chunk boundaries.
 *
 * @returns `TransformStream` converting Base64-VLQ text chunks into signed integer arrays.
 *
 * @example
 * ```ts
 * import { createDecodeStream } from "ttunlov:encoding/vlq";
 *
 * const stream = createDecodeStream();
 * ```
 */
export function createDecodeStream(): TransformStream<string, number[]> {
  let pendingCharacters = "";

  return new TransformStream<string, number[]>({
    transform(chunk, controller: TransformStreamDefaultController<number[]>) {
      if (chunk.length === 0) {
        return;
      }
      const combined = pendingCharacters + chunk;
      const { nextIndex, values } = decodeVLQSequence(combined, true);
      if (values.length > 0) {
        controller.enqueue(values);
      }
      pendingCharacters = combined.slice(nextIndex);
    },
    flush(controller: TransformStreamDefaultController<number[]>) {
      if (pendingCharacters.length > 0) {
        const trailing = pendingCharacters;
        pendingCharacters = "";
        controller.error(
          new SyntaxError(`Truncated Base64 VLQ sequence at end of stream: '${trailing}'`),
        );
      }
    },
  });
}
