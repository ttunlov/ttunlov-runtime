/**
 * `ttunlov:io/memory`: Pure in-memory `WritableFileSystem` and
 * `ReadableFileSystem` implementations (`createWritableMemoryFileSystem`,
 * `createReadableMemoryFileSystem`).
 */

import type {
  FileSystemCreateDirectoryOptions,
  FileSystemEntry,
  FileSystemMetadata,
  FileSystemReadOptions,
  FileSystemRemoveOptions,
  FileSystemWriteOptions,
  ReadableFileSystem,
  WritableFileSystem,
} from "ttunlov:io/types";
import { concatBytes } from "ttunlov:bytes/buffer";
import { assertNotAborted, splitRelativePathSegments } from "ttunlov:io/_internal";
import {
  FileSystemAbortedError,
  FileSystemAlreadyExistsError,
  FileSystemIsDirectoryError,
  FileSystemNotDirectoryError,
  FileSystemNotEmptyError,
  FileSystemNotFoundError,
} from "ttunlov:io/errors";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";

interface MemoryFileNode {
  bytes: Uint8Array;
  readonly kind: "file";
  modifiedMilliseconds: number;
}

interface MemoryDirectoryNode {
  readonly children: Map<string, MemoryNode>;
  readonly kind: "directory";
  modifiedMilliseconds: number;
}

type MemoryNode = MemoryDirectoryNode | MemoryFileNode;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

function splitNormalizedSegments(rawPath: string): readonly string[] {
  return splitRelativePathSegments(rawPath, { throwOnEscape: false });
}

function createDirectoryNode(): MemoryDirectoryNode {
  return {
    children: new Map<string, MemoryNode>(),
    kind: "directory",
    modifiedMilliseconds: Date.now(),
  };
}

function cloneBytes(bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function lookupNode(root: MemoryDirectoryNode, segments: readonly string[]): MemoryNode | null {
  let current: MemoryNode = root;
  for (let index = 0; index < segments.length; index += 1) {
    if (current.kind !== "directory") {
      return null;
    }
    const segment = segments[index];
    if (segment === undefined) {
      return null;
    }
    const next: MemoryNode | undefined = current.children.get(segment);
    if (next === undefined) {
      return null;
    }
    current = next;
  }
  return current;
}

function resolveParentDirectory(
  root: MemoryDirectoryNode,
  segments: readonly string[],
  createMissing: boolean,
): { readonly name: string; readonly parent: MemoryDirectoryNode } {
  if (segments.length === 0) {
    throw new FileSystemIsDirectoryError("Cannot perform file operation on root directory");
  }

  let current = root;
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    if (segment === undefined) {
      continue;
    }
    let child = current.children.get(segment);
    if (child === undefined) {
      if (!createMissing) {
        throw new FileSystemNotFoundError(
          `Parent directory does not exist: ${segments.slice(0, index + 1).join("/")}`,
        );
      }
      child = createDirectoryNode();
      current.children.set(segment, child);
      current.modifiedMilliseconds = Date.now();
    } else if (child.kind !== "directory") {
      throw new FileSystemNotDirectoryError(
        `Path component is not a directory: ${segments.slice(0, index + 1).join("/")}`,
      );
    }
    current = child;
  }

  const name = segments.at(-1);
  if (name === undefined) {
    throw new FileSystemIsDirectoryError("Cannot perform file operation on root directory");
  }
  return {
    name,
    parent: current,
  };
}

/**
 * Creates a mutable in-memory `WritableFileSystem`, optionally pre-populated
 * with initial files (creating parent directories automatically).
 *
 * @param initialFiles Optional map of relative file paths to UTF-8 strings or `Uint8Array`s.
 * @returns In-memory `WritableFileSystem`.
 *
 * @example
 * ```ts
 * import { createWritableMemoryFileSystem } from "ttunlov:io/memory";
 *
 * const memoryFS = createWritableMemoryFileSystem({
 *   "public/index.html": "<h1>Hello</h1>",
 * });
 * console.log(await memoryFS.readText("public/index.html"));
 * ```
 */
function populateInitialMemoryFiles(
  root: MemoryDirectoryNode,
  initialFiles: Readonly<Record<string, string | Uint8Array>> | undefined,
): void {
  if (initialFiles === undefined) {
    return;
  }
  const entries = Object.entries(initialFiles);
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined) {
      continue;
    }
    const [filePath, contents] = entry;
    const segments = splitNormalizedSegments(filePath);
    const { name, parent } = resolveParentDirectory(root, segments, true);
    const bytes =
      typeof contents === "string" ? TEXT_ENCODER.encode(contents) : cloneBytes(contents);
    parent.children.set(name, {
      bytes,
      kind: "file",
      modifiedMilliseconds: Date.now(),
    });
  }
}

