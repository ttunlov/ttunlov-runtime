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
    const next: MemoryNode | undefined = current.children.get(segments[index]!);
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
    const segment = segments[index]!;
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

  return {
    name: segments[segments.length - 1]!,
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
export function createWritableMemoryFileSystem(
  initialFiles?: Readonly<Record<string, string | Uint8Array>>,
): WritableFileSystem {
  const root = createDirectoryNode();

  if (initialFiles !== undefined) {
    const entries = Object.entries(initialFiles);
    for (let index = 0; index < entries.length; index += 1) {
      const [filePath, contents] = entries[index]!;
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

  const exists = async (path: string): Promise<boolean> => {
    const segments = splitNormalizedSegments(path);
    return lookupNode(root, segments) !== null;
  };

  const stat = async (path: string): Promise<FileSystemMetadata> => {
    const segments = splitNormalizedSegments(path);
    const node = lookupNode(root, segments);
    if (node === null) {
      throw new FileSystemNotFoundError(`Entry not found: ${path}`);
    }
    return {
      kind:
        node.kind === "directory" ? FILE_SYSTEM_ENTRY_KIND.directory : FILE_SYSTEM_ENTRY_KIND.file,
      modifiedMilliseconds: node.modifiedMilliseconds,
      sizeBytes: node.kind === "file" ? node.bytes.byteLength : 0,
    };
  };

  const readBytes = async (path: string, options?: FileSystemReadOptions): Promise<Uint8Array> => {
    assertNotAborted(options?.signal, () => new FileSystemAbortedError("Operation aborted"));
    const segments = splitNormalizedSegments(path);
    const node = lookupNode(root, segments);
    if (node === null) {
      throw new FileSystemNotFoundError(`File not found: ${path}`);
    }
    if (node.kind !== "file") {
      throw new FileSystemIsDirectoryError(`Path is a directory: ${path}`);
    }
    return cloneBytes(node.bytes);
  };

  const readText = async (path: string, options?: FileSystemReadOptions): Promise<string> => {
    const bytes = await readBytes(path, options);
    return TEXT_DECODER.decode(bytes);
  };

  const openReadStream = (path: string): ReadableStream<Uint8Array> => {
    return new ReadableStream<Uint8Array>({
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
  };

  const readDirectory = async function* (path = ""): AsyncIterableIterator<FileSystemEntry> {
    const segments = splitNormalizedSegments(path);
    const node = lookupNode(root, segments);
    if (node === null) {
      throw new FileSystemNotFoundError(`Directory not found: ${path}`);
    }
    if (node.kind !== "directory") {
      throw new FileSystemNotDirectoryError(`Path is not a directory: ${path}`);
    }

    const prefix = segments.join("/");
    const names = Array.from(node.children.keys()).sort();
    for (let index = 0; index < names.length; index += 1) {
      const name = names[index]!;
      const child = node.children.get(name)!;
      yield {
        kind:
          child.kind === "directory"
            ? FILE_SYSTEM_ENTRY_KIND.directory
            : FILE_SYSTEM_ENTRY_KIND.file,
        name,
        path: prefix.length > 0 ? `${prefix}/${name}` : name,
      };
    }
  };

  const writeBytes = async (
    path: string,
    bytes: Uint8Array,
    options?: FileSystemWriteOptions,
  ): Promise<void> => {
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
      return;
    }

    parent.children.set(name, {
      bytes: cloneBytes(bytes),
      kind: "file",
      modifiedMilliseconds: now,
    });
    parent.modifiedMilliseconds = now;
  };

  const writeText = async (
    path: string,
    text: string,
    options?: FileSystemWriteOptions,
  ): Promise<void> => {
    await writeBytes(path, TEXT_ENCODER.encode(text), options);
  };

  const createDirectory = async (
    path: string,
    options?: FileSystemCreateDirectoryOptions,
  ): Promise<void> => {
    const segments = splitNormalizedSegments(path);
    if (segments.length === 0) {
      return;
    }

    const isRecursive = options?.recursive === true;
    const { name, parent } = resolveParentDirectory(root, segments, isRecursive);
    const existing = parent.children.get(name);

    if (existing !== undefined) {
      if (existing.kind === "directory" && isRecursive) {
        return;
      }
      throw new FileSystemAlreadyExistsError(`Entry already exists: ${path}`);
    }

    parent.children.set(name, createDirectoryNode());
    parent.modifiedMilliseconds = Date.now();
  };

  const remove = async (path: string, options?: FileSystemRemoveOptions): Promise<void> => {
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
  };

  const rename = async (fromPath: string, toPath: string): Promise<void> => {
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
  };

  const copyFile = async (fromPath: string, toPath: string): Promise<void> => {
    const bytes = await readBytes(fromPath);
    await writeBytes(toPath, bytes);
  };

  return {
    copyFile,
    createDirectory,
    exists,
    openReadStream,
    readBytes,
    readDirectory,
    readText,
    remove,
    rename,
    stat,
    writeBytes,
    writeText,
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
