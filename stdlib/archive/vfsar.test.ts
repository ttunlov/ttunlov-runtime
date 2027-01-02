/**
 * Unit tests for `ttunlov:archive/vfsar`.
 */
import type { ArchiveInputEntry, RandomAccessSource } from "ttunlov:archive/types";
import type { VFSARInputEntry } from "ttunlov:archive/vfsar";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import {
  open,
  pack,
  packDirectory,
  packDirectoryStream,
  packStream,
  unpack,
  unpackDirectory,
} from "ttunlov:archive/vfsar";
import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  createTemporaryDirectory,
  ensureDirectory,
  exists,
  readText,
  writeText,
} from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { assertIsError, assertRejects, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

async function collectUnpackedEntries(source: Parameters<typeof unpack>[0]): Promise<string[]> {
  const collected: string[] = [];
  const iterator = unpack(source)[Symbol.asyncIterator]();
  const consumeNext = async (): Promise<void> => {
    const step = await iterator.next();
    if (step.done === true) {
      return;
    }
    const entry = step.value;
    if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
      collected.push(`${entry.path}:${await entry.text()}`);
    } else {
      collected.push(`${entry.path}:dir`);
    }
    await consumeNext();
  };
  await consumeNext();
  return collected;
}

function createByteStream(chunks: readonly Readonly<Uint8Array>[]): ReadableStream<Uint8Array> {
  let chunkIndex = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller): void {
      const nextChunk = chunks[chunkIndex];
      if (nextChunk === undefined) {
        controller.close();
        return;
      }
      chunkIndex += 1;
      controller.enqueue(nextChunk);
    },
  });
}

function createChunkedStream(
  bytes: Readonly<Uint8Array>,
  chunkSize: number,
): ReadableStream<Uint8Array> {
  let cursor = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller): void {
      if (cursor >= bytes.byteLength) {
        controller.close();
        return;
      }
      const endOffset = Math.min(cursor + chunkSize, bytes.byteLength);
      controller.enqueue(bytes.subarray(cursor, endOffset));
      cursor = endOffset;
    },
  });
}

function createAsyncEntryIterable(
  entries: readonly VFSARInputEntry[],
): AsyncIterable<VFSARInputEntry> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<VFSARInputEntry> {
      let index = 0;
      return {
        next(): Promise<IteratorResult<VFSARInputEntry>> {
          const entry = entries[index];
          if (entry === undefined) {
            return Promise.resolve({ done: true, value: undefined });
          }
          index += 1;
          return Promise.resolve({ done: false, value: entry });
        },
      };
    },
  };
}

function createCountingRandomAccessSource(bytes: Readonly<Uint8Array>): {
  readonly source: RandomAccessSource;
  readonly readCount: () => number;
} {
  let reads = 0;
  return {
    readCount: () => reads,
    source: {
      byteLength: bytes.byteLength,
      // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- fills caller-supplied buffer in place
      readAt(offset: number, target: Uint8Array): Promise<number> {
        reads += 1;
        if (offset < 0 || offset >= bytes.byteLength || target.byteLength === 0) {
          return Promise.resolve(0);
        }
        const slice = bytes.subarray(offset, offset + target.byteLength);
        target.set(slice);
        return Promise.resolve(slice.byteLength);
      },
    },
  };
}

