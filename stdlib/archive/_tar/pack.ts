/**
 * Buffered and streaming packers for POSIX USTAR/PAX TAR archives.
 *
 * @module ttunlov:archive/_tar/pack
 * @internal
 */
import type { TarInputEntry } from "ttunlov:archive/_tar/format";
import type { PackDirectoryOptions } from "ttunlov:archive/types";
import {
  collectDirectoryBufferedEntries,
  collectDirectoryStreamEntries,
} from "ttunlov:archive/_directory";
import {
  computePaddingBytes,
  encodeTarEntryHeaders,
  TAR_DEFAULT_DIRECTORY_MODE,
  TAR_DEFAULT_FILE_MODE,
  TAR_DEFAULT_SYMLINK_MODE,
  TAR_END_MARKER_BYTES,
  TAR_TYPEFLAG_DIRECTORY,
  TAR_TYPEFLAG_FILE,
  TAR_TYPEFLAG_SYMLINK,
} from "ttunlov:archive/_tar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import { normalizeArchivePath } from "ttunlov:archive/values";
import { concatBytes, readStreamBytes } from "ttunlov:bytes/buffer";
import { encodeText as encodeUTF8Text } from "ttunlov:encoding/utf8";

type TarEntryIterator = Iterator<TarInputEntry> | AsyncIterator<TarInputEntry>;

function isUint8Array(value: unknown): value is Readonly<Uint8Array> {
  return value instanceof Uint8Array;
}

function getEntryIterator(
  entries: Readonly<Iterable<TarInputEntry>> | Readonly<AsyncIterable<TarInputEntry>>,
): TarEntryIterator {
  if (Symbol.asyncIterator in entries) {
    return entries[Symbol.asyncIterator]();
  }
  return entries[Symbol.iterator]();
}

function resolveMtimeSeconds(mtime: Date | undefined): number {
  if (mtime === undefined) {
    return 0;
  }
  const milliseconds = mtime.getTime();
  if (!Number.isFinite(milliseconds)) {
    throw new ArchiveError("TAR entry mtime must be a valid Date", { code: "InvalidArchive" });
  }
  return milliseconds / 1000;
}

async function emitStreamPayload(
  stream: ReadableStream<Uint8Array>,
  expectedBytes: number,
  entryPath: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
): Promise<void> {
  const reader = stream.getReader();
  let writtenBytes = 0;

  async function pumpNext(): Promise<void> {
    const step = await reader.read();
    if (step.done) {
      return;
    }
    const chunk = step.value;
    if (chunk.byteLength > 0) {
      writtenBytes += chunk.byteLength;
      if (writtenBytes > expectedBytes) {
        throw new ArchiveError(
          `Stream payload for '${entryPath}' exceeded declared sizeBytes (${expectedBytes})`,
          { code: "InvalidSize", path: entryPath },
        );
      }
      const owned = new Uint8Array(new ArrayBuffer(chunk.byteLength));
      owned.set(chunk);
      controller.enqueue(owned);
    }
    await pumpNext();
  }

  try {
    await pumpNext();
  } finally {
    reader.releaseLock();
  }

  if (writtenBytes !== expectedBytes) {
    throw new ArchiveError(
      `Stream payload for '${entryPath}' produced ${writtenBytes} bytes, expected ${expectedBytes}`,
      { code: "InvalidSize", path: entryPath },
    );
  }
}

