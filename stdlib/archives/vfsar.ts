/**
 * `ttunlov:archives/vfsar`: Reads and writes deterministic, 8-byte-aligned
 * VFSAR v1 binary archives from bytes or streams.
 *
 * @module
 */
export type { VFSAREntry, VFSAREntryKind, VFSARInputEntry } from "ttunlov:archives/_vfsar/format";
export { pack, packDirectory, packDirectoryStream, packStream } from "ttunlov:archives/_vfsar/pack";
export { open, unpack, unpackDirectory, VFSARArchive } from "ttunlov:archives/_vfsar/unpack";
