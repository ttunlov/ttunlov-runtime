import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import {
  CACHE_OPTIONS,
  pickToolchainOptions,
  resolveCacheMode,
  resolveSidecarPath,
  TOOLCHAIN_OPTIONS,
} from "./native-build.ts";

describe("shared/native-build", () => {
  test("resolves cache modes from noCache and rebuildCache flags", () => {
    expect(resolveCacheMode({ noCache: false, rebuildCache: false })).toBe("enabled");
    expect(resolveCacheMode({ noCache: true, rebuildCache: false })).toBe("disabled");
    expect(resolveCacheMode({ noCache: false, rebuildCache: true })).toBe("rebuild");
    expect(resolveCacheMode({ noCache: true, rebuildCache: true })).toBe("disabled");
  });

  test("picks only defined toolchain directory overrides", () => {
    expect(pickToolchainOptions()).toEqual({});
    expect(
      pickToolchainOptions({ templateDirectory: undefined, toolchainDirectory: undefined }),
    ).toEqual({});
    const templateOnly = pickToolchainOptions({ templateDirectory: "/tmp/templates" });
    expect(templateOnly.templates?.root).toBe("/tmp/templates");
    expect(templateOnly.toolchainDirectories).toBeUndefined();

    const toolchainOnly = pickToolchainOptions({ toolchainDirectory: "/tmp/toolchain" });
    expect(toolchainOnly.templates).toBeUndefined();
    expect(toolchainOnly.toolchainDirectories?.root).toBe("/tmp/toolchain");

    const both = pickToolchainOptions({
      templateDirectory: "/tmp/templates",
      toolchainDirectory: "/tmp/toolchain",
    });
    expect(both.templates?.root).toBe("/tmp/templates");
    expect(both.toolchainDirectories?.root).toBe("/tmp/toolchain");
  });

  test("exposes cache and toolchain option descriptors", () => {
    expect(CACHE_OPTIONS.noCache).toBeDefined();
    expect(CACHE_OPTIONS.rebuildCache).toBeDefined();
    expect(TOOLCHAIN_OPTIONS.templateDirectory).toBeDefined();
    expect(TOOLCHAIN_OPTIONS.toolchainDirectory).toBeDefined();
  });

  test("resolves sidecar paths while stripping executable extensions", () => {
    expect(resolveSidecarPath("/tmp/my-app", ".vfsar")).toBe("/tmp/my-app.vfsar");
    expect(resolveSidecarPath("/tmp/my-app.exe", ".vfsar")).toBe("/tmp/my-app.vfsar");
    expect(resolveSidecarPath("/tmp/my-app.EXE", ".js.map")).toBe("/tmp/my-app.js.map");
    expect(resolveSidecarPath("/tmp/my-app.bin", ".vfsar")).toBe("/tmp/my-app.vfsar");
    expect(resolveSidecarPath("/tmp/my-app.elf", ".js.map")).toBe("/tmp/my-app.js.map");
    expect(resolveSidecarPath("/tmp/my-app.out", ".vfsar")).toBe("/tmp/my-app.vfsar");
    expect(resolveSidecarPath("/tmp/com.example.myapp", ".vfsar")).toBe(
      "/tmp/com.example.myapp.vfsar",
    );
    expect(resolveSidecarPath("/tmp/com.example.myapp.exe", ".js.map")).toBe(
      "/tmp/com.example.myapp.js.map",
    );
  });
});
