import { TTUNLOV_VERSION } from "ttunlov:platform/build";
import { getOperatingSystem } from "ttunlov:platform/operating-system";
import { APPLICATION_DIRECTORIES, join } from "ttunlov:platform/path";
import { assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import {
  defaultArchitectureForPlatform,
  detectHostArchitecture,
  detectHostPlatform,
  isApplePlatform,
  resolveHostTarget,
  resolveTarget,
  resolveTemplateDirectory,
  TARGET_ARCHITECTURES,
  TARGET_PLATFORMS,
} from "./targets.ts";

describe("shared/targets", () => {
  test("detects Apple platforms accurately", () => {
    expect(isApplePlatform(TARGET_PLATFORMS.macos)).toBe(true);
    expect(isApplePlatform(TARGET_PLATFORMS.ios)).toBe(true);
    expect(isApplePlatform(TARGET_PLATFORMS.linux)).toBe(false);
    expect(isApplePlatform(TARGET_PLATFORMS.windows)).toBe(false);
    expect(isApplePlatform(TARGET_PLATFORMS.android)).toBe(false);
  });

  test("detects host platform, architecture, and target triple", () => {
    const hostPlatform = detectHostPlatform();
    const hostArchitecture = detectHostArchitecture();
    expect(hostPlatform).toBe(getOperatingSystem());

    const hostTarget = resolveHostTarget();
    expect(hostTarget.platform).toBe(hostPlatform);
    expect(hostTarget.architecture).toBe(hostArchitecture);
    expect(hostTarget.clangTriples.length).toBeGreaterThan(0);
  });

  test("selects default architectures per platform", () => {
    expect(defaultArchitectureForPlatform(TARGET_PLATFORMS.macos)).toBe(
      TARGET_ARCHITECTURES.universal,
    );
    expect(defaultArchitectureForPlatform(TARGET_PLATFORMS.android)).toBe(
      TARGET_ARCHITECTURES.universal,
    );
    expect(defaultArchitectureForPlatform(TARGET_PLATFORMS.ios)).toBe(TARGET_ARCHITECTURES.arm64);

    const nonHostDesktop =
      detectHostPlatform() === TARGET_PLATFORMS.linux
        ? TARGET_PLATFORMS.windows
        : TARGET_PLATFORMS.linux;
    expect(defaultArchitectureForPlatform(nonHostDesktop)).toBe(TARGET_ARCHITECTURES.x86_64);
    expect(defaultArchitectureForPlatform(detectHostPlatform())).toBe(detectHostArchitecture());
  });

  test("resolves supported platform and architecture combinations", () => {
    expect(resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.x86_64).clangTriples).toEqual(
      ["x86_64-unknown-linux-gnu"],
    );
    expect(resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.arm64).clangTriples).toEqual([
      "aarch64-unknown-linux-gnu",
    ]);
    expect(
      resolveTarget(TARGET_PLATFORMS.windows, TARGET_ARCHITECTURES.x86_64).clangTriples,
    ).toEqual(["x86_64-pc-windows-gnu"]);
    expect(
      resolveTarget(TARGET_PLATFORMS.macos, TARGET_ARCHITECTURES.universal).clangTriples,
    ).toEqual(["aarch64-apple-macos12.0", "x86_64-apple-macos12.0"]);
    expect(
      resolveTarget(TARGET_PLATFORMS.android, TARGET_ARCHITECTURES.universal).clangTriples,
    ).toEqual([
      "aarch64-linux-android24",
      "armv7a-linux-androideabi24",
      "x86_64-linux-android24",
      "i686-linux-android24",
    ]);
    expect(resolveTarget(TARGET_PLATFORMS.ios, TARGET_ARCHITECTURES.arm64).clangTriples).toEqual([
      "aarch64-apple-ios15.0",
    ]);
  });

  test("resolves export template directory strictly inside the application cache", () => {
    expect(resolveTemplateDirectory("x86_64-unknown-linux-gnu")).toBe(
      join(APPLICATION_DIRECTORIES.cache, "templates", TTUNLOV_VERSION, "x86_64-unknown-linux-gnu"),
    );
  });

  test("throws on unsupported platform and architecture combinations", () => {
    assertThrows(
      () => resolveTarget(TARGET_PLATFORMS.ios, TARGET_ARCHITECTURES.x86_64),
      "Unsupported target combination 'ios' with 'x86-64'",
    );
    assertThrows(
      () => resolveTarget(TARGET_PLATFORMS.linux, TARGET_ARCHITECTURES.universal),
      "Unsupported target combination 'linux' with 'universal'",
    );
    assertThrows(
      () => resolveTarget(TARGET_PLATFORMS.windows, TARGET_ARCHITECTURES.arm32),
      "Unsupported target combination 'windows' with 'arm32'",
    );
  });
});
