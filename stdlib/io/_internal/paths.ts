/**
 * `ttunlov:io/_internal/paths`: Internal relative path normalization helpers
 * shared across `ttunlov:io/*`.
 *
 * @module
 * @internal
 */

import { FileSystemPathEscapeError } from "ttunlov:io/errors";

/**
 * Splits a relative path into normalized non-empty segments, resolving `.` and `..`.
 *
 * When `options.throwOnEscape` is `true`, `..` segments that would traverse above
 * the root throw `FileSystemPathEscapeError`. Otherwise, they are clamped at root.
 *
 * @param rawPath Raw slash- or backslash-delimited path string.
 * @param options Normalization behavior configuration.
 * @returns Normalized array of path segments.
 * @throws `FileSystemPathEscapeError` When `options.throwOnEscape` is `true` and the path escapes root.
 */
export function splitRelativePathSegments(
  rawPath: string,
  options: { readonly throwOnEscape: boolean },
): string[] {
  const normalized = rawPath.replaceAll("\\", "/");
  const rawParts = normalized.split("/");
  const segments: string[] = [];

  for (let index = 0; index < rawParts.length; index += 1) {
    const part = rawParts[index];
    if (part === undefined || part.length === 0 || part === ".") {
      continue;
    }
    if (part === "..") {
      if (segments.length === 0) {
        if (options.throwOnEscape) {
          throw new FileSystemPathEscapeError(`Path escapes virtual filesystem root: ${rawPath}`);
        }
        continue;
      }
      segments.pop();
      continue;
    }
    segments.push(part);
  }

  return segments;
}
