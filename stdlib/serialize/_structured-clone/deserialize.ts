/** Structured-clone deserializer implementation with graph reconstruction and transferable hooks.
 *
 * @module
 * @internal
 */
import type {
  DecodeContext,
  SerializedEnvelope,
  StructuredCloneDeserializeOptions,
} from "ttunlov:serialize/_structured-clone/types";
import { decodeBytes } from "ttunlov:encoding/hex";
import { StructuredCloneError } from "ttunlov:serialize/_structured-clone/types";
import { defineOwnProperty } from "ttunlov:shared/values";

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
  return Constructor !== undefined ? new Constructor(buffer) : new Uint8Array(buffer);
}

function instantiateLeafNode(
  context: DecodeContext,
  nodeIdentifier: number,
  descriptor: Record<string, unknown>,
  tag: unknown,
): { readonly handled: boolean; readonly value?: unknown } {
  if (tag === "ab" || tag === "ta") {
    const bytes = decodeBytes(String(descriptor["hex"] ?? ""));
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const decodedBinary =
      tag === "ab" ? buffer : createTypedArray(String(descriptor["ctor"] ?? "Uint8Array"), buffer);
    context.instances.set(nodeIdentifier, decodedBinary);
    return { handled: true, value: decodedBinary };
  }
  if (tag === "transfer") {
    if (context.decodeTransferable === undefined) {
      throw new StructuredCloneError(
        `Cannot deserialize transferable of kind "${String(descriptor["kind"] ?? "")}" without decodeTransferable`,
      );
    }
    const transferred = context.decodeTransferable(
      String(descriptor["kind"] ?? ""),
      descriptor["data"],
    );
    context.instances.set(nodeIdentifier, transferred);
    return { handled: true, value: transferred };
  }
  if (tag === "date") {
    const dateValue = new Date(Number(descriptor["ms"]));
    context.instances.set(nodeIdentifier, dateValue);
    return { handled: true, value: dateValue };
  }
  if (tag === "regexp") {
    const regularExpression = new RegExp(
      String(descriptor["source"] ?? ""),
      String(descriptor["flags"] ?? ""),
    );
    context.instances.set(nodeIdentifier, regularExpression);
    return { handled: true, value: regularExpression };
  }
  if (tag === "error") {
    const errorValue = new Error(String(descriptor["message"] ?? ""));
    errorValue.name = String(descriptor["name"] ?? "Error");
    context.instances.set(nodeIdentifier, errorValue);
    return { handled: true, value: errorValue };
  }
  return { handled: false };
}

function instantiateCollectionNode(
  context: DecodeContext,
  nodeIdentifier: number,
  descriptor: Record<string, unknown>,
  tag: unknown,
): unknown {
  if (tag === "set") {
    const setValue = new Set<unknown>();
    context.instances.set(nodeIdentifier, setValue);
    const items = descriptor["items"] as readonly unknown[];
    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      setValue.add(resolveDecodedToken(context, items[itemIndex]));
    }
    return setValue;
  }
  if (tag === "map") {
    const mapValue = new Map<unknown, unknown>();
    context.instances.set(nodeIdentifier, mapValue);
    const entries = descriptor["entries"] as readonly [unknown, unknown][];
    for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
      const pair = entries[entryIndex];
      if (pair !== undefined) {
        mapValue.set(resolveDecodedToken(context, pair[0]), resolveDecodedToken(context, pair[1]));
      }
    }
    return mapValue;
  }
  if (tag === "array") {
    const arrayValue: unknown[] = [];
    context.instances.set(nodeIdentifier, arrayValue);
    const items = descriptor["items"] as readonly unknown[];
    for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
      arrayValue.push(resolveDecodedToken(context, items[itemIndex]));
    }
    return arrayValue;
  }
  const objectValue: Record<string, unknown> = {};
  context.instances.set(nodeIdentifier, objectValue);
  const fields = (descriptor["fields"] ?? {}) as Record<string, unknown>;
  const keys = Object.keys(fields);
  for (let keyIndex = 0; keyIndex < keys.length; keyIndex += 1) {
    const key = keys[keyIndex];
    if (key !== undefined) {
      defineOwnProperty(objectValue, key, resolveDecodedToken(context, fields[key]));
    }
  }
  return objectValue;
}

function instantiateNode(context: DecodeContext, nodeIdentifier: number): unknown {
  if (context.instances.has(nodeIdentifier)) {
    return context.instances.get(nodeIdentifier);
  }
  const descriptor = context.nodes[nodeIdentifier];
  if (descriptor === undefined) {
    return undefined;
  }
  const tag = descriptor["__tt"];
  const leaf = instantiateLeafNode(context, nodeIdentifier, descriptor, tag);
  if (leaf.handled) {
    return leaf.value;
  }
  return instantiateCollectionNode(context, nodeIdentifier, descriptor, tag);
}

function resolveDecodedToken(context: DecodeContext, token: unknown): unknown {
  if (token === null || typeof token !== "object") {
    return token;
  }
  const marker = token as Record<string, unknown>;
  const tag = marker["__tt"];
  if (tag === "undefined") {
    return undefined;
  }
  if (tag === "NaN") {
    return Number.NaN;
  }
  if (tag === "Inf") {
    return Number.POSITIVE_INFINITY;
  }
  if (tag === "-Inf") {
    return Number.NEGATIVE_INFINITY;
  }
  if (tag === "bigint") {
    return BigInt(String(marker["value"] ?? "0"));
  }
  if (tag === "ref") {
    return instantiateNode(context, Number(marker["id"]));
  }
  return token;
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
  let parsed: SerializedEnvelope;
  try {
    parsed = JSON.parse(payload) as SerializedEnvelope;
  } catch (error) {
    throw new StructuredCloneError("Invalid structured-clone payload", { cause: error });
  }
  return resolveDecodedToken(
    {
      decodeTransferable: options?.decodeTransferable,
      instances: new Map<number, unknown>(),
      nodes: parsed.nodes,
    },
    parsed.root,
  ) as Value;
}
