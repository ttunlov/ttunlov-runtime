/**
 * Streaming unpacker and safe directory extractor for POSIX USTAR, PAX, and
 * GNU TAR archives.
 *
 * @module ttunlov:archive/_tar/unpack
 * @internal
 */
import type { PaxAttributes, TarEntry, TarEntryKind } from "ttunlov:archive/_tar/format";
import type { UnpackDirectoryOptions } from "ttunlov:archive/types";
import type { StreamByteCursor } from "ttunlov:bytes/stream";
import {
  computePaddingBytes,
  isZeroBlock,
  parsePaxRecords,
  parseTarHeader,
  TAR_BLOCK_BYTES,
  TAR_DEFAULT_STREAM_CHUNK_BYTES,
  TAR_MAXIMUM_EXTENSION_BYTES,
  TAR_TYPEFLAG_DIRECTORY,
  TAR_TYPEFLAG_FILE,
  TAR_TYPEFLAG_GNU_LONGLINK,
  TAR_TYPEFLAG_GNU_LONGNAME,
  TAR_TYPEFLAG_OLD_FILE,
  TAR_TYPEFLAG_PAX_GLOBAL,
  TAR_TYPEFLAG_PAX_LOCAL,
  TAR_TYPEFLAG_SYMLINK,
} from "ttunlov:archive/_tar/format";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import { extractArchiveEntryName, normalizeArchivePath } from "ttunlov:archive/values";
import { createStreamByteCursor } from "ttunlov:bytes/stream";
import { decodeBytes as decodeUTF8Bytes } from "ttunlov:encoding/utf8";
import {
  createSymbolicLink,
  ensureDirectory,
  exists,
  realPath,
  remove,
  setPermissions,
  writeBytes,
} from "ttunlov:io/filesystem";
import { dirname, isAbsolute, isSubPath, join, normalize } from "ttunlov:platform/path";
import { isBlob } from "ttunlov:shared/values";

/** Input sources accepted by `unpack()` and `unpackDirectory()`. */
export type TarArchiveSource = Readonly<Uint8Array> | Blob | ReadableStream<Uint8Array>;

function isUint8Array(value: unknown): value is Readonly<Uint8Array> {
  return value instanceof Uint8Array;
}

function toReadableStream(source: TarArchiveSource): ReadableStream<Uint8Array> {
  if (isUint8Array(source)) {
    return new ReadableStream<Uint8Array>({
      start(controller) {
        if (source.byteLength > 0) {
          controller.enqueue(source);
        }
        controller.close();
      },
    });
  }
  if (isBlob(source)) {
    return source.stream();
  }
  return source;
}

function decodeGnuLongText(payload: Readonly<Uint8Array>): string {
  let end = payload.byteLength;
  while (end > 0 && payload[end - 1] === 0) {
    end -= 1;
  }
  return decodeUTF8Bytes(payload.subarray(0, end));
}

async function readBlockExact(
  cursor: Readonly<StreamByteCursor>,
  byteLength: number,
  allowImmediateEOF = false,
): Promise<Uint8Array | null> {
  try {
    return await cursor.readExact(byteLength, allowImmediateEOF);
  } catch (error: unknown) {
    throw new ArchiveError("Unexpected end of TAR archive stream", {
      code: "TruncatedArchive",
      cause: error,
    });
  }
}

async function skipExact(cursor: Readonly<StreamByteCursor>, byteLength: number): Promise<void> {
  if (byteLength <= 0) {
    return;
  }
  try {
    await cursor.skip(byteLength);
  } catch (error: unknown) {
    throw new ArchiveError("Unexpected end of TAR archive stream", {
      code: "TruncatedArchive",
      cause: error,
    });
  }
}