async function writeFileEntry(
  entry: Extract<TarInputEntry, { readonly kind: typeof ARCHIVE_ENTRY_KIND.file }>,
  normalizedPath: string,
  mtimeSeconds: number,
  sequenceNumber: number,
  controller: ReadableStreamDefaultController<Uint8Array>,
): Promise<void> {
  const mode = entry.mode ?? TAR_DEFAULT_FILE_MODE;
  const content = entry.content;
  if (typeof content === "string" || isUint8Array(content)) {
    const payloadBytes = typeof content === "string" ? encodeUTF8Text(content) : content;
    const ownedPayload = new Uint8Array(new ArrayBuffer(payloadBytes.byteLength));
    ownedPayload.set(payloadBytes);
    controller.enqueue(
      encodeTarEntryHeaders({
        path: normalizedPath,
        mode,
        sizeBytes: ownedPayload.byteLength,
        mtimeSeconds,
        typeFlag: TAR_TYPEFLAG_FILE,
        sequenceNumber,
      }),
    );
    if (ownedPayload.byteLength > 0) {
      controller.enqueue(ownedPayload);
      const paddingLength = computePaddingBytes(ownedPayload.byteLength);
      if (paddingLength > 0) {
        controller.enqueue(new Uint8Array(new ArrayBuffer(paddingLength)));
      }
    }
    return;
  }

  if (entry.sizeBytes !== undefined) {
    if (!Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0) {
      throw new ArchiveError(`Invalid sizeBytes hint for '${normalizedPath}'`, {
        code: "InvalidSize",
        path: normalizedPath,
      });
    }
    controller.enqueue(
      encodeTarEntryHeaders({
        path: normalizedPath,
        mode,
        sizeBytes: entry.sizeBytes,
        mtimeSeconds,
        typeFlag: TAR_TYPEFLAG_FILE,
        sequenceNumber,
      }),
    );
    await emitStreamPayload(content, entry.sizeBytes, normalizedPath, controller);
    const paddingLength = computePaddingBytes(entry.sizeBytes);
    if (paddingLength > 0) {
      controller.enqueue(new Uint8Array(new ArrayBuffer(paddingLength)));
    }
    return;
  }

  const buffered = await readStreamBytes(content);
  controller.enqueue(
    encodeTarEntryHeaders({
      path: normalizedPath,
      mode,
      sizeBytes: buffered.byteLength,
      mtimeSeconds,
      typeFlag: TAR_TYPEFLAG_FILE,
      sequenceNumber,
    }),
  );
  if (buffered.byteLength > 0) {
    controller.enqueue(buffered);
    const paddingLength = computePaddingBytes(buffered.byteLength);
    if (paddingLength > 0) {
      controller.enqueue(new Uint8Array(new ArrayBuffer(paddingLength)));
    }
  }
}

async function writeSingleEntry(
  entry: TarInputEntry,
  sequenceNumber: number,
  controller: ReadableStreamDefaultController<Uint8Array>,
): Promise<void> {
  const normalizedPath = normalizeArchivePath(entry.path, false);
  const mtimeSeconds = resolveMtimeSeconds(entry.mtime);

  if (entry.kind === ARCHIVE_ENTRY_KIND.directory) {
    controller.enqueue(
      encodeTarEntryHeaders({
        path: `${normalizedPath}/`,
        mode: entry.mode ?? TAR_DEFAULT_DIRECTORY_MODE,
        sizeBytes: 0,
        mtimeSeconds,
        typeFlag: TAR_TYPEFLAG_DIRECTORY,
        sequenceNumber,
      }),
    );
    return;
  }

  if (entry.kind === ARCHIVE_ENTRY_KIND.symlink) {
    if (entry.target.length === 0 || entry.target.includes("\0")) {
      throw new ArchiveError(`Invalid symlink target for '${normalizedPath}'`, {
        code: "InvalidPath",
        path: normalizedPath,
      });
    }
    controller.enqueue(
      encodeTarEntryHeaders({
        path: normalizedPath,
        linkTarget: entry.target,
        mode: entry.mode ?? TAR_DEFAULT_SYMLINK_MODE,
        sizeBytes: 0,
        mtimeSeconds,
        typeFlag: TAR_TYPEFLAG_SYMLINK,
        sequenceNumber,
      }),
    );
    return;
  }

  await writeFileEntry(entry, normalizedPath, mtimeSeconds, sequenceNumber, controller);
}

