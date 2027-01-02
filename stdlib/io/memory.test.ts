import { FileSystemError, FileSystemNotEmptyError } from "ttunlov:io/errors";
import { createReadableMemoryFileSystem, createWritableMemoryFileSystem } from "ttunlov:io/memory";
import { assertIsError } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:io/memory", () => {
  test("createWritableMemoryFileSystem supports full CRUD, streaming, and directory listing", async () => {
    const memoryFS = createWritableMemoryFileSystem({
      "public/index.html": "<h1>Hello</h1>",
      "public/data.bin": new Uint8Array([1, 2, 3]),
    });

    expect(await memoryFS.exists("public/index.html")).toBe(true);
    expect(await memoryFS.readText("public/index.html")).toBe("<h1>Hello</h1>");
    expect(Array.from(await memoryFS.readBytes("public/data.bin"))).toEqual([1, 2, 3]);

    const streamBytes: number[] = [];
    for await (const chunk of memoryFS.openReadStream("public/data.bin")) {
      streamBytes.push(...chunk);
    }
    expect(streamBytes).toEqual([1, 2, 3]);

    const stat = await memoryFS.stat("public/data.bin");
    expect(stat.kind).toBe("file");
    expect(stat.sizeBytes).toBe(3);

    await memoryFS.createDirectory("notes/nested", { recursive: true });
    await memoryFS.writeText("notes/nested/a.txt", "alpha");
    await memoryFS.writeText("notes/nested/a.txt", "-beta", { append: true });
    expect(await memoryFS.readText("notes/nested/a.txt")).toBe("alpha-beta");

    await memoryFS.copyFile("notes/nested/a.txt", "notes/nested/b.txt");
    await memoryFS.rename("notes/nested/b.txt", "notes/nested/c.txt");
    expect(await memoryFS.exists("notes/nested/b.txt")).toBe(false);
    expect(await memoryFS.readText("notes/nested/c.txt")).toBe("alpha-beta");

    const entries: string[] = [];
    for await (const entry of memoryFS.readDirectory("notes/nested")) {
      entries.push(`${entry.kind}:${entry.name}:${entry.path}`);
    }
    expect(entries).toEqual(["file:a.txt:notes/nested/a.txt", "file:c.txt:notes/nested/c.txt"]);

    let removeError: unknown = null;
    try {
      await memoryFS.remove("notes");
    } catch (error) {
      removeError = error;
    }
    assertIsError(removeError, FileSystemError);
    assertIsError(removeError, FileSystemNotEmptyError);

    await memoryFS.remove("notes", { recursive: true });
    expect(await memoryFS.exists("notes")).toBe(false);
  });

  test("createReadableMemoryFileSystem exposes only read-only methods", async () => {
    const readOnlyFS = createReadableMemoryFileSystem({
      "readme.txt": "read only",
    });

    expect(await readOnlyFS.readText("readme.txt")).toBe("read only");
    expect("writeText" in readOnlyFS).toBe(false);
    expect("remove" in readOnlyFS).toBe(false);
  });
});