function createTarFileEntry(
  path: string,
  mode: number,
  mtime: Date,
  sizeBytes: number,
  cursor: Readonly<StreamByteCursor>,
): { readonly drain: () => Promise<void>; readonly entry: TarEntry } {
  const name = extractArchiveEntryName(path);
  let isConsumed = false;
  let remainingBytes = sizeBytes;
  const paddingBytes = computePaddingBytes(sizeBytes);

  function claimStream(): ReadableStream<Uint8Array> {
    if (isConsumed) {
      throw new ArchiveError(`TAR entry '${path}' payload was already consumed`, {
        code: "AlreadyConsumed",
        path,
      });
    }
    isConsumed = true;
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (remainingBytes <= 0) {
          await skipExact(cursor, paddingBytes);
          controller.close();
          return;
        }
        const readLimit = Math.min(remainingBytes, TAR_DEFAULT_STREAM_CHUNK_BYTES);
        let chunk: Uint8Array;
        try {
          chunk = await cursor.readChunkUpTo(readLimit);
        } catch (error: unknown) {
          throw new ArchiveError(`Truncated payload for TAR entry '${path}'`, {
            code: "TruncatedArchive",
            path,
            cause: error,
          });
        }
        remainingBytes -= chunk.byteLength;
        controller.enqueue(chunk);
        if (remainingBytes <= 0) {
          await skipExact(cursor, paddingBytes);
          controller.close();
        }
      },
    });
  }

  async function readAllBytes(): Promise<Uint8Array> {
    if (isConsumed) {
      throw new ArchiveError(`TAR entry '${path}' payload was already consumed`, {
        code: "AlreadyConsumed",
        path,
      });
    }
    isConsumed = true;
    const raw =
      remainingBytes === 0
        ? new Uint8Array(new ArrayBuffer(0))
        : ((await readBlockExact(cursor, remainingBytes, false)) ??
          new Uint8Array(new ArrayBuffer(0)));
    remainingBytes = 0;
    await skipExact(cursor, paddingBytes);
    const owned = new Uint8Array(new ArrayBuffer(raw.byteLength));
    owned.set(raw);
    return owned;
  }

  return {
    async drain(): Promise<void> {
      if (remainingBytes > 0) {
        await skipExact(cursor, remainingBytes + paddingBytes);
        remainingBytes = 0;
      }
      isConsumed = true;
    },
    entry: {
      kind: ARCHIVE_ENTRY_KIND.file,
      name,
      path,
      sizeBytes,
      mode,
      mtime,
      bytes: readAllBytes,
      stream: claimStream,
      async text(): Promise<string> {
        return decodeUTF8Bytes(await readAllBytes());
      },
    },
  };
}

function createNonFileTarEntry(
  kind: typeof ARCHIVE_ENTRY_KIND.directory | typeof ARCHIVE_ENTRY_KIND.symlink,
  path: string,
  mode: number,
  mtime: Date,
  target?: string,
): TarEntry {
  const rejectPayloadRead = (): never => {
    throw new ArchiveError(`Cannot read file bytes from ${kind} entry '${path}'`, {
      code: "NotAFile",
      path,
    });
  };
  return {
    kind,
    name: extractArchiveEntryName(path),
    path,
    sizeBytes: 0,
    mode,
    mtime,
    ...(target === undefined ? {} : { target }),
    bytes: rejectPayloadRead,
    stream: rejectPayloadRead,
    text: rejectPayloadRead,
  };
}

async function readMetadataExtensionBytes(
  cursor: Readonly<StreamByteCursor>,
  sizeBytes: number,
): Promise<Uint8Array> {
  if (sizeBytes > TAR_MAXIMUM_EXTENSION_BYTES) {
    throw new ArchiveError(
      `TAR metadata extension exceeds ${TAR_MAXIMUM_EXTENSION_BYTES} byte limit`,
      { code: "InvalidArchive" },
    );
  }
  const extensionBytes =
    sizeBytes === 0
      ? new Uint8Array(0)
      : ((await readBlockExact(cursor, sizeBytes, false)) ?? new Uint8Array(0));
  await skipExact(cursor, computePaddingBytes(sizeBytes));
  return extensionBytes;
}