/**
 * Streams a POSIX USTAR/PAX TAR archive from `entries` without buffering the
 * entire output archive in memory.
 *
 * @param entries Iterable or async iterable of `TarInputEntry` items to pack.
 * @returns Byte stream yielding the encoded TAR archive.
 *
 * @example
 * ```ts
 * import { packStream } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 *
 * const stream = packStream([
 *   { path: "hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "world" },
 * ]);
 * const archiveBytes = await readStreamBytes(stream);
 * console.log(archiveBytes.byteLength);
 * ```
 */
export function packStream(
  entries: Readonly<Iterable<TarInputEntry>> | Readonly<AsyncIterable<TarInputEntry>>,
): ReadableStream<Uint8Array> {
  const iterator = getEntryIterator(entries);
  let sequenceNumber = 0;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const step = await iterator.next();
      if (step.done === true) {
        controller.enqueue(new Uint8Array(new ArrayBuffer(TAR_END_MARKER_BYTES)));
        controller.close();
        return;
      }
      sequenceNumber += 1;
      await writeSingleEntry(step.value, sequenceNumber, controller);
    },
  });
}

/**
 * Packs `entries` into a single buffered POSIX USTAR/PAX TAR archive.
 *
 * @param entries Iterable or async iterable of `TarInputEntry` items to pack.
 * @returns Promise resolving to the encoded TAR archive bytes.
 * @throws `ArchiveError` When an entry path, symlink target, or size hint is invalid.
 *
 * @example
 * ```ts
 * import { pack } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const archive = await pack([
 *   { path: "docs", kind: ARCHIVE_ENTRY_KIND.directory },
 *   { path: "docs/readme.md", kind: ARCHIVE_ENTRY_KIND.file, content: "# Hello" },
 * ]);
 * console.log(archive.byteLength);
 * ```
 */
export async function pack(
  entries: Readonly<Iterable<TarInputEntry>> | Readonly<AsyncIterable<TarInputEntry>>,
): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  const reader = packStream(entries).getReader();

  async function collectNext(): Promise<void> {
    const step = await reader.read();
    if (step.done) {
      return;
    }
    chunks.push(step.value);
    await collectNext();
  }

  try {
    await collectNext();
  } finally {
    reader.releaseLock();
  }
  return concatBytes(chunks);
}

/**
 * Packs a host filesystem directory into a buffered TAR archive.
 *
 * @param directoryPath Path to the source directory on disk.
 * @param options Optional traversal filter, symlink, and cancellation controls.
 * @returns Promise resolving to the encoded TAR archive bytes.
 * @supports native
 *
 * @example
 * ```ts
 * import { packDirectory } from "ttunlov:archive/tar";
 *
 * const archive = await packDirectory("assets");
 * console.log(archive.byteLength);
 * ```
 */
export async function packDirectory(
  directoryPath: string,
  options?: PackDirectoryOptions,
): Promise<Uint8Array> {
  const entries = await collectDirectoryBufferedEntries(directoryPath, options);
  return pack(entries);
}

/**
 * Streams a TAR archive directly from a host filesystem directory.
 *
 * @param directoryPath Path to the source directory on disk.
 * @param options Optional traversal filter, symlink, and cancellation controls.
 * @returns Byte stream yielding the encoded TAR archive.
 * @supports native
 *
 * @example
 * ```ts
 * import { packDirectoryStream } from "ttunlov:archive/tar";
 * import { readStreamBytes } from "ttunlov:bytes/buffer";
 *
 * const archiveBytes = await readStreamBytes(packDirectoryStream("assets"));
 * console.log(archiveBytes.byteLength);
 * ```
 */
export function packDirectoryStream(
  directoryPath: string,
  options?: PackDirectoryOptions,
): ReadableStream<Uint8Array> {
  return packStream(collectDirectoryStreamEntries(directoryPath, options));
}
