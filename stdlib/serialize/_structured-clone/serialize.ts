/** Structured-clone serializer implementation with transfer validation and cycle tracking.
 *
 * @module
 * @internal
 */
import type {
  SerializeContext,
  StructuredCloneOptions,
} from "ttunlov:serialize/_structured-clone/types";
import { encodeBytes } from "ttunlov:encoding/hex";
import { StructuredCloneError, detachedBuffers } from "ttunlov:serialize/_structured-clone/types";
import { defineOwnProperty } from "ttunlov:shared/values";

function detachArrayBuffer(buffer: ArrayBuffer): ArrayBuffer {
  if (detachedBuffers.has(buffer)) {
    throw new StructuredCloneError("ArrayBuffer is already detached");
  }
  detachedBuffers.add(buffer);
  try {
    const transferable = buffer as unknown as { transfer?: (newLength?: number) => ArrayBuffer };
    if (typeof transferable.transfer === "function") {
      return transferable.transfer(buffer.byteLength);
    }
  } catch {
    // Fall back to copying and overriding byteLength when native transfer is unavailable.
  }
  const sourceBytes = new Uint8Array(buffer);
  const copyBuffer = new ArrayBuffer(sourceBytes.byteLength);
  new Uint8Array(copyBuffer).set(sourceBytes);
  try {
    Object.defineProperty(buffer, "byteLength", { value: 0, configurable: true });
  } catch {
    // Ignore non-configurable byteLength.
  }
  return copyBuffer;
}

function serializePrimitiveValue(input: unknown): {
  readonly handled: boolean;
  readonly value?: unknown;
} {
  if (input === null || input === undefined) {
    return { handled: true, value: input === undefined ? { __tt: "undefined" } : null };
  }
  const primitiveType = typeof input;
  if (primitiveType === "boolean" || primitiveType === "string") {
    return { handled: true, value: input };
  }
  if (primitiveType === "number") {
    if (Number.isNaN(input)) {
      return { handled: true, value: { __tt: "NaN" } };
    }
    if (input === Infinity) {
      return { handled: true, value: { __tt: "Inf" } };
    }
    if (input === -Infinity) {
      return { handled: true, value: { __tt: "-Inf" } };
    }
    return { handled: true, value: input };
  }
  if (primitiveType === "bigint") {
    return { handled: true, value: { __tt: "bigint", value: String(input) } };
  }
  if (primitiveType === "function" || primitiveType === "symbol") {
    throw new StructuredCloneError("Value cannot be structured cloned");
  }
  return { handled: false };
}

function serializeArrayBufferNode(
  input: ArrayBuffer,
  placeholder: Record<string, unknown>,
  context: SerializeContext,
): void {
  if (!context.transferSet.has(input) && detachedBuffers.has(input)) {
    throw new StructuredCloneError("Cannot clone a detached ArrayBuffer");
  }
  placeholder["__tt"] = "ab";
  placeholder["hex"] = encodeBytes(new Uint8Array(input));
}

function serializeBinaryOrCustomTransferable(
  input: object,
  placeholder: Record<string, unknown>,
  context: SerializeContext,
): boolean {
  if (context.encodeTransferable !== undefined) {
    const encodedTransferable = context.encodeTransferable(input);
    if (encodedTransferable !== null) {
      placeholder["__tt"] = "transfer";
      placeholder["kind"] = encodedTransferable.kind;
      placeholder["data"] = encodedTransferable.data;
      return true;
    }
  }
  if (input instanceof ArrayBuffer) {
    serializeArrayBufferNode(input, placeholder, context);
    return true;
  }
  if (ArrayBuffer.isView(input)) {
    const typedView = input as ArrayBufferView & {
      readonly byteLength: number;
      readonly byteOffset: number;
      readonly constructor: { readonly name: string };
    };
    const backingBuffer = typedView.buffer as ArrayBuffer;
    if (detachedBuffers.has(backingBuffer) && !context.transferSet.has(backingBuffer)) {
      throw new StructuredCloneError("Cannot clone a view backed by a detached ArrayBuffer");
    }
    const bytes = new Uint8Array(backingBuffer, typedView.byteOffset, typedView.byteLength);
    placeholder["__tt"] = "ta";
    placeholder["ctor"] = typedView.constructor.name;
    placeholder["hex"] = encodeBytes(bytes);
    return true;
  }
  return false;
}

function serializeBuiltInObject(input: object, placeholder: Record<string, unknown>): boolean {
  if (input instanceof Date) {
    placeholder["__tt"] = "date";
    placeholder["ms"] = input.getTime();
    return true;
  }
  if (input instanceof RegExp) {
    placeholder["__tt"] = "regexp";
    placeholder["source"] = input.source;
    placeholder["flags"] = input.flags;
    return true;
  }
  if (input instanceof Error) {
    placeholder["__tt"] = "error";
    placeholder["name"] = input.name;
    placeholder["message"] = input.message;
    return true;
  }
  return false;
}

