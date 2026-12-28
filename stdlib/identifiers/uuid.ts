/**
 * `ttunlov:identifiers/uuid`: Universally Unique Identifiers (UUIDs)
 * covering all versions (`v1`–`v8`), Nil/Max sentinels, standard namespace IDs,
 * branded `UUID` types, parsing/formatting, inspection, comparison, and v1/v6
 * conversion, backed by `DEFAULT_CSPRNG_ENGINE`.
 *
 * @module
 */

export {
  MAX_UUID,
  NIL_UUID,
  UUID_DCE_DOMAINS,
  UUID_NAMESPACES,
  UUID_VARIANTS,
} from "ttunlov:identifiers/_uuid/types";
export type {
  UUID,
  UUIDDceDomain,
  UUIDGenerator,
  UUIDGeneratorOptions,
  UUIDInfo,
  UUIDTimeOptions,
  UUIDVariant,
  UUIDVersion,
  UUIDv1Options,
  UUIDv2Options,
  UUIDv6Options,
  UUIDv7Options,
} from "ttunlov:identifiers/_uuid/types";
export {
  compareUUID,
  convertUUIDv1ToV6,
  convertUUIDv6ToV1,
  formatUUID,
  inspectUUID,
  isUUID,
  parseUUID,
} from "ttunlov:identifiers/_uuid/codec";
export {
  createUUIDGenerator,
  uuidv1,
  uuidv2,
  uuidv3,
  uuidv4,
  uuidv5,
  uuidv6,
  uuidv7,
  uuidv8,
} from "ttunlov:identifiers/_uuid/generator";
