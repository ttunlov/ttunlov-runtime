/**
 * Pure in-memory `WritableFileSystem` and
 * `ReadableFileSystem` implementations (`createWritableMemoryFileSystem`,
 * `createReadableMemoryFileSystem`).
 *
 * @module ttunlov:io/memory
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
import { concatBytes, copyBytes } from "ttunlov:bytes/buffer";
import {
  decodeBytes as decodeUTF8Bytes,
  encodeText as encodeUTF8Text,
} from "ttunlov:encoding/utf8";
import { assertNotAborted } from "ttunlov:io/_internal/errors";
import { splitRelativePathSegments } from "ttunlov:io/_internal/paths";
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

interface MemoryDirectoryTree {
  readonly lookupNode: (segments: readonly string[]) => MemoryNode | null;
  readonly resolveParentDirectory: (
    segments: readonly string[],
    createMissing: boolean,
  ) => { readonly name: string; readonly parent: MemoryDirectoryNode };
}

function createMemoryDirectoryTree(
  initialFiles: Readonly<Record<string, string | Readonly<Uint8Array>>> | undefined,
): MemoryDirectoryTree {
  const root = createDirectoryNode();

  const lookupNode = (segments: readonly string[]): MemoryNode | null => {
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
  };

  const resolveParentDirectory = (
    segments: readonly string[],
    createMissing: boolean,
  ): { readonly name: string; readonly parent: MemoryDirectoryNode } => {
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
    return { name, parent: current };
  };

  if (initialFiles !== undefined) {
    for (const [filePath, contents] of Object.entries(initialFiles)) {
      const segments = splitNormalizedSegments(filePath);
      const { name, parent } = resolveParentDirectory(segments, true);
      const bytes = typeof contents === "string" ? encodeUTF8Text(contents) : copyBytes(contents);
      parent.children.set(name, {
        bytes,
        kind: "file",
        modifiedMilliseconds: Date.now(),
      });
    }
  }

  return { lookupNode, resolveParentDirectory };
}

function readMemoryFileBytes(
  tree: MemoryDirectoryTree,
  path: string,
  options?: FileSystemReadOptions,
): Promise<Uint8Array> {
  try {
    assertNotAborted(options?.signal, () => new FileSystemAbortedError("Operation aborted"));
    const segments = splitNormalizedSegments(path);
    const node = tree.lookupNode(segments);
    if (node === null) {
      throw new FileSystemNotFoundError(`File not found: ${path}`);
    }
    if (node.kind !== "file") {
      throw new FileSystemIsDirectoryError(`Path is a directory: ${path}`);
    }
    return Promise.resolve(copyBytes(node.bytes));
  } catch (error: unknown) {
    return Promise.reject(
      error instanceof Error ? error : new Error("Failed to read memory file", { cause: error }),
    );
  }
}

function writeMemoryFileBytes(
  tree: MemoryDirectoryTree,
  path: string,
  bytes: Readonly<Uint8Array>,
  options?: FileSystemWriteOptions,
): Promise<void> {
  try {
    assertNotAborted(options?.signal, () => new DOMException("Aborted", "AbortError"));

    const segments = splitNormalizedSegments(path);
    const { name, parent } = tree.resolveParentDirectory(segments, false);
    const existing = parent.children.get(name);

    if (existing !== undefined && existing.kind === "directory") {
      throw new FileSystemIsDirectoryError(`Path is a directory: ${path}`);
    }
    if (options?.createNew === true && existing !== undefined) {
      throw new FileSystemAlreadyExistsError(`File already exists: ${path}`);
    }
    if (options?.create === false && existing === undefined) {
      throw new FileSystemNotFoundError(`File not found: ${path}`);
    }

    const now = Date.now();
    if (options?.append === true && existing !== undefined) {
      existing.bytes = concatBytes([existing.bytes, bytes]);
      existing.modifiedMilliseconds = now;
      return Promise.resolve();
    }

    parent.children.set(name, {
      bytes: copyBytes(bytes),
      kind: "file",
      modifiedMilliseconds: now,
    });
    parent.modifiedMilliseconds = now;
    return Promise.resolve();
  } catch (error: unknown) {
    return Promise.reject(
      error instanceof Error ? error : new Error("Failed to write memory file", { cause: error }),
    );
  }
}

function iterateMemoryDirectory(
  tree: MemoryDirectoryTree,
  path: string,
): AsyncIterableIterator<FileSystemEntry> {
  let initialized = false;
  let prefix = "";
  let names: string[] = [];
  let node: MemoryDirectoryNode | null = null;
  let index = 0;

  return {
    [Symbol.asyncIterator](): AsyncIterableIterator<FileSystemEntry> {
      return this;
    },
    next(): Promise<IteratorResult<FileSystemEntry>> {
      try {
        if (!initialized) {
          initialized = true;
          const segments = splitNormalizedSegments(path);
          const lookedUp = tree.lookupNode(segments);
          if (lookedUp === null) {
            throw new FileSystemNotFoundError(`Directory not found: ${path}`);
          }
          if (lookedUp.kind !== "directory") {
            throw new FileSystemNotDirectoryError(`Path is not a directory: ${path}`);
          }
          node = lookedUp;
          prefix = segments.join("/");
          names = Array.from(lookedUp.children.keys()).toSorted();
        }
        if (node === null) {
          return Promise.resolve({ done: true, value: undefined });
        }
        while (index < names.length) {
          const name = names[index];
          index += 1;
          if (name === undefined) {
            continue;
          }
          const child = node.children.get(name);
          if (child === undefined) {
            continue;
          }
          return Promise.resolve({
            done: false,
            value: {
              kind:
                child.kind === "directory"
                  ? FILE_SYSTEM_ENTRY_KIND.directory
                  : FILE_SYSTEM_ENTRY_KIND.file,
              name,
              path: prefix.length > 0 ? `${prefix}/${name}` : name,
            },
          });
        }
        return Promise.resolve({ done: true, value: undefined });
      } catch (error: unknown) {
        return Promise.reject(
          error instanceof Error
            ? error
            : new Error("Failed to read memory directory", { cause: error }),
        );
      }
    },
  };
}

function statMemoryNode(tree: MemoryDirectoryTree, path: string): Promise<FileSystemMetadata> {
  try {
    const segments = splitNormalizedSegments(path);
    const node = tree.lookupNode(segments);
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
    return Promise.reject(
      error instanceof Error ? error : new Error("Failed to stat memory entry", { cause: error }),
    );
  }
}

function createMemoryDirectory(
  tree: MemoryDirectoryTree,
  path: string,
  options?: FileSystemCreateDirectoryOptions,
): Promise<void> {
  try {
    const segments = splitNormalizedSegments(path);
    if (segments.length === 0) {
      return Promise.resolve();
    }

    const isRecursive = options?.recursive === true;
    const { name, parent } = tree.resolveParentDirectory(segments, isRecursive);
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
    return Promise.reject(
      error instanceof Error
        ? error
        : new Error("Failed to create memory directory", { cause: error }),
    );
  }
}

function removeMemoryEntry(
  tree: MemoryDirectoryTree,
  path: string,
  options?: FileSystemRemoveOptions,
): Promise<void> {
  try {
    const segments = splitNormalizedSegments(path);
    const { name, parent } = tree.resolveParentDirectory(segments, false);
    const existing = parent.children.get(name);

    if (existing === undefined) {
      throw new FileSystemNotFoundError(`Entry not found: ${path}`);
    }
    if (
      existing.kind === "directory" &&
      existing.children.size > 0 &&
      options?.recursive !== true
    ) {
      throw new FileSystemNotEmptyError(`Directory is not empty: ${path}`);
    }

    parent.children.delete(name);
    parent.modifiedMilliseconds = Date.now();
    return Promise.resolve();
  } catch (error: unknown) {
    return Promise.reject(
      error instanceof Error ? error : new Error("Failed to remove memory entry", { cause: error }),
    );
  }
}

function renameMemoryEntry(
  tree: MemoryDirectoryTree,
  fromPath: string,
  toPath: string,
): Promise<void> {
  try {
    const fromSegments = splitNormalizedSegments(fromPath);
    const toSegments = splitNormalizedSegments(toPath);
    const source = tree.resolveParentDirectory(fromSegments, false);
    const node = source.parent.children.get(source.name);

    if (node === undefined) {
      throw new FileSystemNotFoundError(`Entry not found: ${fromPath}`);
    }

    const destination = tree.resolveParentDirectory(toSegments, false);
    destination.parent.children.set(destination.name, node);
    source.parent.children.delete(source.name);
    const now = Date.now();
    source.parent.modifiedMilliseconds = now;
    destination.parent.modifiedMilliseconds = now;
    return Promise.resolve();
  } catch (error: unknown) {
    return Promise.reject(
      error instanceof Error ? error : new Error("Failed to rename memory entry", { cause: error }),
    );
  }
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
export function createWritableMemoryFileSystem(
  initialFiles?: Readonly<Record<string, string | Readonly<Uint8Array>>>,
): WritableFileSystem {
  const tree = createMemoryDirectoryTree(initialFiles);

  const readBytes = (path: string, options?: FileSystemReadOptions): Promise<Uint8Array> =>
    readMemoryFileBytes(tree, path, options);
  const writeBytes = (
    path: string,
    bytes: Readonly<Uint8Array>,
    options?: FileSystemWriteOptions,
  ): Promise<void> => writeMemoryFileBytes(tree, path, bytes, options);

  const openReadStream = (path: string): ReadableStream<Uint8Array> =>
    new ReadableStream<Uint8Array>({
      async start(controller) {
        const bytes = await readBytes(path);
        if (bytes.byteLength > 0) {
          controller.enqueue(bytes);
        }
        controller.close();
      },
    });

  return {
    async copyFile(fromPath: string, toPath: string): Promise<void> {
      const bytes = await readBytes(fromPath);
      await writeBytes(toPath, bytes);
    },
    createDirectory: (path: string, options?: FileSystemCreateDirectoryOptions): Promise<void> =>
      createMemoryDirectory(tree, path, options),
    exists: (path: string): Promise<boolean> => {
      try {
        return Promise.resolve(tree.lookupNode(splitNormalizedSegments(path)) !== null);
      } catch (error: unknown) {
        return Promise.reject(
          error instanceof Error
            ? error
            : new Error("Failed to check memory entry existence", { cause: error }),
        );
      }
    },
    openReadStream,
    readBytes,
    readDirectory: (path = ""): AsyncIterableIterator<FileSystemEntry> =>
      iterateMemoryDirectory(tree, path),
    readText: async (path: string, options?: FileSystemReadOptions): Promise<string> =>
      decodeUTF8Bytes(await readBytes(path, options), { fatal: false }),
    remove: (path: string, options?: FileSystemRemoveOptions): Promise<void> =>
      removeMemoryEntry(tree, path, options),
    rename: (fromPath: string, toPath: string): Promise<void> =>
      renameMemoryEntry(tree, fromPath, toPath),
    stat: (path: string): Promise<FileSystemMetadata> => statMemoryNode(tree, path),
    writeBytes,
    writeText: (path: string, text: string, options?: FileSystemWriteOptions): Promise<void> =>
      writeBytes(path, encodeUTF8Text(text), options),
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
  initialFiles?: Readonly<Record<string, string | Readonly<Uint8Array>>>,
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