function resolveTarEntryKind(typeFlag: number, rawPath: string): TarEntryKind {
  const isImplicitDirectory = typeFlag === TAR_TYPEFLAG_OLD_FILE && rawPath.endsWith("/");
  if (typeFlag === TAR_TYPEFLAG_DIRECTORY || isImplicitDirectory) {
    return ARCHIVE_ENTRY_KIND.directory;
  }
  if (typeFlag === TAR_TYPEFLAG_FILE || typeFlag === TAR_TYPEFLAG_OLD_FILE) {
    return ARCHIVE_ENTRY_KIND.file;
  }
  if (typeFlag === TAR_TYPEFLAG_SYMLINK) {
    return ARCHIVE_ENTRY_KIND.symlink;
  }
  throw new ArchiveError(`Unsupported TAR entry typeflag 0x${typeFlag.toString(16)}`, {
    code: "UnsupportedEntry",
    path: rawPath,
  });
}

function createTarEntryReader(cursor: Readonly<StreamByteCursor>): () => Promise<TarEntry | null> {
  const globalPax: PaxAttributes = {};
  let localPax: PaxAttributes = {};
  let gnuLongName: string | undefined;
  let gnuLongLink: string | undefined;
  let drainPending: (() => Promise<void>) | null = null;

  async function applyMetadataExtension(typeFlag: number, sizeBytes: number): Promise<void> {
    const extensionBytes = await readMetadataExtensionBytes(cursor, sizeBytes);
    if (typeFlag === TAR_TYPEFLAG_PAX_LOCAL) {
      parsePaxRecords(extensionBytes, localPax);
    } else if (typeFlag === TAR_TYPEFLAG_PAX_GLOBAL) {
      parsePaxRecords(extensionBytes, globalPax);
    } else if (typeFlag === TAR_TYPEFLAG_GNU_LONGNAME) {
      gnuLongName = decodeGnuLongText(extensionBytes);
    } else {
      gnuLongLink = decodeGnuLongText(extensionBytes);
    }
  }

  async function readNextTarEntry(): Promise<TarEntry | null> {
    if (drainPending !== null) {
      const pending = drainPending;
      drainPending = null;
      await pending();
    }

    const headerBlock = await readBlockExact(cursor, TAR_BLOCK_BYTES, true);
    if (headerBlock === null) {
      return null;
    }
    if (isZeroBlock(headerBlock)) {
      const secondBlock = await readBlockExact(cursor, TAR_BLOCK_BYTES, true);
      if (secondBlock === null || isZeroBlock(secondBlock)) {
        return null;
      }
      throw new ArchiveError("Unexpected non-zero block after TAR end-of-archive zero block", {
        code: "InvalidArchive",
      });
    }

    const header = parseTarHeader(headerBlock);

    if (
      header.typeFlag === TAR_TYPEFLAG_PAX_LOCAL ||
      header.typeFlag === TAR_TYPEFLAG_PAX_GLOBAL ||
      header.typeFlag === TAR_TYPEFLAG_GNU_LONGNAME ||
      header.typeFlag === TAR_TYPEFLAG_GNU_LONGLINK
    ) {
      await applyMetadataExtension(header.typeFlag, header.sizeBytes);
      return readNextTarEntry();
    }

    const baseName = header.prefix.length > 0 ? `${header.prefix}/${header.name}` : header.name;
    const rawPath = localPax.path ?? gnuLongName ?? globalPax.path ?? baseName;
    const rawLinkTarget = localPax.linkPath ?? gnuLongLink ?? globalPax.linkPath ?? header.linkName;
    const effectiveSize = localPax.sizeBytes ?? globalPax.sizeBytes ?? header.sizeBytes;
    const effectiveMtimeSeconds =
      localPax.mtimeSeconds ?? globalPax.mtimeSeconds ?? header.mtimeSeconds;

    localPax = {};
    gnuLongName = undefined;
    gnuLongLink = undefined;

    if (rawPath.includes("\0") || rawPath.startsWith("/")) {
      throw new ArchiveError(`Refusing unsafe TAR entry path '${rawPath}'`, {
        code: "UnsafePath",
        path: rawPath,
      });
    }

    const kind = resolveTarEntryKind(header.typeFlag, rawPath);

    const normalizedPath = normalizeArchivePath(rawPath, kind === ARCHIVE_ENTRY_KIND.directory);
    if (normalizedPath.length === 0) {
      // Skip root "." / "./" directory entries commonly emitted by `tar -cf out.tar .`.
      if (effectiveSize > 0) {
        await skipExact(cursor, effectiveSize + computePaddingBytes(effectiveSize));
      }
      return readNextTarEntry();
    }

    const mtime = new Date(Math.trunc(effectiveMtimeSeconds * 1000));
    if (kind === ARCHIVE_ENTRY_KIND.file) {
      const fileEntry = createTarFileEntry(
        normalizedPath,
        header.mode,
        mtime,
        effectiveSize,
        cursor,
      );
      drainPending = fileEntry.drain;
      return fileEntry.entry;
    }

    if (effectiveSize > 0) {
      await skipExact(cursor, effectiveSize + computePaddingBytes(effectiveSize));
    }
    return createNonFileTarEntry(
      kind,
      normalizedPath,
      header.mode,
      mtime,
      kind === ARCHIVE_ENTRY_KIND.symlink ? rawLinkTarget : undefined,
    );
  }

  return readNextTarEntry;
}

