/**
 * `ttunlov:serialize/structured-clone`: Pure-TypeScript, browser-portable
 * structured-clone codec with circular reference support, transfer list
 * validation, and pluggable transferable hooks.
 *
 * @module
 */
export { clone } from "ttunlov:serialize/_structured-clone/clone";
export { deserialize } from "ttunlov:serialize/_structured-clone/deserialize";
export { serialize } from "ttunlov:serialize/_structured-clone/serialize";
export { StructuredCloneError } from "ttunlov:serialize/_structured-clone/types";
export type {
  EncodedTransferable,
  StructuredCloneDeserializeOptions,
  StructuredCloneOptions,
  StructuredClonePayload,
} from "ttunlov:serialize/_structured-clone/types";
