/**
 * Path manipulation, parsing, formatting, and containment helpers for `ttunlov:platform/path`.
 *
 * @module ttunlov:platform/_path/operations
 * @internal
 */
import {
  comparableSegment,
  currentWorkingDirectory,
  isWindowsPath,
  PathError,
  pathSeparator,
} from "ttunlov:platform/_path/snapshot";

/**
 * Structured components produced by `parse()` and accepted by `format()`.
 *
 * @example
 * ```ts
 * import type { ParsedPath } from "ttunlov:platform/path";
 * import { format, parse } from "ttunlov:platform/path";
 *
 * const parsed: ParsedPath = parse("/tmp/archive.tar.gz");
 * console.log(parsed.directory, format(parsed));
 * ```
 */
export interface ParsedPath {
  /** Final path segment including extension. */
  readonly base: string;
  /** Parent directory path, or `""` when no directory component exists. */
  readonly directory: string;
  /** Leading-dot extension such as `".ts"`, or `""` when none is present. */
  readonly extension: string;
  /** Final path segment without its extension. */
  readonly name: string;
  /** Root prefix such as `"/"` or `"C:\\"`, or `""` for relative paths. */
  readonly root: string;
}

function isSeparatorCode(character: string): boolean {
  return character === "/" || (isWindowsPath() && character === "\\");
}

function isDrivePrefix(path: string): boolean {
  if (!isWindowsPath() || path.length < 2 || path[1] !== ":") {
    return false;
  }
  // oxlint-disable-next-line unicorn/prefer-code-point -- ASCII-only charCodeAt lookup
  const code = path.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function splitRoot(path: string): { readonly root: string; readonly rest: string } {
  if (path.length === 0) {
    return { root: "", rest: "" };
  }
  if (isWindowsPath() && isDrivePrefix(path)) {
    const thirdCharacter = path[2];
    if (thirdCharacter !== undefined && isSeparatorCode(thirdCharacter)) {
      return { root: `${path.slice(0, 2)}\\`, rest: path.slice(3) };
    }
    return { root: path.slice(0, 2), rest: path.slice(2) };
  }
  const firstCharacter = path[0];
  if (firstCharacter !== undefined && isSeparatorCode(firstCharacter)) {
    return { root: pathSeparator(), rest: path.slice(1) };
  }
  return { root: "", rest: path };
}

function stripTrailingSeparators(path: string): string {
  const { root } = splitRoot(path);
  let end = path.length;
  while (end > root.length) {
    const previousCharacter = path[end - 1];
    if (previousCharacter === undefined || !isSeparatorCode(previousCharacter)) {
      break;
    }
    end -= 1;
  }
  return path.slice(0, end);
}

function findLastSeparatorIndex(stripped: string, rootLength: number): number {
  let splitIndex = stripped.length - 1;
  while (splitIndex >= rootLength) {
    const character = stripped[splitIndex];
    if (character === undefined || isSeparatorCode(character)) {
      break;
    }
    splitIndex -= 1;
  }
  return splitIndex;
}

/**
 * Returns `true` if `path` is an absolute path for the current platform.
 *
 * @param path Path string to inspect.
 * @returns `true` if absolute, otherwise `false`.
 *
 * @example
 * ```ts
 * import { isAbsolute } from "ttunlov:platform/path";
 *
 * console.log(isAbsolute("/tmp/notes.txt"));
 * console.log(isAbsolute("relative/notes.txt"));
 * ```
 */
export function isAbsolute(path: string): boolean {
  if (path.length === 0) {
    return false;
  }
  if (isWindowsPath()) {
    const firstCharacter = path[0];
    const thirdCharacter = path[2];
    return (
      (firstCharacter !== undefined && isSeparatorCode(firstCharacter)) ||
      (isDrivePrefix(path) && thirdCharacter !== undefined && isSeparatorCode(thirdCharacter))
    );
  }
  return path[0] === "/";
}

/**
 * Normalizes `path`, resolving `"."` and `".."` segments and collapsing repeated separators.
 *
 * @param path Path string to normalize.
 * @returns Normalized path string.
 *
 * @example
 * ```ts
 * import { normalize } from "ttunlov:platform/path";
 *
 * console.log(normalize("assets//images/../icons/./logo.png"));
 * ```
 */
export function normalize(path: string): string {
  if (path.length === 0) {
    return ".";
  }
  const lastCharacter = path.at(-1);
  const hasTrailingSeparator = lastCharacter !== undefined && isSeparatorCode(lastCharacter);
  const { root, rest } = splitRoot(path);
  const isRootAbsolute = root.endsWith("/") || root.endsWith("\\");

  const separator = pathSeparator();
  const resolvedSegments: string[] = [];
  const rawSegments = isWindowsPath() ? rest.split(/[\\/]+/u) : rest.split(/\/+/u);
  for (const segment of rawSegments) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (resolvedSegments.length > 0 && resolvedSegments.at(-1) !== "..") {
        resolvedSegments.pop();
      } else if (!isRootAbsolute) {
        resolvedSegments.push("..");
      }
      continue;
    }
    resolvedSegments.push(segment);
  }

  let output = root + resolvedSegments.join(separator);
  if (output.length === 0) {
    return ".";
  }
  if (hasTrailingSeparator && !output.endsWith(separator)) {
    output += separator;
  }
  return output;
}

