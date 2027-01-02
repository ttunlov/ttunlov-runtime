/**
 * Tests for `ttunlov:svelte/assets` covering missing Svelte context rejection and
 * lifecycle-scoped asset acquisition, abort propagation, and deterministic disposal on unmount.
 */
import type { Asset, AssetStore } from "ttunlov:shared/assets";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { acquireAsset } from "ttunlov:svelte/assets";
import { SvelteContextError } from "ttunlov:svelte/errors";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function createUnusedStore(): AssetStore {
  return {
    disposed: false,
    acquire(_path: string): Promise<Asset> {
      return Promise.reject(new Error("store.acquire must not be called without Svelte context"));
    },
    evict(): boolean {
      return false;
    },
    has(): boolean {
      return false;
    },
    preload(): Promise<void> {
      return Promise.resolve();
    },
    [Symbol.dispose]() {},
  };
}

describe("ttunlov:svelte/assets", () => {
  test("rejects with SvelteContextError when called outside a Svelte component", async () => {
    const store = createUnusedStore();
    await assertRejects(() => acquireAsset(store, "images/banner.png"), SvelteContextError);

    const abortedController = new AbortController();
    abortedController.abort("cancelled early");
    await assertRejects(
      () => acquireAsset(store, "images/banner.png", { signal: abortedController.signal }),
      SvelteContextError,
    );
  });

  test("disposes acquired assets on unmount and aborts late-resolving loads", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-svelte-assets-",
    });

    const consumerPath = join(temporaryDirectory.path, "AssetConsumer.svelte");
    await writeText(
      consumerPath,
      [
        '<script lang="ts">',
        '  import type { AssetStore } from "ttunlov:shared/assets";',
        '  import { acquireAsset } from "ttunlov:svelte/assets";',
        "",
        "  interface Props {",
        "    readonly store: AssetStore;",
        "    readonly path: string;",
        "    readonly signal?: AbortSignal;",
        "    readonly onResolved: (url: string) => void;",
        "  }",
        "",
        "  let { store, path, signal, onResolved }: Props = $props();",
        "  void acquireAsset(store, path, signal === undefined ? undefined : { signal }).then((asset) => {",
        "    onResolved(asset.url);",
        "  });",
        "</script>",
        "<p>asset-consumer</p>",
        "",
      ].join("\n"),
    );

    const mainPath = join(temporaryDirectory.path, "mod.ts");
    await writeText(
      mainPath,
      [
        'import { mount, tick, unmount } from "svelte";',
        'import type { Asset, AssetAcquireOptions, AssetStore } from "ttunlov:shared/assets";',
        'import { openWindow } from "ttunlov:app/window";',
        'import AssetConsumer from "./AssetConsumer.svelte";',
        "",
        "function createMockAsset(url: string, onDispose: () => void): Asset {",
        "  let isDisposed = false;",
        "  return {",
        "    url,",
        "    get disposed() { return isDisposed; },",
        "    [Symbol.dispose]() {",
        "      if (!isDisposed) {",
        "        isDisposed = true;",
        "        onDispose();",
        "      }",
        "    },",
        "  } as Asset;",
        "}",
        "",
        "function createMockStore(acquireImpl: (path: string, options?: AssetAcquireOptions) => Promise<Asset>): AssetStore {",
        "  return {",
        "    disposed: false,",
        "    acquire: acquireImpl,",
        "    evict: () => false,",
        "    has: () => false,",
        "    preload: () => Promise.resolve(),",
        "    [Symbol.dispose]() {},",
        "  };",
        "}",
        "",
        'await using windowHandle = await openWindow({ title: "Asset Test", width: 320, height: 240 });',
        "",
        "// Scenario 1: asset resolves before unmount and is disposed on unmount.",
        "let normalDisposeCount = 0;",
        'let normalUrl = "";',
        "const normalStore = createMockStore((path: string) =>",
        "  Promise.resolve(createMockAsset(`blob:${path}`, () => { normalDisposeCount += 1; })),",
        ");",
        "const mountedNormal = mount(AssetConsumer, {",
        "  target: windowHandle.document.body,",
        "  props: {",
        "    store: normalStore,",
        '    path: "hero.png",',
        "    onResolved: (url: string) => { normalUrl = url; },",
        "  },",
        "});",
        "await Promise.resolve();",
        "await Promise.resolve();",
        "const disposedBeforeUnmount = normalDisposeCount;",
        "await unmount(mountedNormal);",
        "const disposedAfterUnmount = normalDisposeCount;",
        "",
        "// Scenario 2: component unmounts before load resolves; signal aborts and late asset disposes.",
        "let lateSignalAborted = false;",
        "let lateDisposeCount = 0;",
        "let resolveLateAsset: ((asset: Asset) => void) | undefined;",
        "const lateStore = createMockStore((_path: string, options?: AssetAcquireOptions) => {",
        "  options?.signal?.addEventListener('abort', () => { lateSignalAborted = true; });",
        "  return new Promise<Asset>((resolve) => { resolveLateAsset = resolve; });",
        "});",
        "const mountedLate = mount(AssetConsumer, {",
        "  target: windowHandle.document.body,",
        "  props: {",
        "    store: lateStore,",
        '    path: "late.png",',
        "    onResolved: () => {},",
        "  },",
        "});",
        "await tick();",
        "await unmount(mountedLate);",
        "resolveLateAsset?.(createMockAsset('blob:late.png', () => { lateDisposeCount += 1; }));",
        "await Promise.resolve();",
        "await Promise.resolve();",
        "",
        "// Scenario 3: external AbortSignal propagates abort reason to store.acquire.",
        "const externalController = new AbortController();",
        "let propagatedAbort = false;",
        "let propagatedReason: unknown = undefined;",
        "const externalStore = createMockStore((_path: string, options?: AssetAcquireOptions) => {",
        "  propagatedAbort = options?.signal?.aborted === true;",
        "  propagatedReason = options?.signal?.reason;",
        "  return new Promise<Asset>(() => {});",
        "});",
        "externalController.abort('user-cancelled');",
        "const mountedExternal = mount(AssetConsumer, {",
        "  target: windowHandle.document.body,",
        "  props: {",
        "    store: externalStore,",
        '    path: "aborted.png",',
        "    signal: externalController.signal,",
        "    onResolved: () => {},",
        "  },",
        "});",
        "await unmount(mountedExternal);",
        "",
        "console.log(JSON.stringify({",
        "  normalUrl,",
        "  disposedBeforeUnmount,",
        "  disposedAfterUnmount,",
        "  lateSignalAborted,",
        "  lateDisposeCount,",
        "  propagatedAbort,",
        "  propagatedReason,",
        "}));",
        "",
      ].join("\n"),
    );

    const binaryPath = join(temporaryDirectory.path, "svelte_assets_app");
    const templateArgs = await getHostTemplateDirectoryArguments();
    const compileResult = await exec(getTtunlovBinaryPath(), {
      arguments: ["compile", ...templateArgs, mainPath, "--output", binaryPath],
    });
    if (!compileResult.success) {
      throw new Error(`Compile failed: ${compileResult.stderrText()}`);
    }

    const runResult = await exec(binaryPath, {
      environment: { TTUNLOV_RUNTIME_HEADLESS: "1" },
    });
    if (!runResult.success) {
      throw new Error(`Run failed: ${runResult.stderrText()}`);
    }

    const report = JSON.parse(runResult.stdoutText().trim()) as {
      readonly normalUrl: string;
      readonly disposedBeforeUnmount: number;
      readonly disposedAfterUnmount: number;
      readonly lateSignalAborted: boolean;
      readonly lateDisposeCount: number;
      readonly propagatedAbort: boolean;
      readonly propagatedReason: unknown;
    };

    expect(report.normalUrl).toBe("blob:hero.png");
    expect(report.disposedBeforeUnmount).toBe(0);
    expect(report.disposedAfterUnmount).toBe(1);
    expect(report.lateSignalAborted).toBe(true);
    expect(report.lateDisposeCount).toBe(1);
    expect(report.propagatedAbort).toBe(true);
    expect(report.propagatedReason).toBe("user-cancelled");
  });
});
