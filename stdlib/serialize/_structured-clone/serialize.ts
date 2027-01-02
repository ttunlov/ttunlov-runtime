/** Structured-clone serializer implementation with transfer validation and cycle tracking.
 *
 * @module ttunlov:serialize/_structured-clone/serialize
 * @internal
 */
import type {
  EncodedTransferable,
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
    const transferMethod: unknown = Reflect.get(buffer, "transfer");
    if (typeof transferMethod === "function") {
      const transferred: unknown = Reflect.apply(transferMethod, buffer, [buffer.byteLength]);
      if (transferred instanceof ArrayBuffer) {
        return transferred;
      }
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
  if (typeof input === "bigint") {
    return { handled: true, value: { __tt: "bigint", value: String(input) } };
  }
  if (primitiveType === "function" || primitiveType === "symbol") {
    throw new StructuredCloneError("Value cannot be structured cloned");
  }
  return { handled: false };
}

function serializeBinaryOrCustomTransferable(
  inputObject: object,
  transferSet: Readonly<ReadonlySet<object>>,
  encodeTransferable?: (value: unknown) => EncodedTransferable | null,
): Readonly<Record<string, unknown>> | undefined {
  if (encodeTransferable !== undefined) {
    const encodedTransferable = encodeTransferable(inputObject);
    if (encodedTransferable !== null) {
      return {
        __tt: "transfer",
        kind: encodedTransferable.kind,
        data: encodedTransferable.data,
      };
    }
  }
  if (inputObject instanceof ArrayBuffer) {
    if (!transferSet.has(inputObject) && detachedBuffers.has(inputObject)) {
      throw new StructuredCloneError("Cannot clone a detached ArrayBuffer");
    }
    return {
      __tt: "ab",
      hex: encodeBytes(new Uint8Array(inputObject)),
    };
  }
  if (ArrayBuffer.isView(inputObject)) {
    const typedView = inputObject as ArrayBufferView & {
      readonly byteLength: number;
      readonly byteOffset: number;
      readonly constructor: { readonly name: string };
    };
    const backingBuffer = typedView.buffer;
    if (detachedBuffers.has(backingBuffer) && !transferSet.has(backingBuffer)) {
      throw new StructuredCloneError("Cannot clone a view backed by a detached ArrayBuffer");
    }
    const bytes = new Uint8Array(backingBuffer, typedView.byteOffset, typedView.byteLength);
    return {
      __tt: "ta",
      ctor: typedView.constructor.name,
      hex: encodeBytes(bytes),
    };
  }
  return undefined;
}

function serializeBuiltInObject(input: object): Readonly<Record<string, unknown>> | undefined {
  if (input instanceof Date) {
    return { __tt: "date", ms: input.getTime() };
  }
  if (input instanceof RegExp) {
    return { __tt: "regexp", source: input.source, flags: input.flags };
  }
  if (input instanceof Error) {
    return { __tt: "error", name: input.name, message: input.message };
  }
  return undefined;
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

  const encodeTransferable = options?.encodeTransferable;
  const nodes: Record<string, unknown>[] = [];
  const seen = new Map<object, number>();

  function serializeCollectionOrPlainObject(
    inputObject: object,
  ): Readonly<Record<string, unknown>> {
    if (inputObject instanceof Set) {
      const items: unknown[] = [];
      inputObject.forEach((entry) => {
        items.push(serializeValue(entry));
      });
      return { __tt: "set", items };
    }
    if (inputObject instanceof Map) {
      const entries: [unknown, unknown][] = [];
      inputObject.forEach((entryValue, entryKey) => {
        entries.push([serializeValue(entryKey), serializeValue(entryValue)]);
      });
      return { __tt: "map", entries };
    }
    if (Array.isArray(inputObject)) {
      const items: unknown[] = [];
      for (let itemIndex = 0; itemIndex < inputObject.length; itemIndex += 1) {
        items.push(serializeValue(inputObject[itemIndex]));
      }
      return { __tt: "array", items };
    }
    const fields: Record<string, unknown> = {};
    const keys = Object.keys(inputObject);
    for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
      const key = keys[keyIndex];
      if (key !== undefined) {
        defineOwnProperty(fields, key, serializeValue(Reflect.get(inputObject, key)));
      }
    }
    return { fields };
  }

  function serializeValue(currentInput: unknown): unknown {
    const primitiveResult = serializePrimitiveValue(currentInput);
    if (primitiveResult.handled) {
      return primitiveResult.value;
    }
    if (typeof currentInput !== "object" || currentInput === null) {
      throw new StructuredCloneError("Value cannot be structured cloned");
    }
    const objectValue = currentInput;
    const existingIdentifier = seen.get(objectValue);
    if (existingIdentifier !== undefined) {
      return { __tt: "ref", id: existingIdentifier };
    }
    const nodeIdentifier = nodes.length;
    seen.set(objectValue, nodeIdentifier);
    const placeholder: Record<string, unknown> = { __tt: "obj", id: nodeIdentifier };
    nodes.push(placeholder);

    const nodeFields =
      serializeBinaryOrCustomTransferable(objectValue, transferSet, encodeTransferable) ??
      serializeBuiltInObject(objectValue) ??
      serializeCollectionOrPlainObject(objectValue);
    Object.assign(placeholder, nodeFields);
    return { __tt: "ref", id: nodeIdentifier };
  }

  const root = serializeValue(input);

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