/**
 * Normalizes a relative path using forward-slash (`/`) separators, collapsing empty and
 * `"."` segments while rejecting empty inputs, leading separators, and `".."`
 * traversal segments.
 *
 * @param relativePath Relative path string to normalize.
 * @returns Normalized relative slash-delimited path string.
 * @throws `PathError` When `relativePath` is empty, starts with a separator,
 *   contains a `".."` segment, or resolves to no path segments.
 *
 * @example
 * ```ts
 * import { normalizeRelativePath } from "ttunlov:platform/path";
 *
 * console.log(normalizeRelativePath("icons/./logo.png")); // "icons/logo.png"
 * console.log(normalizeRelativePath("assets\\images\\hero.webp")); // "assets/images/hero.webp"
 * ```
 */
export function normalizeRelativePath(relativePath: string): string {
  if (typeof relativePath !== "string" || relativePath.length === 0) {
    throw new PathError("Relative path must be a non-empty string");
  }
  const unifiedPath = relativePath.replaceAll("\\", "/");
  if (unifiedPath.startsWith("/")) {
    throw new PathError("Path must be relative: " + relativePath);
  }
  const rawSegments = unifiedPath.split("/");
  const cleanSegments: string[] = [];
  for (let segmentIndex = 0; segmentIndex < rawSegments.length; segmentIndex += 1) {
    const segment = rawSegments[segmentIndex];
    if (segment === undefined || segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      throw new PathError("Path traversal segment '..' is not allowed: " + relativePath);
    }
    cleanSegments.push(segment);
  }
  if (cleanSegments.length === 0) {
    throw new PathError("Relative path must identify a file: " + relativePath);
  }
  return cleanSegments.join("/");
}

/**
 * Joins path segments with the platform separator and normalizes the result.
 *
 * @param segments Ordered path segments to join.
 * @returns Normalized joined path string, or `"."` when all segments are empty.
 *
 * @example
 * ```ts
 * import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
 *
 * const logsPath = join(APPLICATION_DIRECTORIES.state, "logs");
 * console.log(logsPath);
 * ```
 */
export function join(...segments: readonly string[]): string {
  const nonEmpty: string[] = [];
  for (const segment of segments) {
    if (segment.length > 0) {
      nonEmpty.push(segment);
    }
  }
  if (nonEmpty.length === 0) {
    return ".";
  }
  return normalize(nonEmpty.join(pathSeparator()));
}

/**
 * Resolves a sequence of path segments into an absolute path using the process working directory
 * when no absolute segment is encountered.
 *
 * @supports native
 * @param segments Path segments evaluated from left to right.
 * @returns Normalized absolute path string without a trailing separator (except root).
 *
 * @example
 * ```ts
 * import { resolve } from "ttunlov:platform/path";
 *
 * console.log(resolve("configs", "app.toml"));
 * ```
 */
export function resolve(...segments: readonly string[]): string {
  let resolvedPath = "";
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    if (segment === undefined || segment.length === 0) {
      continue;
    }
    resolvedPath =
      resolvedPath.length === 0 ? segment : `${segment}${pathSeparator()}${resolvedPath}`;
    if (isAbsolute(segment)) {
      break;
    }
  }
  if (!isAbsolute(resolvedPath)) {
    const cwd = currentWorkingDirectory();
    resolvedPath = resolvedPath.length === 0 ? cwd : `${cwd}${pathSeparator()}${resolvedPath}`;
  }
  return stripTrailingSeparators(normalize(resolvedPath));
}

/**
 * Computes the relative path from `from` to `to`.
 *
 * @param from Starting directory path.
 * @param to Destination path.
 * @returns Relative path from `from` to `to`, or `""` when both resolve to the same location.
 * @supports native
 *
 * @example
 * ```ts
 * import { relative } from "ttunlov:platform/path";
 *
 * console.log(relative("/srv/app", "/srv/app/logs/output.log"));
 * ```
 */