function readMemoryFileBytes(
  root: MemoryDirectoryNode,
  path: string,
  options?: FileSystemReadOptions,
): Promise<Uint8Array> {
  try {
    assertNotAborted(options?.signal, () => new FileSystemAbortedError("Operation aborted"));
    const segments = splitNormalizedSegments(path);
    const node = lookupNode(root, segments);
    if (node === null) {
      throw new FileSystemNotFoundError(`File not found: ${path}`);
    }
    if (node.kind !== "file") {
      throw new FileSystemIsDirectoryError(`Path is a directory: ${path}`);
    }
    return Promise.resolve(cloneBytes(node.bytes));
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

function writeMemoryFileBytes(
  root: MemoryDirectoryNode,
  path: string,
  bytes: Uint8Array,
  options?: FileSystemWriteOptions,
): Promise<void> {
  try {
    assertNotAborted(options?.signal, () => new DOMException("Aborted", "AbortError"));

    const segments = splitNormalizedSegments(path);
    const { name, parent } = resolveParentDirectory(root, segments, false);
    const existing = parent.children.get(name);

    if (existing !== undefined && existing.kind === "directory") {
      throw new FileSystemIsDirectoryError(`Path is a directory: ${path}`);
    }
    if (options?.createNew && existing !== undefined) {
      throw new FileSystemAlreadyExistsError(`File already exists: ${path}`);
    }
    if (options?.create === false && existing === undefined) {
      throw new FileSystemNotFoundError(`File not found: ${path}`);
    }

    const now = Date.now();
    if (options?.append && existing !== undefined) {
      existing.bytes = concatBytes([existing.bytes, bytes]);
      existing.modifiedMilliseconds = now;
      return Promise.resolve();
    }

    parent.children.set(name, {
      bytes: cloneBytes(bytes),
      kind: "file",
      modifiedMilliseconds: now,
    });
    parent.modifiedMilliseconds = now;
    return Promise.resolve();
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

async function* iterateMemoryDirectory(
  root: MemoryDirectoryNode,
  path: string,
): AsyncIterableIterator<FileSystemEntry> {
  const segments = splitNormalizedSegments(path);
  const node = lookupNode(root, segments);
  if (node === null) {
    throw new FileSystemNotFoundError(`Directory not found: ${path}`);
  }
  if (node.kind !== "directory") {
    throw new FileSystemNotDirectoryError(`Path is not a directory: ${path}`);
  }

  const prefix = segments.join("/");
  const names = Array.from(node.children.keys()).toSorted();
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    if (name === undefined) {
      continue;
    }
    const child = node.children.get(name);
    if (child === undefined) {
      continue;
    }
    yield {
      kind:
        child.kind === "directory" ? FILE_SYSTEM_ENTRY_KIND.directory : FILE_SYSTEM_ENTRY_KIND.file,
      name,
      path: prefix.length > 0 ? `${prefix}/${name}` : name,
    };
  }
}

function statMemoryNode(root: MemoryDirectoryNode, path: string): Promise<FileSystemMetadata> {
  try {
    const segments = splitNormalizedSegments(path);
    const node = lookupNode(root, segments);
    if (node === null) {
      throw new FileSystemNotFoundError(`Entry not found: ${path}`);
    }
    return Promise.resolve({
      kind:
        node.kind === "directory" ? FILE_SYSTEM_ENTRY_KIND.directory : FILE_SYSTEM_ENTRY_KIND.file,
      modifiedMilliseconds: node.modifiedMilliseconds,
      sizeBytes: node.kind === "file" ? node.bytes.byteLength : 0,
    });
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

function createMemoryDirectory(
  root: MemoryDirectoryNode,
  path: string,
  options?: FileSystemCreateDirectoryOptions,
): Promise<void> {
  try {
    const segments = splitNormalizedSegments(path);
    if (segments.length === 0) {
      return Promise.resolve();
    }

    const isRecursive = options?.recursive === true;
    const { name, parent } = resolveParentDirectory(root, segments, isRecursive);
    const existing = parent.children.get(name);

    if (existing !== undefined) {
      if (existing.kind === "directory" && isRecursive) {
        return Promise.resolve();
      }
      throw new FileSystemAlreadyExistsError(`Entry already exists: ${path}`);
    }

    parent.children.set(name, createDirectoryNode());
    parent.modifiedMilliseconds = Date.now();
    return Promise.resolve();
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

function removeMemoryEntry(
  root: MemoryDirectoryNode,
  path: string,
  options?: FileSystemRemoveOptions,
): Promise<void> {
  try {
    const segments = splitNormalizedSegments(path);
    const { name, parent } = resolveParentDirectory(root, segments, false);
    const existing = parent.children.get(name);

    if (existing === undefined) {
      throw new FileSystemNotFoundError(`Entry not found: ${path}`);
    }
    if (existing.kind === "directory" && existing.children.size > 0 && !options?.recursive) {
      throw new FileSystemNotEmptyError(`Directory is not empty: ${path}`);
    }

    parent.children.delete(name);
    parent.modifiedMilliseconds = Date.now();
    return Promise.resolve();
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

function renameMemoryEntry(
  root: MemoryDirectoryNode,
  fromPath: string,
  toPath: string,
): Promise<void> {
  try {
    const fromSegments = splitNormalizedSegments(fromPath);
    const toSegments = splitNormalizedSegments(toPath);
    const source = resolveParentDirectory(root, fromSegments, false);
    const node = source.parent.children.get(source.name);

    if (node === undefined) {
      throw new FileSystemNotFoundError(`Entry not found: ${fromPath}`);
    }

    const destination = resolveParentDirectory(root, toSegments, false);
    destination.parent.children.set(destination.name, node);
    source.parent.children.delete(source.name);
    const now = Date.now();
    source.parent.modifiedMilliseconds = now;
    destination.parent.modifiedMilliseconds = now;
    return Promise.resolve();
  } catch (error: unknown) {
    return Promise.reject(error);
  }
}

export function createWritableMemoryFileSystem(
  initialFiles?: Readonly<Record<string, string | Uint8Array>>,
): WritableFileSystem {
  const root = createDirectoryNode();
  populateInitialMemoryFiles(root, initialFiles);

  const readBytes = (path: string, options?: FileSystemReadOptions): Promise<Uint8Array> =>
    readMemoryFileBytes(root, path, options);
  const writeBytes = (
    path: string,
    bytes: Uint8Array,
    options?: FileSystemWriteOptions,
  ): Promise<void> => writeMemoryFileBytes(root, path, bytes, options);

  const openReadStream = (path: string): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          const bytes = await readBytes(path);
          if (bytes.byteLength > 0) {
            controller.enqueue(bytes);
          }
          controller.close();
        } catch (thrownError) {
          controller.error(thrownError);
        }
      },
    });

  return {
    async copyFile(fromPath: string, toPath: string): Promise<void> {
      const bytes = await readBytes(fromPath);
      await writeBytes(toPath, bytes);
    },
    createDirectory: (path: string, options?: FileSystemCreateDirectoryOptions): Promise<void> =>
      createMemoryDirectory(root, path, options),
    exists: (path: string): Promise<boolean> => {
      try {
        return Promise.resolve(lookupNode(root, splitNormalizedSegments(path)) !== null);
      } catch (error: unknown) {
        return Promise.reject(error);
      }
    },
    openReadStream,
    readBytes,
    readDirectory: (path = ""): AsyncIterableIterator<FileSystemEntry> =>
      iterateMemoryDirectory(root, path),
    readText: async (path: string, options?: FileSystemReadOptions): Promise<string> =>
      TEXT_DECODER.decode(await readBytes(path, options)),
    remove: (path: string, options?: FileSystemRemoveOptions): Promise<void> =>
      removeMemoryEntry(root, path, options),
    rename: (fromPath: string, toPath: string): Promise<void> =>
      renameMemoryEntry(root, fromPath, toPath),
    stat: (path: string): Promise<FileSystemMetadata> => statMemoryNode(root, path),
    writeBytes,
    writeText: (path: string, text: string, options?: FileSystemWriteOptions): Promise<void> =>
      writeBytes(path, TEXT_ENCODER.encode(text), options),
  };
}

/**
 * Creates a read-only in-memory `ReadableFileSystem` by wrapping
 * `createWritableMemoryFileSystem()` and exposing only its read-only surface.
 *
 * @param initialFiles Optional map of relative file paths to UTF-8 strings or `Uint8Array`s.
 * @returns Read-only in-memory `ReadableFileSystem`.
 *
 * @example
 * ```ts
 * import { createReadableMemoryFileSystem } from "ttunlov:io/memory";
 *
 * const readOnlyFS = createReadableMemoryFileSystem({
 *   "hello.txt": "world",
 * });
 * console.log(await readOnlyFS.readText("hello.txt"));
 * ```
 */
export function createReadableMemoryFileSystem(
  initialFiles?: Readonly<Record<string, string | Uint8Array>>,
): ReadableFileSystem {
  const { exists, openReadStream, readBytes, readDirectory, readText, stat } =
    createWritableMemoryFileSystem(initialFiles);
  return {
    exists,
    openReadStream,
    readBytes,
    readDirectory,
    readText,
    stat,
  };
}
