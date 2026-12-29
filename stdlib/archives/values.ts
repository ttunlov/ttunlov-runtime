/**
 * `ttunlov:archives/values`: Pure TypeScript archive path normalization,
 * `RandomAccessSource` guards/adapters, and exact range-reading utilities
 * shared across `ttunlov:archives/*` modules.
 */
import type { ArchiveSource, RandomAccessSource } from "ttunlov:archives/types";
import { ArchiveError } from "ttunlov:archives/types";

/**
 * Normalizes a relative slash-separated archive entry path, stripping leading/trailing
 * slashes, collapsing `.` and empty segments, and rejecting backslashes or
 * parent-directory traversal (`..`).
 *
 * @param rawPath Raw entry path to normalize.
 * @param allowEmpty Whether an empty normalized path is permitted (defaults to `false`).
 * @returns Normalized slash-separated path without leading or trailing slashes.
 * @throws `ArchiveError` When `rawPath` contains backslashes, `..`, or normalizes to empty when `allowEmpty` is `false`.
 *
 * @example
 * ```ts
 * import { normalizeArchivePath } from "ttunlov:archives/values";
 *
 * console.log(normalizeArchivePath("/assets/./logo.png/")); // "assets/logo.png"
 * ```
 */
export function normalizeArchivePath(rawPath: string, allowEmpty = false): string {
  if (rawPath.includes("\\")) {
    throw new ArchiveError("Archive paths must use forward slashes ('/')", {
      code: "InvalidPath",
      path: rawPath,
    });
  }
  const trimmed = rawPath.replaceAll(/^\/+|\/+$/gu, "");
  if (trimmed.length === 0) {
    if (allowEmpty) {
      return "";
    }
    throw new ArchiveError("Archive entry path must not be empty", {
      code: "InvalidPath",
      path: rawPath,
    });
  }
  const rawSegments = trimmed.split("/");
  const segments: string[] = [];
  for (let index = 0; index < rawSegments.length; index += 1) {
    const segment = rawSegments[index];
    if (segment === undefined || segment.length === 0 || segment === ".") {
      continue;
    }
    if (segment === "..") {
      throw new ArchiveError("Parent directory traversal ('..') is not allowed", {
        code: "InvalidPath",
        path: rawPath,
      });
    }
    segments.push(segment);
  }
  if (segments.length === 0) {
    if (allowEmpty) {
      return "";
    }
    throw new ArchiveError("Archive entry path must not be empty", {
      code: "InvalidPath",
      path: rawPath,
    });
  }
  return segments.join("/");
}

/**
 * Extracts the final path segment (base name) from a normalized slash-separated
 * archive path.
 *
 * @param normalizedPath Normalized slash-separated archive path.
 * @returns Final path segment, or `normalizedPath` if it contains no `/`.
 *
 * @example
 * ```ts
 * import { extractArchiveEntryName } from "ttunlov:archives/values";
 *
 * console.log(extractArchiveEntryName("assets/images/logo.png")); // "logo.png"
 * ```
 */
export function extractArchiveEntryName(normalizedPath: string): string {
  const slashIndex = normalizedPath.lastIndexOf("/");
  if (slashIndex === -1) {
    return normalizedPath;
  }
  return normalizedPath.slice(slashIndex + 1);
}

/**
 * Type guard reporting whether `source` implements `RandomAccessSource`.
 *
 * @param source Archive source candidate to inspect.
 * @returns `true` if `source` has numeric `byteLength` and a `readAt` method.
 *
 * @example
 * ```ts
 * import { isRandomAccessSource } from "ttunlov:archives/values";
 *
 * console.log(isRandomAccessSource(new Uint8Array(0))); // false
 * ```
 */
export function isRandomAccessSource(source: ArchiveSource): source is RandomAccessSource {
  return (
    typeof source === "object" &&
    source !== null &&
    "readAt" in source &&
    typeof source.readAt === "function" &&
    "byteLength" in source &&
    typeof source.byteLength === "number"
  );
}

/**
 * Adapts a Web `Blob` into a lazy `RandomAccessSource` backed by
 * `Blob.prototype.slice()`.
 *
 * @param blob Source `Blob` or `File`.
 * @returns A `RandomAccessSource` reading byte ranges on demand from `blob`.
 *
 * @example
 * ```ts
 * import { createBlobRandomAccessSource, readExactAt } from "ttunlov:archives/values";
 *
 * const source = createBlobRandomAccessSource(new Blob(["hello world"]));
 * const bytes = await readExactAt(source, 6, 5);
 * console.log(new TextDecoder().decode(bytes)); // "world"
 * ```
 */
export function createBlobRandomAccessSource(blob: Blob): RandomAccessSource {
  return {
    byteLength: blob.size,
    async readAt(offset: number, target: Uint8Array): Promise<number> {
      if (offset < 0 || offset >= blob.size || target.byteLength === 0) {
        return 0;
      }
      const endOffset = Math.min(blob.size, offset + target.byteLength);
      const buffer = await blob.slice(offset, endOffset).arrayBuffer();
      const slice = new Uint8Array(buffer);
      target.set(slice);
      return slice.byteLength;
    },
  };
}

/**
 * Reads exactly `byteLength` bytes starting at `offset` from a
 * `RandomAccessSource`, looping across short reads until the buffer is full.
 *
 * @param source Seekable random-access byte source.
 * @param offset Non-negative starting byte offset.
 * @param byteLength Exact number of bytes to read.
 * @returns Promise resolving to an owned `Uint8Array<ArrayBuffer>` of length `byteLength`.
 * @throws `ArchiveError` When `source` reaches EOF before `byteLength` bytes are read.
 *
 * @example
 * ```ts
 * import { createBlobRandomAccessSource, readExactAt } from "ttunlov:archives/values";
 *
 * const source = createBlobRandomAccessSource(new Blob(["abcdef"]));
 * const chunk = await readExactAt(source, 2, 3);
 * console.log(new TextDecoder().decode(chunk)); // "cde"
 * ```
 */
interface ExactReadState {
  readonly byteLength: number;
  readonly offset: number;
  readonly output: Uint8Array<ArrayBuffer>;
  readonly source: RandomAccessSource;
}

async function readExactRange(state: ExactReadState, bytesRead: number): Promise<void> {
  if (bytesRead >= state.byteLength) {
    return;
  }
  const remaining = state.byteLength - bytesRead;
  const count = await state.source.readAt(
    state.offset + bytesRead,
    state.output.subarray(bytesRead),
  );
  if (count <= 0 || count > remaining) {
    throw new ArchiveError("Unexpected end of archive", {
      code: "UnexpectedEOF",
    });
  }
  await readExactRange(state, bytesRead + count);
}

export async function readExactAt(
  source: RandomAccessSource,
  offset: number,
  byteLength: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (byteLength === 0) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  const output = new Uint8Array(new ArrayBuffer(byteLength));
  await readExactRange({ byteLength, offset, output, source }, 0);
  return output;
}