export function relative(from: string, to: string): string {
  const resolvedFrom = resolve(from);
  const resolvedTo = resolve(to);
  if (resolvedFrom === resolvedTo) {
    return "";
  }

  const fromParts = splitRoot(resolvedFrom);
  const toParts = splitRoot(resolvedTo);
  if (fromParts.root.toLowerCase() !== toParts.root.toLowerCase()) {
    return resolvedTo;
  }

  const separator = pathSeparator();
  const fromSegments = fromParts.rest.length === 0 ? [] : fromParts.rest.split(separator);
  const toSegments = toParts.rest.length === 0 ? [] : toParts.rest.split(separator);

  let commonCount = 0;
  const minLength = Math.min(fromSegments.length, toSegments.length);
  while (commonCount < minLength) {
    const fromSegment = fromSegments[commonCount];
    const toSegment = toSegments[commonCount];
    if (
      fromSegment === undefined ||
      toSegment === undefined ||
      comparableSegment(fromSegment) !== comparableSegment(toSegment)
    ) {
      break;
    }
    commonCount += 1;
  }

  const upwardSegments: string[] = [];
  for (let index = commonCount; index < fromSegments.length; index += 1) {
    upwardSegments.push("..");
  }
  const downwardSegments = toSegments.slice(commonCount);
  return [...upwardSegments, ...downwardSegments].join(separator);
}

/**
 * Returns the parent directory portion of `path`.
 *
 * @param path Path string to inspect.
 * @returns Parent directory path, or `"."` when `path` has no directory component.
 *
 * @example
 * ```ts
 * import { dirname } from "ttunlov:platform/path";
 *
 * console.log(dirname("/tmp/logs/app.log"));
 * ```
 */
export function dirname(path: string): string {
  if (path.length === 0) {
    return ".";
  }
  const stripped = stripTrailingSeparators(path);
  const { root } = splitRoot(stripped);
  if (stripped === root) {
    return root.length === 0 ? "." : root;
  }
  const splitIndex = findLastSeparatorIndex(stripped, root.length);
  if (splitIndex < root.length) {
    return root.length === 0 ? "." : root;
  }
  return stripTrailingSeparators(stripped.slice(0, splitIndex + 1));
}

/**
 * Returns the final path segment of `path`, optionally stripping a trailing `suffix`.
 *
 * @param path Path string to inspect.
 * @param suffix Optional trailing suffix to strip when matched.
 * @returns Final path segment string.
 *
 * @example
 * ```ts
 * import { basename } from "ttunlov:platform/path";
 *
 * console.log(basename("/tmp/logs/app.log", ".log"));
 * ```
 */
export function basename(path: string, suffix?: string): string {
  if (path.length === 0) {
    return "";
  }
  const stripped = stripTrailingSeparators(path);
  const { root } = splitRoot(stripped);
  if (stripped === root) {
    return "";
  }
  const splitIndex = findLastSeparatorIndex(stripped, root.length);
  const startIndex = splitIndex < root.length ? root.length : splitIndex + 1;
  const segment = stripped.slice(startIndex);
  if (suffix !== undefined && suffix.length > 0 && segment.endsWith(suffix)) {
    return segment.slice(0, segment.length - suffix.length);
  }
  return segment;
}

/**
 * Returns the extension of `path` including its leading dot, or `""` if none exists.
 *
 * @param path Path string to inspect.
 * @returns Extension string such as `".ts"`, or `""`.
 *
 * @example
 * ```ts
 * import { extname } from "ttunlov:platform/path";
 *
 * console.log(extname("README.md"));
 * ```
 */
export function extname(path: string): string {
  const base = basename(path);
  const dotIndex = base.lastIndexOf(".");
  if (dotIndex <= 0) {
    return "";
  }
  return base.slice(dotIndex);
}

/**
 * Splits `path` into its `root`, `directory`, `base`, `name`, and `extension` components.
 *
 * @param path Path string to parse.
 * @returns Structured `ParsedPath` object.
 *
 * @example
 * ```ts
 * import { parse } from "ttunlov:platform/path";
 *
 * const parts = parse("/tmp/notes.txt");
 * console.log(parts.name, parts.extension);
 * ```
 */
