/**
 * `ttunlov:archive/vfsar`: Reads and writes deterministic, 8-byte-aligned
 * VFSAR v1 binary archives from bytes or streams.
 *
 * @module
 */
export type { VFSAREntry, VFSAREntryKind, VFSARInputEntry } from "ttunlov:archive/_vfsar/format";
export { pack, packDirectory, packDirectoryStream, packStream } from "ttunlov:archive/_vfsar/pack";
export { open, unpack, unpackDirectory, VFSARArchive } from "ttunlov:archive/_vfsar/unpack";
