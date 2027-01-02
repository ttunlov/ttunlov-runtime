/**
 * Shared filesystem directory packing and extraction helpers for `ttunlov:archive/*` modules.
 *
 * @module ttunlov:archive/_directory
 * @internal
 */
import type {
  ArchiveDirectoryInput,
  ArchiveEntry,
  ArchiveFileInput,
  PackDirectoryOptions,
  UnpackDirectoryOptions,
} from "ttunlov:archive/types";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archive/types";
import { createTaskPool } from "ttunlov:async/pool";
import {
  ensureDirectory,
  exists,
  openReadStream,
  readBytes,
  realPath,
  stat,
  walkDirectory,
  writeBytes,
} from "ttunlov:io/filesystem";
import { dirname, isAbsolute, isSubPath, join, normalize, relative } from "ttunlov:platform/path";

export type DirectoryArchiveInputEntry = ArchiveFileInput | ArchiveDirectoryInput;

interface DiscoveredDirectoryItem {
  readonly archivePath: string;
  readonly kind: typeof ARCHIVE_ENTRY_KIND.directory | typeof ARCHIVE_ENTRY_KIND.file;
  readonly sourcePath: string;
}

async function discoverDirectoryItems(
  directoryPath: string,
  options?: PackDirectoryOptions,
): Promise<readonly DiscoveredDirectoryItem[]> {
  const canonicalRoot = await realPath(directoryPath);
  const filterEntry = options?.filter;
  const discovered: DiscoveredDirectoryItem[] = [];
  for await (const entry of walkDirectory(canonicalRoot, {
    followSymlinks: options?.followSymlinks ?? true,
    includeDirectories: true,
    ...(options?.shouldDescend === undefined ? {} : { shouldDescend: options.shouldDescend }),
    ...(options?.signal === undefined ? {} : { signal: options.signal }),
  })) {
    if (entry.kind !== "directory" && entry.kind !== "file") {
      continue;
    }
    const kind =
      entry.kind === "directory" ? ARCHIVE_ENTRY_KIND.directory : ARCHIVE_ENTRY_KIND.file;
    const archivePath = relative(canonicalRoot, entry.path).replaceAll("\\", "/");
    if (archivePath.length === 0) {
      continue;
    }
    if (filterEntry !== undefined && !filterEntry(archivePath, kind)) {
      continue;
    }
    discovered.push({ kind, sourcePath: entry.path, archivePath });
  }
  return discovered;
}

const DIRECTORY_PACK_CONCURRENCY = 16;

/**
 * Collects buffered `ArchiveFileInput` / `ArchiveDirectoryInput` entries from `directoryPath`.
 */
export async function collectDirectoryBufferedEntries(
  directoryPath: string,
  options?: PackDirectoryOptions,
): Promise<DirectoryArchiveInputEntry[]> {
  const discovered = await discoverDirectoryItems(directoryPath, options);
  using readPool = createTaskPool({ concurrency: DIRECTORY_PACK_CONCURRENCY });
  return await readPool.mapAll(discovered, async (item): Promise<DirectoryArchiveInputEntry> => {
    if (item.kind === ARCHIVE_ENTRY_KIND.directory) {
      return { kind: ARCHIVE_ENTRY_KIND.directory, path: item.archivePath };
    }
    return {
      kind: ARCHIVE_ENTRY_KIND.file,
      path: item.archivePath,
      content: await readBytes(item.sourcePath),
    };
  });
}

/**
 * Collects streaming `ArchiveFileInput` / `ArchiveDirectoryInput` entries (with `sizeBytes`
 * hints) from `directoryPath` without buffering file payloads in memory.
 */
export async function* collectDirectoryStreamEntries(
  directoryPath: string,
  options?: PackDirectoryOptions,
): AsyncIterableIterator<DirectoryArchiveInputEntry> {
  const discovered = await discoverDirectoryItems(directoryPath, options);
  using statPool = createTaskPool({ concurrency: DIRECTORY_PACK_CONCURRENCY });
  const prepared = await statPool.mapAll(
    discovered,
    async (item): Promise<DirectoryArchiveInputEntry> => {
      if (item.kind === ARCHIVE_ENTRY_KIND.directory) {
        return { kind: ARCHIVE_ENTRY_KIND.directory, path: item.archivePath };
      }
      const metadata = await stat(item.sourcePath);
      return {
        kind: ARCHIVE_ENTRY_KIND.file,
        path: item.archivePath,
        content: openReadStream(item.sourcePath),
        sizeBytes: metadata.sizeBytes,
      };
    },
  );
  yield* prepared;
}

function resolveSafeExtractionPath(canonicalDestination: string, entryPath: string): string {
  const normalizedEntry = entryPath.replaceAll("\\", "/");
  if (
    normalizedEntry.length === 0 ||
    isAbsolute(normalizedEntry) ||
    normalizedEntry.startsWith("/") ||
    normalizedEntry.split("/").includes("..")
  ) {
    throw new ArchiveError(`Refusing to extract unsafe archive path '${entryPath}'`, {
      code: "UnsafePath",
      path: entryPath,
    });
  }
  const resolvedPath = normalize(join(canonicalDestination, normalizedEntry));
  if (!isSubPath(canonicalDestination, resolvedPath)) {
    throw new ArchiveError(`Archive entry '${entryPath}' escapes destination directory`, {
      code: "UnsafePath",
      path: entryPath,
    });
  }
  return resolvedPath;
}

/**
 * Extracts all entries from `entries` into `destinationDirectory`, rejecting
 * unsafe path-traversal entries and honoring `options.overwrite` / `options.filter`.
 */
export async function extractArchiveEntriesToDirectory(
  entries: Readonly<AsyncIterable<Readonly<ArchiveEntry>>>,
  destinationDirectory: string,
  options?: UnpackDirectoryOptions,
): Promise<void> {
  await ensureDirectory(destinationDirectory);
  const canonicalDestination = await realPath(destinationDirectory);
  const allowOverwrite = options?.overwrite === true;
  const filterEntry = options?.filter;

  for await (const entry of entries) {
    options?.signal?.throwIfAborted();
    if (filterEntry !== undefined && !filterEntry(entry)) {
      continue;
    }
    const targetPath = resolveSafeExtractionPath(canonicalDestination, entry.path);
    if (entry.kind === ARCHIVE_ENTRY_KIND.directory) {
      await ensureDirectory(targetPath);
    } else if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
      await ensureDirectory(dirname(targetPath));
      if (!allowOverwrite && (await exists(targetPath))) {
        throw new ArchiveError(`Destination file already exists: '${entry.path}'`, {
          code: "AlreadyExists",
          path: entry.path,
        });
      }
      await writeBytes(targetPath, await entry.bytes());
    }
  }
}