export function parse(path: string): ParsedPath {
  if (path.length === 0) {
    return { root: "", directory: "", base: "", name: "", extension: "" };
  }
  const { root } = splitRoot(path);
  const base = basename(path);
  const extension = extname(base);
  const name = extension.length > 0 ? base.slice(0, base.length - extension.length) : base;
  const parentDirectory = dirname(path);
  const hasExplicitCurrentPrefix =
    path.startsWith("./") || (isWindowsPath() && path.startsWith(".\\"));
  const directory =
    base.length === 0
      ? root
      : parentDirectory === "." && !hasExplicitCurrentPrefix
        ? ""
        : parentDirectory;
  return { root, directory, base, name, extension };
}

/**
 * Serializes a partial `ParsedPath` object back into a path string.
 *
 * @param pathObject Path components to combine.
 * @returns Formatted path string.
 *
 * @example
 * ```ts
 * import { format } from "ttunlov:platform/path";
 *
 * console.log(format({ directory: "/tmp", name: "notes", extension: ".txt" }));
 * ```
 */
export function format(pathObject: Partial<ParsedPath>): string {
  const directory = pathObject.directory ?? pathObject.root ?? "";
  const base = pathObject.base ?? `${pathObject.name ?? ""}${pathObject.extension ?? ""}`;
  if (directory.length === 0) {
    return base;
  }
  if (base.length === 0) {
    return directory;
  }
  const lastDirectoryCharacter = directory.at(-1);
  if (lastDirectoryCharacter !== undefined && isSeparatorCode(lastDirectoryCharacter)) {
    return `${directory}${base}`;
  }
  return `${directory}${pathSeparator()}${base}`;
}

/**
 * Splits `path` into its normalized non-empty path segments, excluding any root prefix.
 *
 * @param path Path string to split.
 * @returns Normalized array of path segments.
 *
 * @example
 * ```ts
 * import { splitSegments } from "ttunlov:platform/path";
 *
 * console.log(splitSegments("/var/app//assets/../icons/logo.png"));
 * ```
 */
export function splitSegments(path: string): readonly string[] {
  const { rest } = splitRoot(normalize(path));
  if (rest.length === 0 || rest === ".") {
    return [];
  }
  return rest.split(/[\\/]+/u).filter((segment) => segment.length > 0 && segment !== ".");
}

/**
 * Returns the relative path segments from `parentPath` to `childPath` when `childPath`
 * is equal to or contained within `parentPath`, or `null` when `childPath` lies outside it.
 *
 * @param parentPath Base directory path.
 * @param childPath Candidate descendant path.
 * @returns Array of relative segments, or `null` if `childPath` is not within `parentPath`.
 *
 * @example
 * ```ts
 * import { relativeSegments } from "ttunlov:platform/path";
 *
 * console.log(relativeSegments("/srv/app", "/srv/app/assets/logo.png"));
 * console.log(relativeSegments("/srv/app", "/etc/passwd"));
 * ```
 */
export function relativeSegments(parentPath: string, childPath: string): readonly string[] | null {
  const normalizedParent = normalize(parentPath);
  const normalizedChild = normalize(childPath);
  const parentRoot = splitRoot(normalizedParent).root;
  const childRoot = splitRoot(normalizedChild).root;
  const comparableParentRoot = comparableSegment(parentRoot);
  const comparableChildRoot = comparableSegment(childRoot);
  if (comparableParentRoot !== comparableChildRoot) {
    return null;
  }
  const parentParts = splitSegments(normalizedParent);
  const childParts = splitSegments(normalizedChild);
  if (childParts.length < parentParts.length) {
    return null;
  }
  for (let index = 0; index < parentParts.length; index += 1) {
    const parentSegment = parentParts[index];
    const childSegment = childParts[index];
    if (
      parentSegment === undefined ||
      childSegment === undefined ||
      comparableSegment(parentSegment) !== comparableSegment(childSegment)
    ) {
      return null;
    }
  }
  return childParts.slice(parentParts.length);
}

/**
 * Reports whether `childPath` is equal to or contained within `parentPath`.
 *
 * @param parentPath Base directory path.
 * @param childPath Candidate descendant path.
 * @returns `true` if `childPath` is within `parentPath`, otherwise `false`.
 *
 * @example
 * ```ts
 * import { isSubPath } from "ttunlov:platform/path";
 *
 * console.log(isSubPath("/srv/app", "/srv/app/assets/logo.png"));
 * console.log(isSubPath("/srv/app", "/srv/app-other/logo.png"));
 * ```
 */
export function isSubPath(parentPath: string, childPath: string): boolean {
  return relativeSegments(parentPath, childPath) !== null;
}
