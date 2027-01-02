/**
 * `ttunlov:serialize/_internal/binary-document`: Shared binary document
 * encoding and decoding envelopes for `ttunlov:serialize/*` format modules.
 * Not part of the public API surface.
 *
 * @module
 * @internal
 */

import type { BinaryReader, BinaryWriter } from "ttunlov:encoding/binary";
import type { Replacer, Reviver } from "ttunlov:serialize/types";
import { bytesFromSource } from "ttunlov:bytes/buffer";
import { createBinaryReader, createBinaryWriter } from "ttunlov:encoding/binary";
import { buildAllowedKeySet, resolveEncodedValue } from "ttunlov:serialize/_internal/text";
import { walkReviver } from "ttunlov:serialize/values";

/**
 * Reads `byteLength` bytes from `reader` and returns an owned copy backed by an
 * `ArrayBuffer`.
 */
export function readSliceCopy(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryReader,
  byteLength: number,
): Uint8Array {
  return reader.readBytes(byteLength).slice();
}

/**
 * Format-specific primitive and container writers consumed by `encodeBinaryDocument()`.
 */
export interface BinaryDocumentEncoder<FormatValue extends object> {
  /** Human-readable format name used in `TypeError` messages. */
  readonly formatName: string;
  /** Returns `true` when `entry` is a format-specific wrapper value. */
  readonly isFormatValue: (entry: object) => entry is FormatValue;
  /** Writes a container array header for `itemCount` elements. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeArrayHeader: (writer: BinaryWriter, itemCount: number) => void;
  /** Writes a boolean value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeBoolean: (writer: BinaryWriter, value: boolean) => void;
  /** Writes a raw byte buffer. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeBytes: (writer: BinaryWriter, bytes: Readonly<Uint8Array>) => void;
  /** Writes an IEEE 754 float64 value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeFloat64: (writer: BinaryWriter, value: number) => void;
  /** Writes a format-specific wrapper value, optionally recursing via `encodeNested`. */
  readonly writeFormatValue: (
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
    writer: BinaryWriter,
    value: FormatValue,
    encodeNested: (nested: unknown) => void,
  ) => void;
  /** Writes a safe non-`-0` integer value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeInteger: (writer: BinaryWriter, value: number) => void;
  /** Writes a container map header for `entryCount` entries. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeMapHeader: (writer: BinaryWriter, entryCount: number) => void;
  /** Writes a null value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeNull: (writer: BinaryWriter) => void;
  /** Writes a UTF-8 string value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeString: (writer: BinaryWriter, text: string) => void;
}

function collectObjectEntries<FormatValue extends object>(
  record: object,
  allowlist: ReadonlySet<string> | undefined,
  replacer: Replacer | undefined,
  codec: BinaryDocumentEncoder<FormatValue>,
): readonly (readonly [string, unknown])[] {
  const candidateKeys = allowlist ?? Object.keys(record);
  const entries: (readonly [string, unknown])[] = [];
  for (const propertyKey of candidateKeys) {
    if (!Object.hasOwn(record, propertyKey)) {
      continue;
    }
    const resolvedProperty = resolveEncodedValue(
      record,
      propertyKey,
      replacer,
      codec.isFormatValue,
      codec.formatName,
    );
    if (resolvedProperty !== undefined) {
      entries.push([propertyKey, resolvedProperty]);
    }
  }
  return entries;
}

function resolveNestedFormatValue<FormatValue extends object>(
  nestedValue: unknown,
  replacer: Replacer | undefined,
  codec: BinaryDocumentEncoder<FormatValue>,
): unknown {
  const innerHolder: Record<string, unknown> = { "": nestedValue };
  const resolvedInner = resolveEncodedValue(
    innerHolder,
    "",
    replacer,
    codec.isFormatValue,
    codec.formatName,
  );
  return resolvedInner === undefined ? null : resolvedInner;
}

/**
 * Shared encoding envelope and value-tree traversal for binary serialization formats.
 */
export function encodeBinaryDocument<FormatValue extends object>(
  value: unknown,
  replacer: Replacer | undefined,
  codec: BinaryDocumentEncoder<FormatValue>,
): Uint8Array {
  const rootHolder: Record<string, unknown> = { "": value };
  const resolvedRoot = resolveEncodedValue(
    rootHolder,
    "",
    replacer,
    codec.isFormatValue,
    codec.formatName,
  );
  if (resolvedRoot === undefined) {
    throw new TypeError(`Cannot encode undefined value as ${codec.formatName}`);
  }
  const allowlist = buildAllowedKeySet(replacer);
  const seenObjects = new Set<object>();
  const writer = createBinaryWriter();

  function encodeObject(current: object): void {
    if (codec.isFormatValue(current)) {
      codec.writeFormatValue(writer, current, (nestedValue) => {
        encodeValue(resolveNestedFormatValue(nestedValue, replacer, codec));
      });
      return;
    }
    if (Array.isArray(current)) {
      codec.writeArrayHeader(writer, current.length);
      for (let index = 0; index < current.length; index += 1) {
        const element = resolveEncodedValue(
          current,
          String(index),
          replacer,
          codec.isFormatValue,
          codec.formatName,
        );
        encodeValue(element === undefined ? null : element);
      }
      return;
    }
    const entries = collectObjectEntries(current, allowlist, replacer, codec);
    codec.writeMapHeader(writer, entries.length);
    for (const [entryKey, entryValue] of entries) {
      codec.writeString(writer, entryKey);
      encodeValue(entryValue);
    }
  }

  function encodeValue(current: unknown): void {
    if (current === null) {
      codec.writeNull(writer);
      return;
    }
    if (typeof current === "boolean") {
      codec.writeBoolean(writer, current);
      return;
    }
    if (typeof current === "number") {
      if (Number.isSafeInteger(current) && !Object.is(current, -0)) {
        codec.writeInteger(writer, current);
      } else {
        codec.writeFloat64(writer, current);
      }
      return;
    }
    if (typeof current === "string") {
      codec.writeString(writer, current);
      return;
    }
    if (current instanceof ArrayBuffer || ArrayBuffer.isView(current)) {
      codec.writeBytes(writer, bytesFromSource(current));
      return;
    }
    if (typeof current !== "object") {
      codec.writeNull(writer);
      return;
    }
    if (seenObjects.has(current)) {
      throw new TypeError(`Converting circular structure to ${codec.formatName}`);
    }
    seenObjects.add(current);
    try {
      encodeObject(current);
    } finally {
      seenObjects.delete(current);
    }
  }

  encodeValue(resolvedRoot);
  return writer.finish();
}

/**
 * Shared decoding envelope for binary serialization formats: validates non-empty
 * input, translates `RangeError` truncation into `SyntaxError`, rejects trailing
 * bytes, and applies an optional `reviver`.
 */
export function decodeBinaryDocument(
  bytes: BufferSource,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  decodeRoot: (reader: BinaryReader) => unknown,
  reviver: Reviver | undefined,
  formatName: string,
  shouldSkipReviver: (entry: object) => boolean,
): unknown {
  const inputBytes = bytesFromSource(bytes);
  if (inputBytes.byteLength === 0) {
    throw new SyntaxError(`Cannot decode empty ${formatName} buffer`);
  }
  const reader = createBinaryReader(inputBytes);
  let decoded: unknown;
  try {
    decoded = decodeRoot(reader);
  } catch (error: unknown) {
    if (error instanceof RangeError) {
      throw new SyntaxError(`Unexpected end of ${formatName} input`, { cause: error });
    }
    throw error;
  }
  if (reader.remaining !== 0) {
    throw new SyntaxError(`Unexpected trailing bytes after ${formatName} value`);
  }
  if (typeof reviver !== "function") {
    return decoded;
  }
  return walkReviver(decoded, reviver, shouldSkipReviver);
}
