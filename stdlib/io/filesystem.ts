/**
 * `ttunlov:io/filesystem`: Provides flat asynchronous host filesystem operations,
 * disposable file handles, and filesystem watching.
 *
 * @module
 */
export type { GlobOptions } from "ttunlov:io/_filesystem/glob";
export { glob } from "ttunlov:io/_filesystem/glob";
export type { FileHandle, FileMetadata, OpenFileOptions } from "ttunlov:io/_filesystem/handle";
export {
  copyFile,
  createDirectory,
  createSymbolicLink,
  createTemporaryDirectory,
  createTemporaryFile,
  ensureDirectory,
  exists,
  getPermissions,
  linkStat,
  openFile,
  openReadStream,
  readBytes,
  readDirectory,
  readSymbolicLink,
  readText,
  realPath,
  remove,
  rename,
  setPermissions,
  stat,
  walkDirectory,
  writeBytes,
  writeText,
} from "ttunlov:io/_filesystem/operations";
export type {
  TemporaryDirectory,
  TemporaryDirectoryOptions,
  TemporaryFile,
  TemporaryFileOptions,
} from "ttunlov:io/_filesystem/temporary";
export type { WalkDirectoryOptions } from "ttunlov:io/_filesystem/walk";
export { FILE_SYSTEM_EVENT_KIND, watch } from "ttunlov:io/_filesystem/watch";
export type {
  FileSystemEvent,
  FileSystemEventKind,
  FileSystemWatchHandler,
  WatchOptions,
} from "ttunlov:io/_filesystem/watch";
