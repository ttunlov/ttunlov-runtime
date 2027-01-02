/**
 * Tests for `ttunlov:io/filesystem` flat async operations, file handles, watching, walking,
 * and disposable temporary entries.
 */
import { readStreamBytes } from "ttunlov:bytes/buffer";
import {
  FileSystemAlreadyExistsError,
  FileSystemInvalidStateError,
  FileSystemNotFoundError,
  FileSystemTooManyLinksError,
} from "ttunlov:io/errors";
import {
  copyFile,
  createDirectory,
  createSymbolicLink,
  createTemporaryDirectory,
  createTemporaryFile,
  ensureDirectory,
  exists,
  FILE_SYSTEM_EVENT_KIND,
  getPermissions,
  glob,
  linkStat,
  openFile,
  readBytes,
  readDirectory,
  readSymbolicLink,
  readText,
  realPath,
  remove,
  rename,
  setPermissions,
  stat,
  walkDirectory,
  watch,
  writeBytes,
  writeText,
} from "ttunlov:io/filesystem";
import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";
import { getOperatingSystem, OPERATING_SYSTEM } from "ttunlov:platform/operating-system";
import { join } from "ttunlov:platform/path";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

const isPOSIX =
  getOperatingSystem() === OPERATING_SYSTEM.linux ||
  getOperatingSystem() === OPERATING_SYSTEM.macos;

