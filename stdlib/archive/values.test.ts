/**
 * Unit tests for `ttunlov:archive/values` and `ttunlov:archive/types`.
 */
import type { RandomAccessSource } from "ttunlov:archive/types";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import {
  createBlobRandomAccessSource,
  extractArchiveEntryName,
  isRandomAccessSource,
  normalizeArchivePath,
  readExactAt,
} from "ttunlov:archive/values";
import { assertIsError, assertRejects, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const utf8Decoder = new TextDecoder();
const utf8Encoder = new TextEncoder();

describe("ttunlov:archive/types", () => {
  test("ARCHIVE_ENTRY_KIND exposes canonical discriminants", () => {
    expect(ARCHIVE_ENTRY_KIND.file).toBe("file");
    expect(ARCHIVE_ENTRY_KIND.directory).toBe("directory");
    expect(ARCHIVE_ENTRY_KIND.symlink).toBe("symlink");
  });

  test("ArchiveError preserves message, name, code, path, and cause", () => {
    const rootCause = new Error("disk read failure");
    const archiveError = new ArchiveError("Failed reading entry", {
      code: "ReadFailure",
      path: "assets/logo.png",
      cause: rootCause,
    });
    assertIsError(archiveError, Error);
    assertIsError(archiveError, ArchiveError);
    expect(archiveError.name).toBe("ArchiveError");
    expect(archiveError.message).toBe("Failed reading entry");
    expect(archiveError.code).toBe("ReadFailure");
    expect(archiveError.path).toBe("assets/logo.png");
    expect(archiveError.cause).toBe(rootCause);
  });

  test("ArchiveError defaults optional fields to undefined", () => {
    const archiveError = new ArchiveError("Plain failure");
    expect(archiveError.name).toBe("ArchiveError");
    expect(archiveError.code).toBeUndefined();
    expect(archiveError.path).toBeUndefined();
  });
});

describe("ttunlov:archive/values", () => {
  describe("normalizeArchivePath", () => {
    test("normalizes leading, trailing, duplicate slashes, and dot segments", () => {
      expect(normalizeArchivePath("/assets/./images//logo.png/")).toBe("assets/images/logo.png");
      expect(normalizeArchivePath("readme.txt")).toBe("readme.txt");
      expect(normalizeArchivePath("./nested/file.txt")).toBe("nested/file.txt");
      expect(normalizeArchivePath("///a/b/c///")).toBe("a/b/c");
      expect(normalizeArchivePath("dir/.")).toBe("dir");
    });

    test("returns empty string when allowEmpty is true", () => {
      expect(normalizeArchivePath("", true)).toBe("");
      expect(normalizeArchivePath("/", true)).toBe("");
      expect(normalizeArchivePath("///", true)).toBe("");
      expect(normalizeArchivePath(".", true)).toBe("");
      expect(normalizeArchivePath("././", true)).toBe("");
    });

    test("rejects empty paths when allowEmpty is false", () => {
      for (const rawPath of ["", "/", "///", ".", "././"]) {
        const caughtError = assertThrows(() => normalizeArchivePath(rawPath), ArchiveError);
        assertIsError(caughtError, ArchiveError);
        expect(caughtError.code).toBe("InvalidPath");
        expect(caughtError.path).toBe(rawPath);
      }
    });

    test("rejects backslashes and parent-directory traversal", () => {
      const backslashError = assertThrows(
        () => normalizeArchivePath("assets\\logo.png"),
        ArchiveError,
      );
      assertIsError(backslashError, ArchiveError);
      expect(backslashError.code).toBe("InvalidPath");
      expect(backslashError.path).toBe("assets\\logo.png");

      for (const traversalPath of ["..", "../secret.txt", "a/../b", "a/b/.."]) {
        const traversalError = assertThrows(
          () => normalizeArchivePath(traversalPath),
          ArchiveError,
        );
        assertIsError(traversalError, ArchiveError);
        expect(traversalError.code).toBe("InvalidPath");
        expect(traversalError.path).toBe(traversalPath);
      }
    });

    test("allows segment names containing double dots that are not traversal segments", () => {
      expect(normalizeArchivePath("notes/v1..v2.txt")).toBe("notes/v1..v2.txt");
      expect(normalizeArchivePath("...hidden")).toBe("...hidden");
    });
  });

  describe("extractArchiveEntryName", () => {
    test("returns the final path segment or the whole path when no slash exists", () => {
      expect(extractArchiveEntryName("assets/images/logo.png")).toBe("logo.png");
      expect(extractArchiveEntryName("dir/subdir")).toBe("subdir");
      expect(extractArchiveEntryName("readme.txt")).toBe("readme.txt");
      expect(extractArchiveEntryName("")).toBe("");
    });
  });

  describe("isRandomAccessSource", () => {
    test("identifies valid RandomAccessSource objects", () => {
      const source: RandomAccessSource = {
        byteLength: 4,
        readAt: () => Promise.resolve(0),
      };
      expect(isRandomAccessSource(source)).toBe(true);
    });

    test("rejects Uint8Array, Blob, and ReadableStream", () => {
      expect(isRandomAccessSource(new Uint8Array(0))).toBe(false);
      expect(isRandomAccessSource(new Blob(["abc"]))).toBe(false);
      const stream = new ReadableStream<Uint8Array>({
        start(controller): void {
          controller.close();
        },
      });
      expect(isRandomAccessSource(stream)).toBe(false);
    });
  });

  describe("createBlobRandomAccessSource", () => {
    test("reads ranges lazily and reports byteLength", async () => {
      const source = createBlobRandomAccessSource(new Blob(["hello world"]));
      expect(source.byteLength).toBe(11);

      const target = new Uint8Array(5);
      const bytesRead = await source.readAt(6, target);
      expect(bytesRead).toBe(5);
      expect(utf8Decoder.decode(target)).toBe("world");
    });

    test("clamps reads at end of blob and returns 0 for out-of-range or empty target", async () => {
      const source = createBlobRandomAccessSource(new Blob(["abcdef"]));

      const partialTarget = new Uint8Array(10);
      const partialCount = await source.readAt(4, partialTarget);
      expect(partialCount).toBe(2);
      expect(utf8Decoder.decode(partialTarget.subarray(0, partialCount))).toBe("ef");

      expect(await source.readAt(-1, new Uint8Array(2))).toBe(0);
      expect(await source.readAt(6, new Uint8Array(2))).toBe(0);
      expect(await source.readAt(100, new Uint8Array(2))).toBe(0);
      expect(await source.readAt(0, new Uint8Array(0))).toBe(0);
    });
  });

  describe("readExactAt", () => {
    test("returns empty owned buffer for zero byteLength without calling readAt", async () => {
      let readCalls = 0;
      const source: RandomAccessSource = {
        byteLength: 10,
        readAt(): Promise<number> {
          readCalls += 1;
          return Promise.resolve(0);
        },
      };

      const bytes = await readExactAt(source, 0, 0);
      expect(bytes.byteLength).toBe(0);
      expect(readCalls).toBe(0);
    });

    test("loops across short reads until the requested byte count is filled", async () => {
      const backingBytes = utf8Encoder.encode("0123456789");
      const recordedOffsets: number[] = [];
      const source: RandomAccessSource = {
        byteLength: backingBytes.byteLength,
        // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
        readAt(offset: number, target: Uint8Array): Promise<number> {
          recordedOffsets.push(offset);
          const maximumStep = Math.min(2, target.byteLength, backingBytes.byteLength - offset);
          if (maximumStep <= 0) {
            return Promise.resolve(0);
          }
          target.set(backingBytes.subarray(offset, offset + maximumStep));
          return Promise.resolve(maximumStep);
        },
      };

      const bytes = await readExactAt(source, 2, 5);
      expect(utf8Decoder.decode(bytes)).toBe("23456");
      expect(recordedOffsets).toEqual([2, 4, 6]);
    });

    test("rejects with UnexpectedEOF on premature zero-byte read", async () => {
      const source = createBlobRandomAccessSource(new Blob(["abc"]));
      const caughtError = await assertRejects(() => readExactAt(source, 1, 5), ArchiveError);
      assertIsError(caughtError, ArchiveError);
      expect(caughtError.code).toBe("UnexpectedEOF");
    });

    test("rejects with UnexpectedEOF when readAt returns negative or overflowing count", async () => {
      const negativeSource: RandomAccessSource = {
        byteLength: 8,
        readAt: () => Promise.resolve(-1),
      };
      const negativeError = await assertRejects(
        () => readExactAt(negativeSource, 0, 4),
        ArchiveError,
      );
      assertIsError(negativeError, ArchiveError);
      expect(negativeError.code).toBe("UnexpectedEOF");

      const overflowingSource: RandomAccessSource = {
        byteLength: 8,
        readAt: () => Promise.resolve(5),
      };
      const overflowingError = await assertRejects(
        () => readExactAt(overflowingSource, 0, 4),
        ArchiveError,
      );
      assertIsError(overflowingError, ArchiveError);
      expect(overflowingError.code).toBe("UnexpectedEOF");
    });
  });
});
