/** High-level structured-clone helper composing serialize and deserialize.
 *
 * @module ttunlov:serialize/_structured-clone/clone
 * @internal
 */
import type { StructuredCloneOptions } from "ttunlov:serialize/_structured-clone/types";
import { deserialize } from "ttunlov:serialize/_structured-clone/deserialize";
import { serialize } from "ttunlov:serialize/_structured-clone/serialize";

/**
 * Deep-clones `input` using structured-clone semantics.
 *
 * @param input Value to clone.
 * @param options Optional transfer list and custom transferable encoder hook.
 * @returns Deeply cloned value.
 * @throws `StructuredCloneError` When `input` cannot be structured cloned.
 *
 * @example
 * ```ts
 * import { clone } from "ttunlov:serialize/structured-clone";
 *
 * const original = { count: 1, nested: new Uint8Array([1, 2, 3]) };
 * const copy = clone(original);
 * ```
 */
export function clone<Value>(input: Value, options?: StructuredCloneOptions): Value {
  return deserialize<Value>(serialize(input, options));
}
