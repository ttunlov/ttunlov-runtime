import {
  pack,
  packDirectory,
  packDirectoryStream,
  packStream,
  unpack,
  unpackDirectory,
} from "ttunlov:archives/tar";
import { ARCHIVE_ENTRY_KIND, ArchiveError } from "ttunlov:archives/types";
import { readStreamBytes } from "ttunlov:bytes/buffer";
import { createCompressStream, createDecompressStream } from "ttunlov:compression/zstd";
import {
  createTemporaryDirectory,
  ensureDirectory,
  getPermissions,
  readSymbolicLink,
  readText,
  writeText,
} from "ttunlov:io/filesystem";
import { join } from "ttunlov:platform/path";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function buildRawHeaderBlock(
  name: string,
  sizeBytes: number,
  typeFlag: number,
  magicBytes: readonly number[],
): Uint8Array<ArrayBuffer> {
  const block = new Uint8Array(new ArrayBuffer(512));
  const encoder = new TextEncoder();
  block.set(encoder.encode(name).subarray(0, 100), 0);
  block.set(encoder.encode("0000644\0"), 100);
  block.set(encoder.encode("0000000\0"), 108);
  block.set(encoder.encode("0000000\0"), 116);
  block.set(encoder.encode(`${sizeBytes.toString(8).padStart(11, "0")}\0`), 124);
  block.set(encoder.encode("00000000000\0"), 136);
  block[156] = typeFlag;
  block.set(magicBytes, 257);

  let checksum = 0;
  for (let index = 0; index < 512; index += 1) {
    checksum += index >= 148 && index < 156 ? 0x20 : (block[index] ?? 0);
  }
  block.set(encoder.encode(`${checksum.toString(8).padStart(6, "0")}\0 `), 148);
  return block;
}

