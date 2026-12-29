import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import {
  CACHE_OPTIONS,
  pickToolchainOptions,
  resolveCacheMode,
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
    expect(pickToolchainOptions({ templateDirectory: "/tmp/templates" })).toEqual({
      templateDirectory: "/tmp/templates",
    });
    expect(pickToolchainOptions({ toolchainDirectory: "/tmp/toolchain" })).toEqual({
      toolchainDirectory: "/tmp/toolchain",
    });
    expect(
      pickToolchainOptions({
        templateDirectory: "/tmp/templates",
        toolchainDirectory: "/tmp/toolchain",
      }),
    ).toEqual({
      templateDirectory: "/tmp/templates",
      toolchainDirectory: "/tmp/toolchain",
    });
  });

  test("exposes cache and toolchain option descriptors", () => {
    expect(CACHE_OPTIONS.noCache).toBeDefined();
    expect(CACHE_OPTIONS.rebuildCache).toBeDefined();
    expect(TOOLCHAIN_OPTIONS.templateDirectory).toBeDefined();
    expect(TOOLCHAIN_OPTIONS.toolchainDirectory).toBeDefined();
  });
});