/**
 * Lazily streams `TarEntry` items from a POSIX USTAR, PAX, or GNU TAR archive.
 *
 * Unconsumed file payloads are skipped automatically when advancing to the next
 * entry.
 *
 * @param source TAR archive bytes, `Blob`, or `ReadableStream<Uint8Array>`.
 * @returns Async iterable iterator yielding decoded `TarEntry` objects.
 * @throws `ArchiveError` When the archive is corrupt, truncated, or contains unsafe paths.
 *
 * @example
 * ```ts
 * import { pack, unpack } from "ttunlov:archive/tar";
 * import { ARCHIVE_ENTRY_KIND } from "ttunlov:archive/types";
 *
 * const archive = await pack([
 *   { path: "hello.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "world" },
 * ]);
 * for await (const entry of unpack(archive)) {
 *   if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
 *     console.log(entry.path, await entry.text());
 *   }
 * }
 * ```
 */
export async function* unpack(source: TarArchiveSource): AsyncIterableIterator<TarEntry> {
  const cursor = createStreamByteCursor(toReadableStream(source));
  const readNextTarEntry = createTarEntryReader(cursor);

  async function* yieldRemainingEntries(): AsyncIterableIterator<TarEntry> {
    const nextEntry = await readNextTarEntry();
    if (nextEntry === null) {
      return;
    }
    yield nextEntry;
    yield* yieldRemainingEntries();
  }

  try {
    yield* yieldRemainingEntries();
  } finally {
    cursor.release();
  }
}

function resolveSafeExtractionPath(canonicalDestination: string, entryPath: string): string {
  if (
    entryPath.length === 0 ||
    isAbsolute(entryPath) ||
    entryPath.startsWith("/") ||
    entryPath.split("/").includes("..")
  ) {
    throw new ArchiveError(`Refusing to extract unsafe archive path '${entryPath}'`, {
      code: "UnsafePath",
      path: entryPath,
    });
  }
  const resolved = normalize(join(canonicalDestination, entryPath));
  if (!isSubPath(canonicalDestination, resolved)) {
    throw new ArchiveError(`Archive entry '${entryPath}' escapes destination directory`, {
      code: "UnsafePath",
      path: entryPath,
    });
  }
  return resolved;
}

