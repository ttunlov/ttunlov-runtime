/** Structured-clone deserializer implementation with graph reconstruction and transferable hooks.
 *
 * @module ttunlov:serialize/_structured-clone/deserialize
 * @internal
 */
import type { StructuredCloneDeserializeOptions } from "ttunlov:serialize/_structured-clone/types";
import { decodeBytes } from "ttunlov:encoding/hex";
import { StructuredCloneError } from "ttunlov:serialize/_structured-clone/types";
import { defineOwnProperty, isPlainRecord } from "ttunlov:shared/values";

const TYPED_ARRAY_CONSTRUCTORS: Record<string, new (buffer: ArrayBuffer) => unknown> = {
  DataView,
  Float32Array,
  Float64Array,
  Int16Array,
  Int32Array,
  Int8Array,
  Uint16Array,
  Uint32Array,
  Uint8Array,
  Uint8ClampedArray,
};

function createTypedArray(constructorName: string, buffer: ArrayBuffer): unknown {
  const Constructor = Object.hasOwn(TYPED_ARRAY_CONSTRUCTORS, constructorName)
    ? TYPED_ARRAY_CONSTRUCTORS[constructorName]
    : undefined;
  return Constructor === undefined ? new Uint8Array(buffer) : new Constructor(buffer);
}

function readDescriptorString(value: unknown, fallback: string): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return fallback;
}

function instantiateLeafNode(
  descriptor: Readonly<Record<string, unknown>>,
  tag: unknown,
  decodeTransferable?: (kind: string, data: unknown) => unknown,
): { readonly handled: boolean; readonly value?: unknown } {
  if (tag === "ab" || tag === "ta") {
    const bytes = decodeBytes(readDescriptorString(descriptor["hex"], ""));
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const decodedBinary =
      tag === "ab"
        ? buffer
        : createTypedArray(readDescriptorString(descriptor["ctor"], "Uint8Array"), buffer);
    return { handled: true, value: decodedBinary };
  }
  if (tag === "transfer") {
    if (decodeTransferable === undefined) {
      throw new StructuredCloneError(
        `Cannot deserialize transferable of kind "${readDescriptorString(descriptor["kind"], "")}" without decodeTransferable`,
      );
    }
    return {
      handled: true,
      value: decodeTransferable(readDescriptorString(descriptor["kind"], ""), descriptor["data"]),
    };
  }
  if (tag === "date") {
    return { handled: true, value: new Date(Number(descriptor["ms"])) };
  }
  if (tag === "regexp") {
    return {
      handled: true,
      value: new RegExp(
        readDescriptorString(descriptor["source"], ""),
        readDescriptorString(descriptor["flags"], ""),
      ),
    };
  }
  if (tag === "error") {
    const errorValue = new Error(readDescriptorString(descriptor["message"], ""));
    errorValue.name = readDescriptorString(descriptor["name"], "Error");
    return { handled: true, value: errorValue };
  }
  return { handled: false };
}

function resolveMarkerPrimitive(
  tag: unknown,
  marker: Readonly<Record<string, unknown>>,
): {
  readonly handled: boolean;
  readonly value?: unknown;
} {
  if (tag === "undefined") {
    return { handled: true, value: undefined };
  }
  if (tag === "NaN") {
    return { handled: true, value: Number.NaN };
  }
  if (tag === "Inf") {
    return { handled: true, value: Number.POSITIVE_INFINITY };
  }
  if (tag === "-Inf") {
    return { handled: true, value: Number.NEGATIVE_INFINITY };
  }
  if (tag === "bigint") {
    return { handled: true, value: BigInt(readDescriptorString(marker["value"], "0")) };
  }
  return { handled: false };
}

