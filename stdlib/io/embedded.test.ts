/**
 * Tests for `ttunlov:io/embedded` read-only VFSAR archive access and compile-time checks.
 */
import {
  createDirectory,
  createSymbolicLink,
  createTemporaryDirectory,
  exists,
  writeText,
} from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:io/embedded", () => {
  test("compiled archives read nested assets, metadata, streams, empty views, and reject invalid paths and cycles", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-embedded-suite-",
    });

    const binaryPath = getTtunlovBinaryPath();

    const populatedDirectory = join(temporaryDirectory.path, "populated");
    const emptyDirectory = join(temporaryDirectory.path, "empty");
    const cycleDirectory = join(temporaryDirectory.path, "cycle");
    await Promise.all([
      createDirectory(populatedDirectory, { recursive: true }),
      createDirectory(emptyDirectory, { recursive: true }),
      createDirectory(cycleDirectory, { recursive: true }),
    ]);

    // Case 1: populated --embed-directory archive
    const assetsDirectory = join(populatedDirectory, "assets");
    await createDirectory(join(assetsDirectory, "nested", "deep"), { recursive: true });
    await writeText(join(assetsDirectory, "greeting.txt"), "hello vfsar");
    await writeText(join(assetsDirectory, "nested", "deep", "config.json"), '{"ok":true}');

    const populatedEntryPath = join(populatedDirectory, "populated.ts");
    const populatedBinaryPath = join(populatedDirectory, "populated_app");
    await writeText(
      populatedEntryPath,
      [
        'import { exists, openReadStream, readBytes, readDirectory, readText, stat } from "ttunlov:io/embedded";',
        'import { FileSystemNotFoundError, FileSystemTypeMismatchError } from "ttunlov:io/errors";',
        'import { FILE_SYSTEM_ENTRY_KIND } from "ttunlov:io/types";',
        'const greetingText = await readText("greeting.txt");',
        'const greetingBytes = await readBytes("greeting.txt");',
        'const configText = await readText("nested/deep/config.json");',
        'const greetingMeta = await stat("greeting.txt");',
        'const nestedMeta = await stat("nested");',
        'const hasGreeting = await exists("greeting.txt");',
        'const hasMissing = await exists("missing.txt");',
        "const rootEntries: string[] = [];",
        "for await (const entry of readDirectory()) {",
        "  rootEntries.push(`${entry.name}:${entry.kind}`);",
        "}",
        "rootEntries.sort();",
        'const reader = openReadStream("greeting.txt").getReader();',
        "let streamByteLength = 0;",
        "while (true) {",
        "  const chunk = await reader.read();",
        "  if (chunk.done) { break; }",
        "  streamByteLength += chunk.value.byteLength;",
        "}",
        "reader.releaseLock();",
        "let missingThrew = false;",
        "try {",
        '  await readText("does-not-exist.txt");',
        "} catch (error: unknown) {",
        "  missingThrew = error instanceof FileSystemNotFoundError;",
        "}",
        "let directoryReadThrew = false;",
        "try {",
        '  await readText("nested");',
        "} catch (error: unknown) {",
        "  directoryReadThrew = error instanceof FileSystemTypeMismatchError;",
        "}",
        "let traversalThrew = false;",
        "try {",
        '  await readText("../secret.txt");',
        "} catch (error: unknown) {",
        "  traversalThrew = error instanceof TypeError;",
        "}",
        "console.log([",
        "  greetingText,",
        "  greetingBytes.byteLength,",
        "  configText,",
        "  greetingMeta.kind === FILE_SYSTEM_ENTRY_KIND.file,",
        "  greetingMeta.sizeBytes,",
        "  nestedMeta.kind === FILE_SYSTEM_ENTRY_KIND.directory,",
        "  hasGreeting,",
        "  hasMissing,",
        '  rootEntries.join(","),',
        "  streamByteLength,",
        "  missingThrew,",
        "  directoryReadThrew,",
        "  traversalThrew,",
        '].join("|"));',
        "",
      ].join("\n"),
    );

    // Case 2: omitted --embed-directory returns empty read-only view
    const emptyEntryPath = join(emptyDirectory, "empty.ts");
    const emptyBinaryPath = join(emptyDirectory, "empty_app");
    await writeText(
      emptyEntryPath,
      [
        'import { exists, readDirectory } from "ttunlov:io/embedded";',
        "let count = 0;",
        "for await (const entry of readDirectory()) {",
        "  if (entry.name.length >= 0) { count += 1; }",
        "}",
        'const hasFile = await exists("x.txt");',
        "console.log(`${count}:${hasFile}`);",
        "",
      ].join("\n"),
    );

    // Case 3: symlink cycle fails compilation
    const cycleAssetsDirectory = join(cycleDirectory, "cycle_assets");
    const cycleSubDirectory = join(cycleAssetsDirectory, "sub");
    await createDirectory(cycleSubDirectory, { recursive: true });
    await createSymbolicLink(cycleAssetsDirectory, join(cycleSubDirectory, "loop"));
    const cycleEntryPath = join(cycleDirectory, "cycle.ts");
    const cycleBinaryPath = join(cycleDirectory, "cycle_should_not_exist");
    await writeText(cycleEntryPath, 'console.log("never");\n');

    const templateArgs = await getHostTemplateDirectoryArguments();
    const [populatedCompile, emptyCompile, cycleCompile] = await Promise.all([
      exec(binaryPath, {
        arguments: [
          "compile",
          ...templateArgs,
          populatedEntryPath,
          "--embed-directory",
          assetsDirectory,
          "--output",
          populatedBinaryPath,
        ],
      }),
      exec(binaryPath, {
        arguments: ["compile", ...templateArgs, emptyEntryPath, "--output", emptyBinaryPath],
      }),
      exec(binaryPath, {
        arguments: [
          "compile",
          ...templateArgs,
          cycleEntryPath,
          "--embed-directory",
          cycleAssetsDirectory,
          "--output",
          cycleBinaryPath,
        ],
      }),
    ]);

    expect(populatedCompile.success).toBe(true);
    expect(emptyCompile.success).toBe(true);
    expect(cycleCompile.success).toBe(false);
    expect(cycleCompile.stderrText()).toContain("Symlink cycle");
    expect(await exists(cycleBinaryPath)).toBe(false);

    const [populatedRun, emptyRun] = await Promise.all([
      exec(populatedBinaryPath),
      exec(emptyBinaryPath),
    ]);

    expect(populatedRun.success).toBe(true);
    expect(populatedRun.stdoutText()).toBe(
      'hello vfsar|11|{"ok":true}|true|11|true|true|false|greeting.txt:file,nested:directory|11|true|true|true\n',
    );
    expect(emptyRun.success).toBe(true);
    expect(emptyRun.stdoutText()).toBe("0:false\n");
  });
});