function assertSafeSymlinkTarget(
  canonicalDestination: string,
  linkFilePath: string,
  entryPath: string,
  target: string,
): void {
  if (
    target.length === 0 ||
    target.includes("\0") ||
    isAbsolute(target) ||
    target.startsWith("/")
  ) {
    throw new ArchiveError(`Refusing unsafe symlink target '${target}' for '${entryPath}'`, {
      code: "UnsafePath",
      path: entryPath,
    });
  }
  const resolvedTarget = normalize(join(dirname(linkFilePath), target));
  if (!isSubPath(canonicalDestination, resolvedTarget)) {
    throw new ArchiveError(
      `Symlink '${entryPath}' target '${target}' escapes destination directory`,
      {
        code: "UnsafePath",
        path: entryPath,
      },
    );
  }
}

async function applyOptionalPermissions(filePath: string, mode: number): Promise<void> {
  if (mode === 0) {
    return;
  }
  try {
    await setPermissions(filePath, mode & 0o777);
  } catch {
    // Ignore permission errors on platforms that do not support POSIX mode bits.
  }
}

/**
 * Extracts all entries from a TAR archive into `destinationDirectory`,
 * validating entry and symlink paths against directory traversal and preserving
 * POSIX permission bits where supported.
 *
 * @param source TAR archive bytes, `Blob`, or `ReadableStream<Uint8Array>`.
 * @param destinationDirectory Destination directory on disk (created if missing).
 * @param options Optional overwrite, entry filter, and cancellation controls.
 * @returns Promise resolving once extraction finishes.
 * @throws `ArchiveError` When the archive is invalid, a destination file exists with `overwrite: false`, or a path escapes `destinationDirectory`.
 * @supports native
 *
 * @example
 * ```ts
 * import { unpackDirectory } from "ttunlov:archive/tar";
 * import { createDecompressStream } from "ttunlov:compression/zstd";
 *
 * const response = await fetch("https://example.com/archive.tar.zst");
 * const tarStream = response.body!.pipeThrough(createDecompressStream());
 * await unpackDirectory(tarStream, "/tmp/extracted", { overwrite: true });
 * ```
 */
export async function unpackDirectory(
  source: TarArchiveSource,
  destinationDirectory: string,
  options?: UnpackDirectoryOptions,
): Promise<void> {
  await ensureDirectory(destinationDirectory);
  const canonicalDestination = await realPath(destinationDirectory);
  const allowOverwrite = options?.overwrite === true;
  const filterEntry = options?.filter;

  for await (const entry of unpack(source)) {
    options?.signal?.throwIfAborted();
    if (filterEntry !== undefined && !filterEntry(entry)) {
      continue;
    }
    const targetPath = resolveSafeExtractionPath(canonicalDestination, entry.path);
    if (entry.kind === ARCHIVE_ENTRY_KIND.directory) {
      await ensureDirectory(targetPath);
      await applyOptionalPermissions(targetPath, entry.mode);
    } else if (entry.kind === ARCHIVE_ENTRY_KIND.symlink) {
      const linkTarget = entry.target ?? "";
      assertSafeSymlinkTarget(canonicalDestination, targetPath, entry.path, linkTarget);
      await ensureDirectory(dirname(targetPath));
      if (await exists(targetPath)) {
        if (!allowOverwrite) {
          throw new ArchiveError(`Destination path already exists: '${entry.path}'`, {
            code: "AlreadyExists",
            path: entry.path,
          });
        }
        await remove(targetPath);
      }
      await createSymbolicLink(linkTarget, targetPath);
    } else {
      await ensureDirectory(dirname(targetPath));
      if (!allowOverwrite && (await exists(targetPath))) {
        throw new ArchiveError(`Destination file already exists: '${entry.path}'`, {
          code: "AlreadyExists",
          path: entry.path,
        });
      }
      await writeBytes(targetPath, await entry.bytes());
      await applyOptionalPermissions(targetPath, entry.mode);
    }
  }
}