/**
 * Deserializes a payload string produced by `serialize()` back into a fresh
 * object graph.
 *
 * @param payload JSON payload string from `serialize()`.
 * @param options Optional custom transferable decoder hook.
 * @returns Reconstructed value graph.
 * @throws `StructuredCloneError` When `payload` is malformed or contains a
 *   custom transferable without a matching `decodeTransferable` hook.
 *
 * @example
 * ```ts
 * import { deserialize, serialize } from "ttunlov:serialize/structured-clone";
 *
 * const payload = serialize(new Map([["answer", 42n]]));
 * const restored = deserialize<Map<string, bigint>>(payload);
 * ```
 */
export function deserialize<Value = unknown>(
  payload: string,
  options?: StructuredCloneDeserializeOptions,
): Value {
  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(payload);
  } catch (error) {
    throw new StructuredCloneError("Invalid structured-clone payload", { cause: error });
  }
  if (!isPlainRecord(rawParsed) || !Array.isArray(rawParsed["nodes"])) {
    throw new StructuredCloneError("Invalid structured-clone payload");
  }
  const decodeTransferable = options?.decodeTransferable;
  const instances = new Map<number, unknown>();
  const nodes: readonly unknown[] = rawParsed["nodes"];

  function instantiateCollectionNode(
    nodeIdentifier: number,
    descriptor: Readonly<Record<string, unknown>>,
    tag: unknown,
  ): unknown {
    if (tag === "set") {
      const setValue = new Set<unknown>();
      instances.set(nodeIdentifier, setValue);
      const rawItems = descriptor["items"];
      const items: readonly unknown[] = Array.isArray(rawItems) ? rawItems : [];
      for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
        setValue.add(resolveDecodedToken(items[itemIndex]));
      }
      return setValue;
    }
    if (tag === "map") {
      const mapValue = new Map<unknown, unknown>();
      instances.set(nodeIdentifier, mapValue);
      const rawEntries = descriptor["entries"];
      const entries: readonly unknown[] = Array.isArray(rawEntries) ? rawEntries : [];
      for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
        const pair = entries[entryIndex];
        if (Array.isArray(pair)) {
          mapValue.set(resolveDecodedToken(pair[0]), resolveDecodedToken(pair[1]));
        }
      }
      return mapValue;
    }
    if (tag === "array") {
      const arrayValue: unknown[] = [];
      instances.set(nodeIdentifier, arrayValue);
      const rawItems = descriptor["items"];
      const items: readonly unknown[] = Array.isArray(rawItems) ? rawItems : [];
      for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
        arrayValue.push(resolveDecodedToken(items[itemIndex]));
      }
      return arrayValue;
    }
    const objectValue: Record<string, unknown> = {};
    instances.set(nodeIdentifier, objectValue);
    const rawFields = descriptor["fields"];
    const fields: Readonly<Record<string, unknown>> = isPlainRecord(rawFields) ? rawFields : {};
    const keys = Object.keys(fields);
    for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
      const key = keys[keyIndex];
      if (key !== undefined) {
        defineOwnProperty(objectValue, key, resolveDecodedToken(fields[key]));
      }
    }
    return objectValue;
  }

  function instantiateNode(nodeIdentifier: number): unknown {
    if (instances.has(nodeIdentifier)) {
      return instances.get(nodeIdentifier);
    }
    const descriptor = nodes[nodeIdentifier];
    if (!isPlainRecord(descriptor)) {
      return undefined;
    }
    const tag = descriptor["__tt"];
    const leaf = instantiateLeafNode(descriptor, tag, decodeTransferable);
    if (leaf.handled) {
      instances.set(nodeIdentifier, leaf.value);
      return leaf.value;
    }
    return instantiateCollectionNode(nodeIdentifier, descriptor, tag);
  }

  function resolveDecodedToken(token: unknown): unknown {
    if (!isPlainRecord(token)) {
      return token;
    }
    const tag = token["__tt"];
    if (tag === "ref") {
      return instantiateNode(Number(token["id"]));
    }
    const primitive = resolveMarkerPrimitive(tag, token);
    return primitive.handled ? primitive.value : token;
  }

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Structured-clone payload is untyped at runtime; caller supplies Value
  return resolveDecodedToken(rawParsed["root"]) as Value;
}