function delay(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

describe("ttunlov:io/filesystem", () => {
  test("readText, writeText, readBytes, writeBytes, and write options", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-fs-io-",
    });

    const textPath = join(temporaryDirectory.path, "greeting.txt");
    await writeText(textPath, "hello world");
    expect(await readText(textPath)).toBe("hello world");

    await writeText(textPath, "!", { append: true });
    expect(await readText(textPath)).toBe("hello world!");

    await writeText(textPath, "replaced", { truncate: true });
    expect(await readText(textPath)).toBe("replaced");

    await assertRejects(
      () => writeText(textPath, "duplicate", { createNew: true }),
      FileSystemAlreadyExistsError,
    );

    const binaryPath = join(temporaryDirectory.path, "bytes.bin");
    const payload = new Uint8Array([0, 1, 2, 127, 255]);
    await writeBytes(binaryPath, payload);
    expect(Array.from(await readBytes(binaryPath))).toEqual([0, 1, 2, 127, 255]);

    const abortController = new AbortController();
    abortController.abort(new Error("cancelled read"));
    await assertRejects(() => readText(textPath, { signal: abortController.signal }));
    await assertRejects(() => writeText(textPath, "nope", { signal: abortController.signal }));
  });

  test("openFile supports positional read/write, sync, stat, truncate, and streams", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-fs-handle-",
    });

    const filePath = join(temporaryDirectory.path, "handle.bin");
    await using handle = await openFile(filePath, {
      read: true,
      write: true,
      create: true,
      truncate: true,
    });

    expect(handle.path).toBe(filePath);
    expect(handle.disposed).toBe(false);

    const writtenCount = await handle.write(new Uint8Array([10, 20, 30, 40]), { offset: 0 });
    expect(writtenCount).toBe(4);
    await handle.sync();

    const metadata = await handle.stat();
    expect(metadata.kind).toBe(FILE_SYSTEM_ENTRY_KIND.file);
    expect(metadata.sizeBytes).toBe(4);

    const readBuffer = new Uint8Array(4);
    const readCount = await handle.read(readBuffer, { offset: 0 });
    expect(readCount).toBe(4);
    expect(Array.from(readBuffer)).toEqual([10, 20, 30, 40]);

    await handle.truncate(2);
    expect((await handle.stat()).sizeBytes).toBe(2);

    await handle[Symbol.asyncDispose]();
    expect(handle.disposed).toBe(true);
    await assertRejects(() => handle.stat(), FileSystemInvalidStateError);

    const streamPath = join(temporaryDirectory.path, "stream.bin");
    await using writeHandle = await openFile(streamPath, {
      write: true,
      create: true,
      truncate: true,
    });
    const writer = writeHandle.writable.getWriter();
    await writer.write(new Uint8Array([50, 60]));
    writer.releaseLock();
    await writeHandle[Symbol.asyncDispose]();

    await using readHandle = await openFile(streamPath, { read: true });
    const streamBytes = await readStreamBytes(readHandle.readable);
    expect(Array.from(streamBytes)).toEqual([50, 60]);
  });

  test("directories, copyFile, rename, remove, exists, stat, and realPath", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-fs-tree-",
    });

    const nestedDirectory = join(temporaryDirectory.path, "alpha", "beta");
    await createDirectory(nestedDirectory, { recursive: true });
    expect(await exists(nestedDirectory)).toBe(true);

    const sourcePath = join(nestedDirectory, "source.txt");
    const copyPath = join(nestedDirectory, "copy.txt");
    const renamedPath = join(nestedDirectory, "renamed.txt");

    await writeText(sourcePath, "content");
    await copyFile(sourcePath, copyPath);
    expect(await exists(copyPath)).toBe(true);
    expect(await readText(copyPath)).toBe("content");

    await rename(copyPath, renamedPath);
    expect(await exists(copyPath)).toBe(false);
    expect(await exists(renamedPath)).toBe(true);

    const directoryNames: string[] = [];
    for await (const entry of readDirectory(nestedDirectory)) {
      directoryNames.push(entry.name);
      expect(entry.kind).toBe(FILE_SYSTEM_ENTRY_KIND.file);
    }
    directoryNames.sort();
    expect(directoryNames).toEqual(["renamed.txt", "source.txt"]);

    const fileMetadata = await stat(sourcePath);
    expect(fileMetadata.kind).toBe(FILE_SYSTEM_ENTRY_KIND.file);
    expect(fileMetadata.sizeBytes).toBe(7);

    const canonicalPath = await realPath(sourcePath);
    expect(canonicalPath).toEndWith("source.txt");

    await remove(renamedPath);
    expect(await exists(renamedPath)).toBe(false);
    await remove(join(temporaryDirectory.path, "alpha"), { recursive: true });
    expect(await exists(nestedDirectory)).toBe(false);

    await assertRejects(
      () => readText(join(temporaryDirectory.path, "missing.txt")),
      FileSystemNotFoundError,
    );
  });

  test("POSIX permissions and symbolic link operations", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-fs-links-",
    });

    const targetPath = join(temporaryDirectory.path, "target.txt");
    await writeText(targetPath, "linked");

    if (isPOSIX) {
      await setPermissions(targetPath, 0o640);
      const updatedMode = await getPermissions(targetPath);
      expect(updatedMode & 0o777).toBe(0o640);
    }

    const linkPath = join(temporaryDirectory.path, "target.link");
    await createSymbolicLink(targetPath, linkPath);

    expect(await readSymbolicLink(linkPath)).toBe(targetPath);
    const linkMetadata = await linkStat(linkPath);
    expect(linkMetadata.kind).toBe(FILE_SYSTEM_ENTRY_KIND.symlink);

    const followedMetadata = await stat(linkPath);
    expect(followedMetadata.kind).toBe(FILE_SYSTEM_ENTRY_KIND.file);
  });

  test("watch observes file creation and stops on dispose or AbortSignal", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-fs-watch-",
    });

    const receivedKinds: string[] = [];
    const watcher = watch({
      paths: temporaryDirectory.path,
      recursive: false,
      onEvent(event) {
        receivedKinds.push(event.kind);
      },
    });

    try {
      await delay(40);
      await writeText(join(temporaryDirectory.path, "event.txt"), "ping");
      await delay(120);
    } finally {
      watcher[Symbol.dispose]();
    }

    expect(watcher.disposed).toBe(true);
    expect(receivedKinds.length).toBeGreaterThan(0);
    expect(
      receivedKinds.some(
        (kind) =>
          kind === FILE_SYSTEM_EVENT_KIND.created || kind === FILE_SYSTEM_EVENT_KIND.modified,
      ),
    ).toBe(true);

    const abortController = new AbortController();
    abortController.abort();
    const abortedWatcher = watch({
      paths: temporaryDirectory.path,
      signal: abortController.signal,
      onEvent() {
        // Already aborted before registration.
      },
    });
    expect(abortedWatcher.disposed).toBe(true);
  });

  test("walkDirectory honors filters, depth limits, and symlink cycle detection", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-fs-walk-",
    });

    const subDirectory = join(temporaryDirectory.path, "sub");
    const deepDirectory = join(subDirectory, "deep");
    const ignoredDirectory = join(temporaryDirectory.path, "ignored");
    await createDirectory(deepDirectory, { recursive: true });
    await createDirectory(ignoredDirectory, { recursive: true });
    await writeText(join(temporaryDirectory.path, "root.txt"), "r");
    await writeText(join(subDirectory, "mid.txt"), "m");
    await writeText(join(deepDirectory, "leaf.txt"), "l");
    await writeText(join(ignoredDirectory, "skip.txt"), "s");

    const allFiles: string[] = [];
    for await (const entry of walkDirectory(temporaryDirectory.path, {
      shouldDescend(directoryEntry) {
        return directoryEntry.name !== "ignored";
      },
    })) {
      allFiles.push(entry.name);
    }
    allFiles.sort();
    expect(allFiles).toEqual(["leaf.txt", "mid.txt", "root.txt"]);

    const shallowEntries: string[] = [];
    for await (const entry of walkDirectory(temporaryDirectory.path, {
      includeDirectories: true,
      maximumDepth: 0,
    })) {
      shallowEntries.push(entry.name);
    }
    shallowEntries.sort();
    expect(shallowEntries).toEqual(["ignored", "root.txt", "sub"]);

    await createSymbolicLink(temporaryDirectory.path, join(subDirectory, "cycle"));
    await assertRejects(async () => {
      for await (const entry of walkDirectory(temporaryDirectory.path, {
        followSymlinks: true,
      })) {
        expect(entry.name.length).toBeGreaterThan(0);
      }
    }, FileSystemTooManyLinksError);
  });

  test("createTemporaryFile creates and cleans up a unique file on dispose", async () => {
    let createdPath = "";
    {
      await using temporaryFile = await createTemporaryFile({
        prefix: "ttunlov-temp-file-",
        suffix: ".txt",
      });
      createdPath = temporaryFile.path;
      expect(createdPath).toContain("ttunlov-temp-file-");
      expect(createdPath).toEndWith(".txt");
      expect(await exists(createdPath)).toBe(true);
      await temporaryFile.handle.write(new TextEncoder().encode("temp"));
      await temporaryFile.handle.sync();
    }
    expect(await exists(createdPath)).toBe(false);
  });

  test("ensureDirectory creates nested directories, allows existing ones, and rejects file blockers", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-ensure-dir-",
    });
    const nested = join(temporaryDirectory.path, "a", "b", "c");
    await ensureDirectory(nested);
    expect(await exists(nested)).toBe(true);
    await ensureDirectory(nested);
    await ensureDirectory(".");
    await ensureDirectory("");

    const blocker = join(temporaryDirectory.path, "blocker");
    await writeText(blocker, "not a directory\n");
    await assertRejects(() => ensureDirectory(blocker), "Path exists and is not a directory:");
    await assertRejects(
      () => ensureDirectory(join(blocker, "nested")),
      "Failed to create directory",
    );
  });

  test("glob yields matching entries and honors baseDirectory and shouldDescend", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({ prefix: "ttunlov-glob-" });
    await Promise.all([
      ensureDirectory(join(temporaryDirectory.path, "src", "nested")),
      ensureDirectory(join(temporaryDirectory.path, "ignored")),
    ]);
    await Promise.all([
      writeText(join(temporaryDirectory.path, "src", "mod.ts"), "export {};\n"),
      writeText(join(temporaryDirectory.path, "src", "nested", "util.ts"), "export {};\n"),
      writeText(join(temporaryDirectory.path, "src", "notes.md"), "# notes\n"),
      writeText(join(temporaryDirectory.path, "ignored", "skip.ts"), "export {};\n"),
    ]);

    const matched: string[] = [];
    for await (const entry of glob(["**/*.ts"], {
      baseDirectory: temporaryDirectory.path,
      shouldDescend: (dir) => dir.name !== "ignored",
    })) {
      matched.push(entry.name);
    }
    expect(matched.toSorted()).toEqual(["mod.ts", "util.ts"]);
  });
});