function serializeCollectionOrPlainObject(
  input: object,
  placeholder: Record<string, unknown>,
  context: SerializeContext,
): void {
  if (input instanceof Set) {
    const items: unknown[] = [];
    input.forEach((entry) => {
      items.push(serializeValue(entry, context));
    });
    placeholder["__tt"] = "set";
    placeholder["items"] = items;
    return;
  }
  if (input instanceof Map) {
    const entries: [unknown, unknown][] = [];
    input.forEach((entryValue, entryKey) => {
      entries.push([serializeValue(entryKey, context), serializeValue(entryValue, context)]);
    });
    placeholder["__tt"] = "map";
    placeholder["entries"] = entries;
    return;
  }
  if (Array.isArray(input)) {
    const items: unknown[] = [];
    for (let itemIndex = 0; itemIndex < input.length; itemIndex += 1) {
      items.push(serializeValue(input[itemIndex], context));
    }
    placeholder["__tt"] = "array";
    placeholder["items"] = items;
    return;
  }
  const fields: Record<string, unknown> = {};
  const record = input as Record<string, unknown>;
  const keys = Object.keys(record);
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
    const key = keys[keyIndex];
    if (key !== undefined) {
      defineOwnProperty(fields, key, serializeValue(record[key], context));
    }
  }
  placeholder["fields"] = fields;
}

function serializeValue(input: unknown, context: SerializeContext): unknown {
  const primitiveResult = serializePrimitiveValue(input);
  if (primitiveResult.handled) {
    return primitiveResult.value;
  }
  const objectValue = input as object;
  const existingIdentifier = context.seen.get(objectValue);
  if (existingIdentifier !== undefined) {
    return { __tt: "ref", id: existingIdentifier };
  }
  const nodeIdentifier = context.nodes.length;
  context.seen.set(objectValue, nodeIdentifier);
  const placeholder: Record<string, unknown> = { __tt: "obj", id: nodeIdentifier };
  context.nodes.push(placeholder);

  if (
    !serializeBinaryOrCustomTransferable(objectValue, placeholder, context) &&
    !serializeBuiltInObject(objectValue, placeholder)
  ) {
    serializeCollectionOrPlainObject(objectValue, placeholder, context);
  }
  return { __tt: "ref", id: nodeIdentifier };
}

/**
 * Serializes `input` into a JSON-compatible structured-clone payload string.
 *
 * Supports primitives, `BigInt`, `Date`, `RegExp`, `Error`, `ArrayBuffer`,
 * typed arrays, `DataView`, `Array`, `Map`, `Set`, plain objects, circular
 * references, and optional transfer lists with custom transferable hooks.
 *
 * @param input Value to serialize.
 * @param options Optional transfer list and custom transferable encoder hook.
 * @returns Serialized JSON payload string.
 * @throws `StructuredCloneError` When `input` contains non-cloneable values
 *   (functions, symbols), detached buffers, or invalid/duplicate transferables.
 *
 * @example
 * ```ts
 * import { deserialize, serialize } from "ttunlov:serialize/structured-clone";
 *
 * const payload = serialize({ createdAt: new Date(0), tags: new Set(["a", "b"]) });
 * const restored = deserialize<{ createdAt: Date; tags: Set<string> }>(payload);
 * ```
 */
export function serialize(input: unknown, options?: StructuredCloneOptions): string {
  const transferSet = new Set<object>();
  const buffersToDetach: ArrayBuffer[] = [];
  const transferList = options?.transfer;
  if (transferList !== undefined) {
    for (let transferIndex = 0; transferIndex < transferList.length; transferIndex += 1) {
      const candidate = transferList[transferIndex];
      if (candidate === null || typeof candidate !== "object") {
        throw new StructuredCloneError("Transferable must be an object");
      }
      if (transferSet.has(candidate)) {
        throw new StructuredCloneError("Duplicate transferable object");
      }
      transferSet.add(candidate);
      if (candidate instanceof ArrayBuffer) {
        buffersToDetach.push(candidate);
      }
    }
  }

  const nodes: Record<string, unknown>[] = [];
  const root = serializeValue(input, {
    encodeTransferable: options?.encodeTransferable,
    nodes,
    seen: new Map<object, number>(),
    transferSet,
  });

  // Detach buffers only after serialization succeeds so failures do not leave
  // caller-owned buffers partially detached.
  for (let bufferIndex = 0; bufferIndex < buffersToDetach.length; bufferIndex += 1) {
    const targetBuffer = buffersToDetach[bufferIndex];
    if (targetBuffer !== undefined) {
      detachArrayBuffer(targetBuffer);
    }
  }

  return JSON.stringify({ root, nodes });
}
