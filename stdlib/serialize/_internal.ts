/**
 * `ttunlov:serialize/_internal`: Shared pure-TS codec helpers used across
 * `ttunlov:serialize/*` format modules.
 *
 * @module
 * @internal
 */
import type { BinaryBufferReader, BinaryBufferWriter } from "ttunlov:bytes/codec";
import type { Replacer, Reviver } from "ttunlov:serialize/types";
import { bytesFromSource, createBinaryReader, createBinaryWriter } from "ttunlov:bytes/codec";
import { decodeBytes as decodeUTF8Bytes } from "ttunlov:encoding/utf8";
import { walkReviver } from "ttunlov:serialize/values";

/**
 * Builds a `Set<string>` property allowlist from an array `Replacer`, or
 * returns `undefined` when `replacer` is not an array.
 */
export function buildAllowedKeySet(
  replacer: Replacer | undefined,
): ReadonlySet<string> | undefined {
  if (!Array.isArray(replacer)) {
    return undefined;
  }
  const allowedKeys = new Set<string>();
  for (let index = 0; index < replacer.length; index += 1) {
    const entry: unknown = replacer[index];
    if (typeof entry === "string" || typeof entry === "number") {
      allowedKeys.add(String(entry));
    }
  }
  return allowedKeys;
}

/**
 * Formats `text` as a double-quoted string with standard escape sequences
 * (`\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`, optional `\0`, and `\uXXXX` for
 * remaining control characters), using span-slicing for fast unescaped runs.
 */
export function formatDoubleQuotedString(text: string, useNullEscape = false): string {
  const parts: string[] = ['"'];
  let chunkStart = 0;
  for (let index = 0; index < text.length; index += 1) {
    // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
    const codeUnit = text.charCodeAt(index);
    let escaped: string | undefined;
    if (codeUnit === 0x22) {
      escaped = '\\"';
    } else if (codeUnit === 0x5c) {
      escaped = "\\\\";
    } else if (codeUnit === 0x0a) {
      escaped = "\\n";
    } else if (codeUnit === 0x0d) {
      escaped = "\\r";
    } else if (codeUnit === 0x09) {
      escaped = "\\t";
    } else if (codeUnit === 0x08 && !useNullEscape) {
      escaped = "\\b";
    } else if (codeUnit === 0x0c && !useNullEscape) {
      escaped = "\\f";
    } else if (codeUnit === 0x00 && useNullEscape) {
      escaped = "\\0";
    } else if (codeUnit < 0x20 || codeUnit === 0x7f) {
      escaped = `\\u${codeUnit.toString(16).padStart(4, "0")}`;
    }
    if (escaped !== undefined) {
      if (index > chunkStart) {
        parts.push(text.slice(chunkStart, index));
      }
      parts.push(escaped);
      chunkStart = index + 1;
    }
  }
  if (chunkStart === 0) {
    return `"${text}"`;
  }
  if (chunkStart < text.length) {
    parts.push(text.slice(chunkStart));
  }
  parts.push('"');
  return parts.join("");
}

/**
 * Applies `toJSON()` (when applicable) and an optional `replacer` callback to
 * `holder[key]`, rejecting unconvertible `BigInt` values and normalizing
 * `undefined`, functions, and symbols to `undefined`.
 */
export function resolveEncodedValue(
  holder: object,
  key: string,
  replacer: Replacer | undefined,
  isFormatValue: (entry: object) => boolean,
  formatName: string,
): unknown {
  let current: unknown = Array.isArray(holder) ? holder[Number(key)] : Reflect.get(holder, key);
  if (
    typeof current === "object" &&
    current !== null &&
    !isFormatValue(current) &&
    !(current instanceof ArrayBuffer) &&
    !ArrayBuffer.isView(current)
  ) {
    const maybeToJSON: unknown = Reflect.get(current, "toJSON");
    if (typeof maybeToJSON === "function") {
      current = Reflect.apply(maybeToJSON, current, [key]);
    }
  }
  if (typeof replacer === "function") {
    current = replacer.call(holder, key, current);
  }
  if (typeof current === "bigint") {
    throw new TypeError(`Cannot serialize BigInt in ${formatName} without a replacer or toJSON()`);
  }
  if (current === undefined || typeof current === "function" || typeof current === "symbol") {
    return undefined;
  }
  return current;
}

/**
 * Reads `byteLength` bytes from `reader` and returns an owned copy backed by an
 * `ArrayBuffer`.
 */
export function readSliceCopy(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- advances binary reader cursor in place
  reader: BinaryBufferReader,
  byteLength: number,
): Uint8Array {
  return reader.readBytes(byteLength).slice();
}

/**
 * Decodes a UTF-8 byte slice, throwing a `SyntaxError` labeled with
 * `formatLabel` on invalid UTF-8 sequences.
 */
export function decodeUTF8Slice(chunkBytes: Readonly<Uint8Array>, formatLabel: string): string {
  try {
    return decodeUTF8Bytes(chunkBytes);
  } catch {
    throw new SyntaxError(`Invalid UTF-8 in ${formatLabel}`);
  }
}

/**
 * Converts a decoded binary map key to a JavaScript object property key.
 */
export function stringifyMapKey(key: unknown, formatName: string): string {
  if (typeof key === "string") {
    return key;
  }
  if (typeof key === "number" || typeof key === "boolean" || key === null) {
    return String(key);
  }
  throw new SyntaxError(`${formatName} map key must be a string, number, boolean, or null`);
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
  readonly writeArrayHeader: (writer: BinaryBufferWriter, itemCount: number) => void;
  /** Writes a boolean value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeBoolean: (writer: BinaryBufferWriter, value: boolean) => void;
  /** Writes a raw byte buffer. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeBytes: (writer: BinaryBufferWriter, bytes: Readonly<Uint8Array>) => void;
  /** Writes an IEEE 754 float64 value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeFloat64: (writer: BinaryBufferWriter, value: number) => void;
  /** Writes a format-specific wrapper value, optionally recursing via `encodeNested`. */
  readonly writeFormatValue: (
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
    writer: BinaryBufferWriter,
    value: FormatValue,
    encodeNested: (nested: unknown) => void,
  ) => void;
  /** Writes a safe non-`-0` integer value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeInteger: (writer: BinaryBufferWriter, value: number) => void;
  /** Writes a container map header for `entryCount` entries. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeMapHeader: (writer: BinaryBufferWriter, entryCount: number) => void;
  /** Writes a null value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeNull: (writer: BinaryBufferWriter) => void;
  /** Writes a UTF-8 string value. */
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- appends to binary writer buffer in place
  readonly writeString: (writer: BinaryBufferWriter, text: string) => void;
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
  decodeRoot: (reader: BinaryBufferReader) => unknown,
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
