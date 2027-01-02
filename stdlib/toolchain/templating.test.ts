/**
 * In-process tests for `ttunlov:toolchain/templating`.
 */
import type { BuildTemplate } from "ttunlov:platform/build";
import { packDirectory } from "ttunlov:archive/tar";
import { compressBytes } from "ttunlov:compression/zstd";
import { DIGEST_ALGORITHMS, digestSync } from "ttunlov:crypto/digest";
import { encodeBytes as encodeHex } from "ttunlov:encoding/hex";
import {
  createDirectory,
  createTemporaryDirectory,
  exists,
  readText,
  writeBytes,
  writeText,
} from "ttunlov:io/filesystem";
import { serve } from "ttunlov:net/http";
import { join } from "ttunlov:platform/path";
import { assertRejects, assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";
import { createTemplateDirectories } from "ttunlov:toolchain/pathing";
import {
  resolveTarget,
  TARGET_ARCHITECTURES,
  TARGET_PLATFORMS,
  TargetError,
} from "ttunlov:toolchain/targeting";
import {
  createTemplateStore,
  installTemplate,
  listTemplates,
  parseTemplateTarget,
  pruneTemplates,
  removeTemplate,
  resolveTemplateDownloadURL,
  TEMPLATE_INSTALL_STATUSES,
  TemplateChecksumError,
  TemplateError,
  TemplateNotFoundError,
} from "ttunlov:toolchain/templating";

async function buildTemplateArchiveFixture(
  sandboxPath: string,
  archiveFileName: string,
  layout: "nested" | "flat" | "missing-lib",
  markerContent: string,
): Promise<{ readonly archivePath: string; readonly bytes: Uint8Array; readonly sha256: string }> {
  const sourceDirectory = join(sandboxPath, `src-${archiveFileName}`);
  if (layout === "nested") {
    await createDirectory(join(sourceDirectory, "x86-64", "lib"), { recursive: true });
    await createDirectory(join(sourceDirectory, "x86-64", "include"), { recursive: true });
    await writeText(join(sourceDirectory, "x86-64", "lib", "marker.txt"), markerContent);
    await writeText(join(sourceDirectory, "x86-64", "include", "ttunlov.h"), "/* header */");
  } else if (layout === "flat") {
    await createDirectory(join(sourceDirectory, "lib"), { recursive: true });
    await writeText(join(sourceDirectory, "lib", "marker.txt"), markerContent);
  } else {
    await createDirectory(join(sourceDirectory, "other"), { recursive: true });
    await writeText(join(sourceDirectory, "other", "readme.txt"), markerContent);
  }

  const tarBytes = await packDirectory(sourceDirectory);
  const compressedBytes = compressBytes(tarBytes);
  const archivePath = join(sandboxPath, archiveFileName);
  await writeBytes(archivePath, compressedBytes);
  const sha256 = encodeHex(digestSync(DIGEST_ALGORITHMS.sha256, compressedBytes)).toLowerCase();
  return { archivePath, bytes: compressedBytes, sha256 };
}

describe("TemplateError hierarchy", () => {
  test("preserves Error inheritance and class names", () => {
    const baseError = new TemplateError("base failure");
    const notFoundError = new TemplateNotFoundError("not found");
    const checksumError = new TemplateChecksumError("bad digest");

    expect(baseError instanceof Error).toBe(true);
    expect(baseError.name).toBe("TemplateError");
    expect(notFoundError instanceof TemplateError).toBe(true);
    expect(notFoundError.name).toBe("TemplateNotFoundError");
    expect(checksumError instanceof TemplateError).toBe(true);
    expect(checksumError.name).toBe("TemplateChecksumError");
  });
});

describe("toolchain/templating target and path helpers", () => {
  test("parses valid single and universal target specifiers", () => {
    const linuxX64 = parseTemplateTarget("linux/x86-64");
    expect(linuxX64.platform).toBe(TARGET_PLATFORMS.linux);
    expect(linuxX64.architecture).toBe(TARGET_ARCHITECTURES.x86_64);
    expect(linuxX64.primaryTriple).toBe("x86_64-unknown-linux-gnu");

    const macosUniversal = parseTemplateTarget("macos/universal");
    expect(macosUniversal.slices.length).toBe(2);
    expect(macosUniversal.clangTriples).toEqual([
      "aarch64-apple-macos12.0",
      "x86_64-apple-macos12.0",
    ]);
  });

  test("rejects malformed or unsupported target specifiers", () => {
    assertThrows(() => parseTemplateTarget(""), TypeError);
    assertThrows(() => parseTemplateTarget("linux"), TypeError);
    assertThrows(() => parseTemplateTarget("linux/x86-64/extra"), TypeError);
    assertThrows(() => parseTemplateTarget("freebsd/x86-64"), TypeError);
    assertThrows(() => parseTemplateTarget("linux/riscv64"), TypeError);
    assertThrows(() => parseTemplateTarget("linux/universal"), TargetError);
  });

  test("resolves release download URLs", () => {
    const entry: BuildTemplate = {
      platform: "linux",
      architecture: "x86-64",
      triple: "x86_64-unknown-linux-gnu",
      archive: "ttunlov-template-linux-x86-64.tar.zst",
      sha256: "0".repeat(64),
    };
    expect(
      resolveTemplateDownloadURL(entry, {
        repositoryURL: "https://example.com/org/repo/",
        version: "0.3.0",
      }),
    ).toBe(
      "https://example.com/org/repo/releases/download/v0.3.0/ttunlov-template-linux-x86-64.tar.zst",
    );
    expect(
      resolveTemplateDownloadURL(entry, {
        repositoryURL: "https://example.com/org/repo",
        version: "v0.3.0",
      }),
    ).toBe(
      "https://example.com/org/repo/releases/download/v0.3.0/ttunlov-template-linux-x86-64.tar.zst",
    );
  });
});

describe("toolchain/templating listing and sorting", () => {
  test("lists manifest and installed entries sorted by version then target", async () => {
    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-tpl-list-" });
    const cacheDirectory = join(sandbox.path, "templates");
    await Promise.all([
      createDirectory(join(cacheDirectory, "0.2.0", "x86_64-unknown-linux-gnu"), {
        recursive: true,
      }),
      createDirectory(join(cacheDirectory, "0.10.0", "x86_64-pc-windows-gnu"), {
        recursive: true,
      }),
      createDirectory(join(cacheDirectory, "0.10.0", "aarch64-unknown-linux-gnu"), {
        recursive: true,
      }),
      createDirectory(join(cacheDirectory, "0.2.0-beta.1", "x86_64-unknown-linux-gnu"), {
        recursive: true,
      }),
    ]);

    const manifest: readonly BuildTemplate[] = [
      {
        platform: "windows",
        architecture: "x86-64",
        triple: "x86_64-pc-windows-gnu",
        archive: "ttunlov-template-windows-x86-64.tar.zst",
        sha256: "a".repeat(64),
      },
      {
        platform: "linux",
        architecture: "x86-64",
        triple: "x86_64-unknown-linux-gnu",
        archive: "ttunlov-template-linux-x86-64.tar.zst",
        sha256: "b".repeat(64),
      },
    ];

    const directories = createTemplateDirectories({
      rootDirectory: cacheDirectory,
      version: "0.2.0",
    });
    const store = createTemplateStore({
      directories,
      manifest,
    });

    const currentVersionEntries = await store.list();
    expect(
      currentVersionEntries.map((entry) => [entry.version, entry.target, entry.status]),
    ).toEqual([
      ["0.2.0", "linux/x86-64", TEMPLATE_INSTALL_STATUSES.installed],
      ["0.2.0", "windows/x86-64", TEMPLATE_INSTALL_STATUSES.notInstalled],
    ]);

    const installedOnlyEntries = await store.list({ installedOnly: true });
    expect(installedOnlyEntries.map((entry) => entry.target)).toEqual(["linux/x86-64"]);

    const allEntries = await store.list({ allVersions: true });
    expect(allEntries.map((entry) => [entry.version, entry.target, entry.status])).toEqual([
      ["0.2.0-beta.1", "linux/x86-64", TEMPLATE_INSTALL_STATUSES.installed],
      ["0.2.0", "linux/x86-64", TEMPLATE_INSTALL_STATUSES.installed],
      ["0.2.0", "windows/x86-64", TEMPLATE_INSTALL_STATUSES.notInstalled],
      ["0.10.0", "linux/arm64", TEMPLATE_INSTALL_STATUSES.installed],
      ["0.10.0", "windows/x86-64", TEMPLATE_INSTALL_STATUSES.installed],
    ]);

    const scopedEntries = await listTemplates({ directories, version: "0.10.0" });
    expect(scopedEntries.map((entry) => entry.target)).toEqual(["linux/arm64", "windows/x86-64"]);

    await assertRejects(() => store.list({ allVersions: true, version: "0.2.0" }), TypeError);
  });
});

describe("toolchain/templating install, remove, and prune", () => {
  test("installs local archives with checksum verification, force, and bypass", async () => {
    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-tpl-install-" });
    const cacheDirectory = join(sandbox.path, "templates");
    const firstArchive = await buildTemplateArchiveFixture(
      sandbox.path,
      "first.tar.zst",
      "nested",
      "v1-nested",
    );
    const secondArchive = await buildTemplateArchiveFixture(
      sandbox.path,
      "second.tar.zst",
      "flat",
      "v2-flat",
    );
    const badLayoutArchive = await buildTemplateArchiveFixture(
      sandbox.path,
      "bad-layout.tar.zst",
      "missing-lib",
      "invalid",
    );

    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    const manifest: readonly BuildTemplate[] = [
      {
        platform: "linux",
        architecture: "x86-64",
        triple: linuxTarget.primaryTriple,
        archive: "ttunlov-template-linux-x86-64.tar.zst",
        sha256: firstArchive.sha256,
      },
    ];
    const store = createTemplateStore({
      directories: createTemplateDirectories({ rootDirectory: cacheDirectory, version: "0.5.0" }),
      manifest,
    });

    // Valid SHA-256 install (nested <arch>/lib layout)
    const installed = await store.install(linuxTarget, { archivePath: firstArchive.archivePath });
    const installedDirectory = installed[0]?.directory;
    expect(installed.length).toBe(1);
    expect(installed[0]?.alreadyInstalled).toBe(false);
    expect(await readText(join(installedDirectory?.lib ?? "", "marker.txt"))).toBe("v1-nested");

    // Skips when already installed without force
    const skipped = await store.install(linuxTarget, { archivePath: secondArchive.archivePath });
    expect(skipped[0]?.alreadyInstalled).toBe(true);
    expect(await readText(join(skipped[0]?.directory.lib ?? "", "marker.txt"))).toBe("v1-nested");

    // Rejects checksum mismatch when force reinstall uses a different archive
    await assertRejects(
      () => store.install(linuxTarget, { archivePath: secondArchive.archivePath, force: true }),
      TemplateChecksumError,
    );
    // Original installation remains intact after checksum failure
    expect(await readText(join(installedDirectory?.lib ?? "", "marker.txt"))).toBe("v1-nested");

    // Bypassing checksum verification succeeds with flat layout
    const forced = await store.install(linuxTarget, {
      archivePath: secondArchive.archivePath,
      force: true,
      shouldVerifyChecksum: false,
    });
    expect(forced[0]?.alreadyInstalled).toBe(false);
    expect(await readText(join(forced[0]?.directory.lib ?? "", "marker.txt"))).toBe("v2-flat");

    // Invalid archive layout throws TemplateError
    await assertRejects(
      () =>
        store.install(linuxTarget, {
          archivePath: badLayoutArchive.archivePath,
          force: true,
          shouldVerifyChecksum: false,
        }),
      TemplateError,
    );

    // Multi-slice target with local archivePath throws TypeError
    const macosUniversal = parseTemplateTarget("macos/universal");
    await assertRejects(
      () => store.install(macosUniversal, { archivePath: firstArchive.archivePath }),
      TypeError,
    );
  });

  test("downloads and verifies export templates over HTTP", async () => {
    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-tpl-http-" });
    const cacheDirectory = join(sandbox.path, "templates");
    const fixture = await buildTemplateArchiveFixture(
      sandbox.path,
      "remote.tar.zst",
      "nested",
      "from-http",
    );
    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    const archiveName = "ttunlov-template-linux-x86-64.tar.zst";

    await using server = await serve({
      port: 0,
      onRequest(request) {
        const url = new URL(request.url);
        if (url.pathname === `/releases/download/v0.6.0/${archiveName}`) {
          return new Response(fixture.bytes, { status: 200 });
        }
        return new Response("not found", { status: 404 });
      },
    });
    const baseURL = `http://127.0.0.1:${String(server.port)}`;

    const manifest: readonly BuildTemplate[] = [
      {
        platform: "linux",
        architecture: "x86-64",
        triple: linuxTarget.primaryTriple,
        archive: archiveName,
        sha256: fixture.sha256,
      },
    ];

    const directories = createTemplateDirectories({
      rootDirectory: cacheDirectory,
      version: "0.6.0",
    });

    const installed = await installTemplate(linuxTarget, {
      directories,
      repositoryURL: baseURL,
      manifest,
    });
    expect(installed[0]?.alreadyInstalled).toBe(false);
    expect(await readText(join(installed[0]?.directory.lib ?? "", "marker.txt"))).toBe("from-http");

    // 404 on remote server rejects with TemplateNotFoundError
    const missingManifest: readonly BuildTemplate[] = [
      {
        platform: "linux",
        architecture: "x86-64",
        triple: linuxTarget.primaryTriple,
        archive: "missing.tar.zst",
        sha256: fixture.sha256,
      },
    ];
    await assertRejects(
      () =>
        installTemplate(linuxTarget, {
          directories,
          repositoryURL: baseURL,
          manifest: missingManifest,
          force: true,
        }),
      TemplateNotFoundError,
    );

    // Missing from manifest rejects with TemplateNotFoundError
    await assertRejects(
      () =>
        installTemplate(linuxTarget, {
          directories,
          repositoryURL: baseURL,
          manifest: [],
          force: true,
        }),
      TemplateNotFoundError,
    );
  });

  test("removes individual targets and prunes cached versions", async () => {
    await using sandbox = await createTemporaryDirectory({ prefix: "ttunlov-tpl-prune-" });
    const cacheDirectory = join(sandbox.path, "templates");
    const linuxTarget = resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64);
    const windowsTarget = resolveTarget(TARGET_PLATFORMS.windows, TARGET_ARCHITECTURES.x86_64);

    await Promise.all([
      createDirectory(join(cacheDirectory, "0.1.0", linuxTarget.primaryTriple), {
        recursive: true,
      }),
      createDirectory(join(cacheDirectory, "0.2.0", linuxTarget.primaryTriple), {
        recursive: true,
      }),
      createDirectory(join(cacheDirectory, "0.2.0", windowsTarget.primaryTriple), {
        recursive: true,
      }),
      createDirectory(join(cacheDirectory, "0.3.0", linuxTarget.primaryTriple), {
        recursive: true,
      }),
    ]);

    const directories = createTemplateDirectories({
      rootDirectory: cacheDirectory,
      version: "0.2.0",
    });

    const removed = await removeTemplate(linuxTarget, { directories, version: "0.2.0" });
    expect(removed).toEqual([linuxTarget.primaryTriple]);
    expect(await exists(join(cacheDirectory, "0.2.0", linuxTarget.primaryTriple))).toBe(false);
    expect(await exists(join(cacheDirectory, "0.2.0", windowsTarget.primaryTriple))).toBe(true);
    expect(await removeTemplate(linuxTarget, { directories, version: "0.2.0" })).toEqual([]);

    const store = createTemplateStore({ directories });
    const prunedOther = await store.prune();
    expect(prunedOther).toEqual(["0.1.0", "0.3.0"]);
    expect(await exists(join(cacheDirectory, "0.2.0"))).toBe(true);

    const prunedSpecific = await pruneTemplates({ directories, version: "0.2.0" });
    expect(prunedSpecific).toEqual(["0.2.0"]);
    expect(await exists(join(cacheDirectory, "0.2.0"))).toBe(false);

    await createDirectory(join(cacheDirectory, "0.4.0", linuxTarget.primaryTriple), {
      recursive: true,
    });
    const prunedAll = await store.prune({ allVersions: true });
    expect(prunedAll).toEqual(["0.4.0"]);
    expect(await exists(join(cacheDirectory, "0.4.0"))).toBe(false);

    await assertRejects(() => store.prune({ allVersions: true, version: "0.2.0" }), TypeError);
  });
});
