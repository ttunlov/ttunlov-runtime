/**
 * Tests for `ttunlov:svelte/reactivity` covering missing context errors and reactive
 * disposal / abort signal behavior for `useDisposable`, `useAsyncDisposable`, and `useAbortSignal`.
 */
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { SvelteContextError } from "ttunlov:svelte/errors";
import { useAbortSignal, useAsyncDisposable, useDisposable } from "ttunlov:svelte/reactivity";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:svelte/reactivity", () => {
  test("throws SvelteContextError outside a Svelte component or effect tree", () => {
    assertThrows(() => useDisposable(() => null), SvelteContextError);
    assertThrows(() => useAsyncDisposable(() => null), SvelteContextError);
    assertThrows(() => useAbortSignal(), SvelteContextError);
  });

  test("tracks synchronous, asynchronous, and abort-signal lifecycles inside components", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-svelte-reactivity-",
    });

    const consumerPath = join(temporaryDirectory.path, "ReactivityConsumer.svelte");
    await writeText(
      consumerPath,
      [
        '<script lang="ts">',
        '  import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";',
        '  import { useAbortSignal, useAsyncDisposable, useDisposable } from "ttunlov:svelte/reactivity";',
        "",
        "  interface Props {",
        "    readonly syncResource: Disposable | null;",
        "    readonly asyncResource: AsyncDisposable | null;",
        "    readonly onAsyncError: (error: unknown) => void;",
        "    readonly onSignal: (signal: AbortSignal) => void;",
        "  }",
        "",
        "  let { syncResource, asyncResource, onAsyncError, onSignal }: Props = $props();",
        "  useDisposable(() => syncResource);",
        "  useAsyncDisposable(() => asyncResource, { onError: onAsyncError });",
        "  onSignal(useAbortSignal());",
        "</script>",
        "<p>reactivity-consumer</p>",
        "",
      ].join("\n"),
    );

    const mainPath = join(temporaryDirectory.path, "mod.ts");
    await writeText(
      mainPath,
      [
        'import { mount, tick, unmount } from "svelte";',
        'import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";',
        'import { openWindow } from "ttunlov:app/window";',
        'import ReactivityConsumer from "./ReactivityConsumer.svelte";',
        "",
        "const syncEvents: string[] = [];",
        "const asyncEvents: string[] = [];",
        "const caughtErrors: string[] = [];",
        "let capturedSignal: AbortSignal | undefined;",
        "",
        "function makeSync(label: string): Disposable {",
        "  let isDisposed = false;",
        "  return {",
        "    get disposed() { return isDisposed; },",
        "    [Symbol.dispose]() {",
        "      if (!isDisposed) {",
        "        isDisposed = true;",
        "        syncEvents.push(label);",
        "      }",
        "    },",
        "  };",
        "}",
        "",
        "function makeAsync(label: string, shouldReject = false): AsyncDisposable {",
        "  let isDisposed = false;",
        "  return {",
        "    get disposed() { return isDisposed; },",
        "    [Symbol.asyncDispose](): Promise<void> {",
        "      if (isDisposed) return Promise.resolve();",
        "      isDisposed = true;",
        "      asyncEvents.push(label);",
        "      return shouldReject ? Promise.reject(new Error(`boom:${label}`)) : Promise.resolve();",
        "    },",
        "  };",
        "}",
        "",
        'await using windowHandle = await openWindow({ title: "Reactivity Test", width: 320, height: 240 });',
        "const firstSync = makeSync('first');",
        "const firstAsync = makeAsync('async-first', true);",
        "",
        "const mounted = mount(ReactivityConsumer, {",
        "  target: windowHandle.document.body,",
        "  props: {",
        "    syncResource: firstSync,",
        "    asyncResource: firstAsync,",
        "    onAsyncError: (error: unknown) => {",
        "      caughtErrors.push(error instanceof Error ? error.message : String(error));",
        "    },",
        "    onSignal: (signal: AbortSignal) => { capturedSignal = signal; },",
        "  },",
        "});",
        "",
        "await tick();",
        "const abortedWhileMounted = capturedSignal?.aborted ?? true;",
        "await unmount(mounted);",
        "await Promise.resolve();",
        "await Promise.resolve();",
        "const abortedAfterUnmount = capturedSignal?.aborted ?? false;",
        "",
        "console.log(JSON.stringify({",
        "  abortedWhileMounted,",
        "  abortedAfterUnmount,",
        "  syncEvents,",
        "  asyncEvents,",
        "  caughtErrors,",
        "}));",
        "",
      ].join("\n"),
    );

    const binaryPath = join(temporaryDirectory.path, "svelte_reactivity_app");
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
      readonly abortedWhileMounted: boolean;
      readonly abortedAfterUnmount: boolean;
      readonly syncEvents: readonly string[];
      readonly asyncEvents: readonly string[];
      readonly caughtErrors: readonly string[];
    };

    expect(report.abortedWhileMounted).toBe(false);
    expect(report.abortedAfterUnmount).toBe(true);
    expect(report.syncEvents).toEqual(["first"]);
    expect(report.asyncEvents).toEqual(["async-first"]);
    expect(report.caughtErrors).toEqual(["boom:async-first"]);
  });
});
