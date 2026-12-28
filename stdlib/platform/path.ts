/**
 * `ttunlov:platform/path`: Standard platform directory constants and path manipulation utilities.
 *
 * @module
 */
export {
  APPLICATION_DIRECTORIES,
  DELIMITER,
  NULL_DEVICE_PATH,
  PathError,
  SEPARATOR,
  TEMPORARY_DIRECTORY,
  USER_DIRECTORIES,
} from "ttunlov:platform/_path/snapshot";
export type { ApplicationDirectories, UserDirectories } from "ttunlov:platform/_path/snapshot";
export {
  basename,
  dirname,
  extname,
  format,
  isAbsolute,
  isSubPath,
  join,
  normalize,
  normalizeRelativePath,
  parse,
  relative,
  relativeSegments,
  resolve,
  splitSegments,
} from "ttunlov:platform/_path/operations";
export type { ParsedPath } from "ttunlov:platform/_path/operations";