describe("ttunlov:archive/vfsar", () => {
  describe("pack and open round-trips", () => {
    test("packs deterministically in sorted UTF-8 path order with 8-byte aligned payloads", async () => {
      const lastTextEntry: VFSARInputEntry = {
        path: "z.txt",
        kind: ARCHIVE_ENTRY_KIND.file,
        content: "last",
      };
      const assetsDirectoryEntry: VFSARInputEntry = {
        path: "assets",
        kind: ARCHIVE_ENTRY_KIND.directory,
      };
      const helloEntry: VFSARInputEntry = {
        path: "assets/hello.txt",
        kind: ARCHIVE_ENTRY_KIND.file,
        content: "hi",
      };
      const binaryEntry: VFSARInputEntry = {
        path: "/assets/./bin.dat/",
        kind: ARCHIVE_ENTRY_KIND.file,
        content: new Uint8Array([1, 2, 3]),
      };
      const entriesA: readonly VFSARInputEntry[] = [
        lastTextEntry,
        assetsDirectoryEntry,
        helloEntry,
        binaryEntry,
      ];
      const entriesB: readonly VFSARInputEntry[] = [
        helloEntry,
        binaryEntry,
        lastTextEntry,
        assetsDirectoryEntry,
      ];

      const archiveBytesA = await pack(entriesA);
      const archiveBytesB = await pack(entriesB);
      expect(archiveBytesA).toEqual(archiveBytesB);
      expect(archiveBytesA.byteLength % 8).toBe(0);

      const archive = await open(archiveBytesA);
      expect(archive.entryCount).toBe(4);
      expect(archive.has("assets")).toBe(true);
      expect(archive.has("/assets/hello.txt")).toBe(true);
      expect(archive.has("missing.txt")).toBe(false);
      expect(archive.get("")).toBeUndefined();
      expect(archive.get("/")).toBeUndefined();

      const allPaths = Array.from(archive).map((entry) => entry.path);
      expect(allPaths).toEqual(["assets", "assets/bin.dat", "assets/hello.txt", "z.txt"]);

      for (const entry of archive.entries()) {
        if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
          expect(entry.payloadOffset % 8).toBe(0);
        } else {
          expect(entry.payloadOffset).toBe(0);
          expect(entry.sizeBytes).toBe(0);
        }
      }

      expect(await archive.readText("assets/hello.txt")).toBe("hi");
      expect(await archive.readBytes("assets/bin.dat")).toEqual(new Uint8Array([1, 2, 3]));
      expect(await archive.readText("z.txt")).toBe("last");

      const streamedBytes = await readStreamBytes(archive.openReadStream("assets/hello.txt"));
      expect(utf8Decoder.decode(streamedBytes)).toBe("hi");
    });

    test("supports empty archive bytes and empty entry lists", async () => {
      const emptyFromUint8 = await open(new Uint8Array(0));
      expect(emptyFromUint8.entryCount).toBe(0);
      expect(Array.from(emptyFromUint8)).toEqual([]);

      const emptyFromBlob = await open(new Blob([]));
      expect(emptyFromBlob.entryCount).toBe(0);

      const packedEmpty = await pack([]);
      const openedEmpty = await open(packedEmpty);
      expect(openedEmpty.entryCount).toBe(0);
    });

    test("readDirectory lists only direct children of root and nested directories", async () => {
      const archiveBytes = await pack([
        { path: "root.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "root" },
        { path: "docs", kind: ARCHIVE_ENTRY_KIND.directory },
        { path: "docs/guide.md", kind: ARCHIVE_ENTRY_KIND.file, content: "guide" },
        { path: "docs/api", kind: ARCHIVE_ENTRY_KIND.directory },
        { path: "docs/api/index.md", kind: ARCHIVE_ENTRY_KIND.file, content: "index" },
      ]);

      const archive = await open(archiveBytes);
      expect(Array.from(archive.readDirectory()).map((entry) => entry.path)).toEqual([
        "docs",
        "root.txt",
      ]);
      expect(Array.from(archive.readDirectory("docs/")).map((entry) => entry.path)).toEqual([
        "docs/api",
        "docs/guide.md",
      ]);
      expect(Array.from(archive.readDirectory("docs/api")).map((entry) => entry.path)).toEqual([
        "docs/api/index.md",
      ]);
      expect(Array.from(archive.readDirectory("nonexistent"))).toEqual([]);
    });

    test("accepts async iterables and stream-backed file entries in pack()", async () => {
      const entries: readonly VFSARInputEntry[] = [
        {
          path: "streamed.txt",
          kind: ARCHIVE_ENTRY_KIND.file,
          content: createByteStream([utf8Encoder.encode("part-1-"), utf8Encoder.encode("part-2")]),
        },
        {
          path: "unicode/café.txt",
          kind: ARCHIVE_ENTRY_KIND.file,
          content: "café ☕",
        },
      ];

      const archiveBytes = await pack(createAsyncEntryIterable(entries));
      const archive = await open(archiveBytes);
      expect(await archive.readText("streamed.txt")).toBe("part-1-part-2");
      expect(await archive.readText("unicode/café.txt")).toBe("café ☕");
    });

    test("opens archives via Blob, RandomAccessSource, and ReadableStream", async () => {
      const payload = new Uint8Array(70_000);
      for (let index = 0; index < payload.byteLength; index += 1) {
        payload[index] = index % 251;
      }
      const archiveBytes = await pack([
        { path: "small.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "ok" },
        { path: "large.bin", kind: ARCHIVE_ENTRY_KIND.file, content: payload },
      ]);

      const blobArchive = await open(new Blob([archiveBytes]));
      expect(await blobArchive.readText("small.txt")).toBe("ok");
      const blobLargeBytes = await readStreamBytes(blobArchive.openReadStream("large.bin"));
      expect(blobLargeBytes).toEqual(payload);

      const counting = createCountingRandomAccessSource(archiveBytes);
      const randomAccessArchive = await open(counting.source);
      const readsAfterOpen = counting.readCount();
      expect(readsAfterOpen).toBeGreaterThan(0);
      expect(await randomAccessArchive.readText("small.txt")).toBe("ok");
      expect(counting.readCount()).toBeGreaterThan(readsAfterOpen);

      const streamArchive = await open(createChunkedStream(archiveBytes, 1024));
      expect(await streamArchive.readText("small.txt")).toBe("ok");
      expect(await streamArchive.readBytes("large.bin")).toEqual(payload);
    });

    test("rejects directory reads and missing entries with typed ArchiveError codes", async () => {
      const archiveBytes = await pack([{ path: "folder", kind: ARCHIVE_ENTRY_KIND.directory }]);
      const archive = await open(archiveBytes);

      const notFoundBytes = await assertRejects(() => archive.readBytes("missing"), ArchiveError);
      assertIsError(notFoundBytes, ArchiveError);
      expect(notFoundBytes.code).toBe("NotFound");

      const notFoundText = await assertRejects(() => archive.readText("missing"), ArchiveError);
      assertIsError(notFoundText, ArchiveError);
      expect(notFoundText.code).toBe("NotFound");

      const notFoundStream = assertThrows(() => archive.openReadStream("missing"), ArchiveError);
      assertIsError(notFoundStream, ArchiveError);
      expect(notFoundStream.code).toBe("NotFound");

      const directoryBytesError = await assertRejects(
        () => archive.readBytes("folder"),
        ArchiveError,
      );
      assertIsError(directoryBytesError, ArchiveError);
      expect(directoryBytesError.code).toBe("TypeMismatch");

      const directoryTextError = await assertRejects(
        () => archive.readText("folder"),
        ArchiveError,
      );
      assertIsError(directoryTextError, ArchiveError);
      expect(directoryTextError.code).toBe("TypeMismatch");

      const directoryStreamError = assertThrows(
        () => archive.openReadStream("folder"),
        ArchiveError,
      );
      assertIsError(directoryStreamError, ArchiveError);
      expect(directoryStreamError.code).toBe("TypeMismatch");
    });

    test("pack rejects duplicate paths, invalid paths, and unsupported entry kinds", async () => {
      const duplicateError = await assertRejects(
        () =>
          pack([
            { path: "a/b.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "1" },
            { path: "/a/./b.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "2" },
          ]),
        ArchiveError,
      );
      assertIsError(duplicateError, ArchiveError);
      expect(duplicateError.code).toBe("DuplicatePath");

      const invalidPathError = await assertRejects(
        () => pack([{ path: "../escape.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "x" }]),
        ArchiveError,
      );
      assertIsError(invalidPathError, ArchiveError);
      expect(invalidPathError.code).toBe("InvalidPath");

      const symlinkInput: ArchiveInputEntry = {
        path: "link",
        kind: ARCHIVE_ENTRY_KIND.symlink,
        target: "target.txt",
      };
      const unsupportedKindError = await assertRejects(
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
        () => pack([symlinkInput as unknown as VFSARInputEntry]),
        ArchiveError,
      );
      assertIsError(unsupportedKindError, ArchiveError);
      expect(unsupportedKindError.code).toBe("UnsupportedEntryKind");
    });
  });

  describe("packStream", () => {
    test("streams hinted file payloads without buffering and matches pack() byte-for-byte", async () => {
      const textContent = "hello streaming vfsar!";
      const expectedBytes = await pack([
        { path: "a", kind: ARCHIVE_ENTRY_KIND.directory },
        { path: "a/stream.txt", kind: ARCHIVE_ENTRY_KIND.file, content: textContent },
        { path: "b.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "second" },
      ]);

      const encodedContent = utf8Encoder.encode(textContent);
      const streamedBytes = await readStreamBytes(
        packStream([
          { path: "a", kind: ARCHIVE_ENTRY_KIND.directory },
          {
            path: "a/stream.txt",
            kind: ARCHIVE_ENTRY_KIND.file,
            content: createChunkedStream(encodedContent, 5),
            sizeBytes: encodedContent.byteLength,
          },
          { path: "b.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "second" },
        ]),
      );

      expect(streamedBytes).toEqual(expectedBytes);
    });

    test("errors stream when sizeBytes hint is invalid or mismatches emitted byte count", async () => {
      const invalidSizeError = await assertRejects(
        () =>
          readStreamBytes(
            packStream([
              {
                path: "bad.bin",
                kind: ARCHIVE_ENTRY_KIND.file,
                content: createByteStream([]),
                sizeBytes: -1,
              },
            ]),
          ),
        ArchiveError,
      );
      assertIsError(invalidSizeError, ArchiveError);
      expect(invalidSizeError.code).toBe("InvalidSize");

      const tooLongError = await assertRejects(
        () =>
          readStreamBytes(
            packStream([
              {
                path: "long.bin",
                kind: ARCHIVE_ENTRY_KIND.file,
                content: createByteStream([new Uint8Array([1, 2, 3, 4])]),
                sizeBytes: 2,
              },
            ]),
          ),
        ArchiveError,
      );
      assertIsError(tooLongError, ArchiveError);
      expect(tooLongError.code).toBe("SizeMismatch");

      const tooShortError = await assertRejects(
        () =>
          readStreamBytes(
            packStream([
              {
                path: "short.bin",
                kind: ARCHIVE_ENTRY_KIND.file,
                content: createByteStream([new Uint8Array([1, 2])]),
                sizeBytes: 5,
              },
            ]),
          ),
        ArchiveError,
      );
      assertIsError(tooShortError, ArchiveError);
      expect(tooShortError.code).toBe("SizeMismatch");
    });
  });

  describe("unpack", () => {
    test("unpacks sequentially from Uint8Array, Blob, and RandomAccessSource", async () => {
      const archiveBytes = await pack([
        { path: "dir", kind: ARCHIVE_ENTRY_KIND.directory },
        { path: "dir/one.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "one" },
        { path: "two.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "two" },
      ]);

      const results = await Promise.all(
        [
          archiveBytes,
          new Blob([archiveBytes]),
          createCountingRandomAccessSource(archiveBytes).source,
        ].map((source) => collectUnpackedEntries(source)),
      );
      for (const collected of results) {
        expect(collected).toEqual(["dir:dir", "dir/one.txt:one", "two.txt:two"]);
      }
    });

    test("streams unpack, auto-skips unconsumed entries, and rejects double consumption", async () => {
      const archiveBytes = await pack([
        { path: "a-skip.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "skip-this-payload" },
        { path: "b-dir", kind: ARCHIVE_ENTRY_KIND.directory },
        { path: "c-read.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "read-this-payload" },
      ]);

      const iterator = unpack(createChunkedStream(archiveBytes, 7));

      const firstStep = await iterator.next();
      if (firstStep.done === true) {
        throw new Error("Expected first archive entry");
      }
      expect(firstStep.value.path).toBe("a-skip.txt");

      const secondStep = await iterator.next();
      if (secondStep.done === true) {
        throw new Error("Expected second archive entry");
      }
      expect(secondStep.value.path).toBe("b-dir");
      expect(secondStep.value.kind).toBe(ARCHIVE_ENTRY_KIND.directory);

      const thirdStep = await iterator.next();
      if (thirdStep.done === true) {
        throw new Error("Expected third archive entry");
      }
      expect(thirdStep.value.path).toBe("c-read.txt");
      expect(await thirdStep.value.text()).toBe("read-this-payload");

      const doubleConsumeError = await assertRejects(() => thirdStep.value.bytes(), ArchiveError);
      assertIsError(doubleConsumeError, ArchiveError);
      expect(doubleConsumeError.code).toBe("AlreadyConsumed");

      const doneStep = await iterator.next();
      expect(doneStep.done).toBe(true);
    });

    test("handles empty stream unpack and early return()", async () => {
      const emptyEntries: string[] = [];
      for await (const entry of unpack(createByteStream([]))) {
        emptyEntries.push(entry.path);
      }
      expect(emptyEntries).toEqual([]);

      const archiveBytes = await pack([
        { path: "one.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "1" },
        { path: "two.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "2" },
      ]);
      const iterator = unpack(createChunkedStream(archiveBytes, 8));
      const first = await iterator.next();
      expect(first.done).toBe(false);
      if (iterator.return !== undefined) {
        const returned = await iterator.return();
        expect(returned.done).toBe(true);
      }
      const afterReturn = await iterator.next();
      expect(afterReturn.done).toBe(true);
    });

    test("rejects malformed archives and truncated streams", async () => {
      const shortHeaderError = await assertRejects(
        () => open(new Uint8Array([0x56, 0x46, 0x53])),
        ArchiveError,
      );
      assertIsError(shortHeaderError, ArchiveError);
      expect(shortHeaderError.code).toBe("InvalidArchive");

      const badMagic = new Uint8Array(32);
      const badMagicError = await assertRejects(() => open(badMagic), ArchiveError);
      assertIsError(badMagicError, ArchiveError);
      expect(badMagicError.code).toBe("InvalidArchive");

      const archiveBytes = await pack([
        { path: "file.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "01234567" },
      ]);
      const truncatedBytes = archiveBytes.subarray(0, archiveBytes.byteLength - 4);
      const truncatedOpenError = await assertRejects(() => open(truncatedBytes), ArchiveError);
      assertIsError(truncatedOpenError, ArchiveError);
      expect(truncatedOpenError.code).toBe("InvalidArchive");

      const truncatedStreamError = await assertRejects(async () => {
        for await (const entry of unpack(createChunkedStream(truncatedBytes, 16))) {
          if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
            await entry.bytes();
          }
        }
      }, ArchiveError);
      assertIsError(truncatedStreamError, ArchiveError);
      expect(truncatedStreamError.code).toBe("UnexpectedEOF");

      const negativeLengthSource: RandomAccessSource = {
        byteLength: -5,
        readAt: () => Promise.resolve(0),
      };
      const invalidSourceError = await assertRejects(
        () => open(negativeLengthSource),
        ArchiveError,
      );
      assertIsError(invalidSourceError, ArchiveError);
      expect(invalidSourceError.code).toBe("InvalidArchive");
    });

    test("rejects out-of-order payload offsets during streaming unpack", async () => {
      const archiveBytes = await pack([
        { path: "first.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "01234567" },
        { path: "second.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "abcdefgh" },
      ]);
      const mutated = archiveBytes.slice();
      const view = new DataView(mutated.buffer);
      const stringTableOffset = Number(view.getBigUint64(16, true));
      const stringTableLength = Number(view.getBigUint64(24, true));
      const indexOffset = Math.ceil((stringTableOffset + stringTableLength) / 8) * 8;
      const firstPayloadOffset = view.getBigUint64(indexOffset + 24, true);
      const secondPayloadOffset = view.getBigUint64(indexOffset + 40 + 24, true);
      view.setBigUint64(indexOffset + 24, secondPayloadOffset, true);
      view.setBigUint64(indexOffset + 40 + 24, firstPayloadOffset, true);

      const outOfOrderError = await assertRejects(async () => {
        for await (const entry of unpack(createChunkedStream(mutated, 16))) {
          if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
            await entry.bytes();
          }
        }
      }, ArchiveError);
      assertIsError(outOfOrderError, ArchiveError);
      expect(outOfOrderError.code).toBe("OutOfOrderPayload");
    });
  });

  describe("packDirectory, packDirectoryStream, and unpackDirectory", () => {
    test("packs and unpacks a directory tree identically via buffered and streaming APIs", async () => {
      await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-vfsar-dir-" });
      const sourceDirectory = join(sandbox.path, "src");
      const outputDirectory = join(sandbox.path, "out");
      await Promise.all([
        ensureDirectory(join(sourceDirectory, "nested")),
        ensureDirectory(join(sourceDirectory, "skipped")),
      ]);
      await Promise.all([
        writeText(join(sourceDirectory, "hello.txt"), "hello world"),
        writeText(join(sourceDirectory, "nested", "data.json"), '{"ok":true}'),
        writeText(join(sourceDirectory, "skipped", "secret.txt"), "skip"),
      ]);

      const packOptions = {
        shouldDescend: (entry: { readonly name: string }) => entry.name !== "skipped",
        filter: (relativePath: string) => relativePath !== "skipped",
      };
      const bufferedBytes = await packDirectory(sourceDirectory, packOptions);
      const streamedBytes = await readStreamBytes(
        packDirectoryStream(sourceDirectory, packOptions),
      );
      expect(streamedBytes).toEqual(bufferedBytes);

      await unpackDirectory(bufferedBytes, outputDirectory);
      expect(await readText(join(outputDirectory, "hello.txt"))).toBe("hello world");
      expect(await readText(join(outputDirectory, "nested", "data.json"))).toBe('{"ok":true}');
      expect(await exists(join(outputDirectory, "skipped", "secret.txt"))).toBe(false);

      // Default overwrite: false rejects existing files; overwrite: true succeeds.
      const collisionError = await assertRejects(
        () => unpackDirectory(bufferedBytes, outputDirectory),
        ArchiveError,
      );
      assertIsError(collisionError, ArchiveError);
      expect(collisionError.code).toBe("AlreadyExists");

      await writeText(join(outputDirectory, "hello.txt"), "stale");
      await unpackDirectory(bufferedBytes, outputDirectory, { overwrite: true });
      expect(await readText(join(outputDirectory, "hello.txt"))).toBe("hello world");
    });
  });
});