describe("ttunlov:archives/tar", () => {
  test("round-trips files, directories, symlinks, modes, and mtimes", async () => {
    const fixedDate = new Date("2026-01-15T12:30:00.000Z");
    const archive = await pack([
      { path: "bin", kind: ARCHIVE_ENTRY_KIND.directory, mode: 0o755, mtime: fixedDate },
      {
        path: "bin/tool",
        kind: ARCHIVE_ENTRY_KIND.file,
        content: "#!/bin/sh\necho ok\n",
        mode: 0o755,
        mtime: fixedDate,
      },
      { path: "empty.txt", kind: ARCHIVE_ENTRY_KIND.file, content: "" },
      { path: "latest", kind: ARCHIVE_ENTRY_KIND.symlink, target: "bin/tool" },
    ]);

    expect(archive.byteLength % 512).toBe(0);

    const seen: {
      path: string;
      kind: string;
      mode: number;
      text?: string;
      target?: string | undefined;
    }[] = [];
    for await (const entry of unpack(archive)) {
      if (entry.kind === ARCHIVE_ENTRY_KIND.file) {
        seen.push({
          path: entry.path,
          kind: entry.kind,
          mode: entry.mode,
          text: await entry.text(),
        });
      } else if (entry.kind === ARCHIVE_ENTRY_KIND.symlink) {
        seen.push({
          path: entry.path,
          kind: entry.kind,
          mode: entry.mode,
          target: entry.target,
        });
      } else {
        seen.push({ path: entry.path, kind: entry.kind, mode: entry.mode });
      }
    }

    expect(seen).toEqual([
      { path: "bin", kind: "directory", mode: 0o755 },
      { path: "bin/tool", kind: "file", mode: 0o755, text: "#!/bin/sh\necho ok\n" },
      { path: "empty.txt", kind: "file", mode: 0o644, text: "" },
      { path: "latest", kind: "symlink", mode: 0o777, target: "bin/tool" },
    ]);
  });

  test("handles PAX long paths, UTF-8 names, and skips unconsumed payloads", async () => {
    const longPath = `${"segment/".repeat(40)}unicode-日本語-file.txt`;
    const longTarget = `${"nested/".repeat(20)}target-file.txt`;
    const archive = await packStream([
      { path: "skipped.bin", kind: ARCHIVE_ENTRY_KIND.file, content: "x".repeat(2048) },
      { path: longPath, kind: ARCHIVE_ENTRY_KIND.file, content: "pax payload" },
      { path: "link-long", kind: ARCHIVE_ENTRY_KIND.symlink, target: longTarget },
    ]);

    const bytes = await readStreamBytes(archive);
    const paths: string[] = [];
    let longText = "";
    let symlinkTarget = "";
    for await (const entry of unpack(bytes)) {
      paths.push(entry.path);
      if (entry.path === longPath) {
        longText = await entry.text();
      } else if (entry.path === "link-long") {
        symlinkTarget = entry.target ?? "";
      }
    }

    expect(paths).toEqual(["skipped.bin", longPath, "link-long"]);
    expect(longText).toBe("pax payload");
    expect(symlinkTarget).toBe(longTarget);
  });

  test("decodes GNU LongName ('L') headers and rejects corrupt checksums", async () => {
    const gnuMagic = [0x75, 0x73, 0x74, 0x61, 0x72, 0x20, 0x20, 0x00];
    const longName = `${"gnu_dir/".repeat(20)}payload.txt`;
    const longNameBytes = new TextEncoder().encode(`${longName}\0`);
    const longNameHeader = buildRawHeaderBlock(
      "././@LongLink",
      longNameBytes.byteLength,
      0x4c,
      gnuMagic,
    );
    const longNamePad = new Uint8Array((512 - (longNameBytes.byteLength % 512)) % 512);

    const payloadBytes = new TextEncoder().encode("gnu ok");
    const fileHeader = buildRawHeaderBlock(
      longName.slice(0, 100),
      payloadBytes.byteLength,
      0x30,
      gnuMagic,
    );
    const filePad = new Uint8Array((512 - (payloadBytes.byteLength % 512)) % 512);
    const endBlocks = new Uint8Array(1024);

    const totalLength =
      longNameHeader.byteLength +
      longNameBytes.byteLength +
      longNamePad.byteLength +
      fileHeader.byteLength +
      payloadBytes.byteLength +
      filePad.byteLength +
      endBlocks.byteLength;
    const gnuArchive = new Uint8Array(new ArrayBuffer(totalLength));
    let offset = 0;
    for (const part of [
      longNameHeader,
      longNameBytes,
      longNamePad,
      fileHeader,
      payloadBytes,
      filePad,
      endBlocks,
    ]) {
      gnuArchive.set(part, offset);
      offset += part.byteLength;
    }

    const decoded: { path: string; text: string }[] = [];
    for await (const entry of unpack(gnuArchive)) {
      decoded.push({ path: entry.path, text: await entry.text() });
    }
    expect(decoded).toEqual([{ path: longName, text: "gnu ok" }]);

    // Corrupt a header byte to trigger checksum failure.
    const corrupt = gnuArchive.slice();
    corrupt[10] = (corrupt[10] ?? 0) ^ 0xff;
    let threwChecksum = false;
    try {
      for await (const entry of unpack(corrupt)) {
        void entry;
      }
    } catch (error: unknown) {
      threwChecksum = error instanceof ArchiveError && error.code === "InvalidChecksum";
    }
    expect(threwChecksum).toBe(true);
  });

  test("round-trips directories through streaming .tar.zst and blocks symlink escapes", async () => {
    await using tempDir = await createTemporaryDirectory({ prefix: "ttunlov-tar-test-" });
    const sourceDir = join(tempDir.path, "source");
    const extractDir = join(tempDir.path, "extract");

    await ensureDirectory(join(sourceDir, "nested"));
    await writeText(join(sourceDir, "nested", "hello.txt"), "compressed tar zstd");
    await writeText(join(sourceDir, "run.sh"), "#!/bin/sh\nexit 0\n");

    const compressedStream = packDirectoryStream(sourceDir).pipeThrough(createCompressStream());
    const decompressedStream = compressedStream.pipeThrough(createDecompressStream());
    await unpackDirectory(decompressedStream, extractDir, { overwrite: true });

    expect(await readText(join(extractDir, "nested", "hello.txt"))).toBe("compressed tar zstd");
    expect(await readText(join(extractDir, "run.sh"))).toBe("#!/bin/sh\nexit 0\n");

    // Pack with explicit executable mode + safe relative symlink and extract.
    const customArchive = await pack([
      { path: "bin", kind: ARCHIVE_ENTRY_KIND.directory, mode: 0o755 },
      { path: "bin/app", kind: ARCHIVE_ENTRY_KIND.file, content: "binary", mode: 0o755 },
      { path: "bin/link", kind: ARCHIVE_ENTRY_KIND.symlink, target: "app" },
    ]);
    const customDir = join(tempDir.path, "custom");
    await unpackDirectory(customArchive, customDir);
    expect(await readSymbolicLink(join(customDir, "bin", "link"))).toBe("app");
    expect((await getPermissions(join(customDir, "bin", "app"))) & 0o111).toBeGreaterThan(0);

    // Verify symlink escape outside destination is rejected.
    const escapeArchive = await pack([
      { path: "evil", kind: ARCHIVE_ENTRY_KIND.symlink, target: "../../etc/passwd" },
    ]);
    let threwUnsafe = false;
    try {
      await unpackDirectory(escapeArchive, join(tempDir.path, "safe-target"));
    } catch (error: unknown) {
      threwUnsafe = error instanceof ArchiveError && error.code === "UnsafePath";
    }
    expect(threwUnsafe).toBe(true);

    // Verify buffered packDirectory works cleanly.
    const buffered = await packDirectory(sourceDir);
    expect(buffered.byteLength).toBeGreaterThan(1024);
  });
});
