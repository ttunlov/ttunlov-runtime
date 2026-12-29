import * as EMBEDDED_FILE_SYSTEM from "ttunlov:io/embedded";
import { FileSystemError, FileSystemPathEscapeError } from "ttunlov:io/errors";
import * as LOGICAL_FILE_SYSTEM from "ttunlov:io/filesystem";
import { createReadableMemoryFileSystem, createWritableMemoryFileSystem } from "ttunlov:io/memory";
import {
  createOverlayVirtualFileSystem,
  createReadableVirtualFileSystem,
  createWritableVirtualFileSystem,
} from "ttunlov:io/vfs";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:io/vfs", () => {
  test("accepts ttunlov:io/embedded and ttunlov:io/filesystem module namespaces directly", async () => {
    const embeddedVFS = createReadableVirtualFileSystem({
      fileSystem: EMBEDDED_FILE_SYSTEM,
      path: "assets",
    });
    expect(embeddedVFS.rootPath).toBe("assets");

    await using temporaryDirectory = await LOGICAL_FILE_SYSTEM.createTemporaryDirectory({
      prefix: "ttunlov-vfs-",
    });

    const logicalVFS = createWritableVirtualFileSystem({
      fileSystem: LOGICAL_FILE_SYSTEM,
      path: temporaryDirectory.path,
    });

    await logicalVFS.createDirectory("public", { recursive: true });
    await logicalVFS.writeText("public/hello.txt", "from-disk");

    const publicReadOnly = logicalVFS.scope("public").toReadOnly();
    expect(await publicReadOnly.readText("hello.txt")).toBe("from-disk");
    expect("writeText" in publicReadOnly).toBe(false);

    const streamedChunks: Uint8Array[] = [];
    for await (const chunk of publicReadOnly.openReadStream("hello.txt")) {
      streamedChunks.push(chunk);
    }
    const firstChunk = streamedChunks[0];
    if (firstChunk === undefined) {
      throw new Error("Expected at least one streamed chunk");
    }
    expect(new TextDecoder().decode(firstChunk)).toBe("from-disk");
  });

  test("confines paths strictly within rootPath and rejects escape attempts", async () => {
    const memoryFS = createWritableMemoryFileSystem({
      "public/index.html": "<h1>ok</h1>",
      "secret.txt": "top-secret",
    });

    const publicVFS = createReadableVirtualFileSystem({
      fileSystem: memoryFS,
      path: "public",
    });

    expect(await publicVFS.readText("index.html")).toBe("<h1>ok</h1>");

    const entries: string[] = [];
    for await (const entry of publicVFS.readDirectory("")) {
      entries.push(`${entry.name}:${entry.path}`);
    }
    expect(entries).toEqual(["index.html:index.html"]);

    let caughtError: unknown = null;
    try {
      await publicVFS.readText("../secret.txt");
    } catch (error) {
      caughtError = error;
    }
    expect(caughtError instanceof FileSystemError).toBe(true);
    expect(caughtError instanceof FileSystemPathEscapeError).toBe(true);
  });

  test("createOverlayVirtualFileSystem shadows lower layers and merges directories", async () => {
    const topLayer = createReadableVirtualFileSystem({
      fileSystem: createReadableMemoryFileSystem({
        "assets/app.js": "top-app",
        "assets/extra.js": "top-extra",
      }),
    });
    const baseLayer = createReadableVirtualFileSystem({
      fileSystem: createReadableMemoryFileSystem({
        "assets/app.js": "base-app",
        "assets/base.js": "base-only",
      }),
    });

    const overlay = createOverlayVirtualFileSystem([topLayer, baseLayer]).scope("assets");

    expect(await overlay.readText("app.js")).toBe("top-app");
    expect(await overlay.readText("base.js")).toBe("base-only");
    expect(await overlay.readText("extra.js")).toBe("top-extra");

    const names: string[] = [];
    for await (const entry of overlay.readDirectory("")) {
      names.push(entry.name);
    }
    expect(names.toSorted()).toEqual(["app.js", "base.js", "extra.js"]);
  });
});
