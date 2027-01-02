/**
 * Tests for `ttunlov:svelte/window` covering missing context errors, multi-window Svelte 5
 * mount/context/unmount isolation, keyed `#each` updates, and `svelte/server` SSR without Blitz.
 */
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { SvelteContextError } from "ttunlov:svelte/errors";
import { getWindow } from "ttunlov:svelte/window";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { assertThrows } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:svelte/window", () => {
  test("throws SvelteContextError when called outside a mounted Svelte component", () => {
    assertThrows(() => getWindow(), SvelteContextError);
  });

  test("supports multi-window Svelte 5 context, keyed #each updates, and svelte/server SSR", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-svelte-window-",
    });

    const panelPath = join(temporaryDirectory.path, "WindowPanel.svelte");
    await writeText(
      panelPath,
      [
        '<script lang="ts">',
        '  import { getWindow } from "ttunlov:svelte/window";',
        "",
        "  interface Entry {",
        "    readonly id: string;",
        "    readonly label: string;",
        "  }",
        "",
        "  interface Props {",
        "    readonly panelTitle: string;",
        "    readonly onWindowId: (id: string) => void;",
        "  }",
        "",
        "  let { panelTitle, onWindowId }: Props = $props();",
        "  const owningWindow = getWindow();",
        "  owningWindow.title = panelTitle;",
        "  onWindowId(owningWindow.id);",
        "",
        "  let entries = $state<readonly Entry[]>([",
        '    { id: "a", label: "Alpha" },',
        '    { id: "b", label: "Beta" },',
        '    { id: "c", label: "Gamma" },',
        "  ]);",
        "",
        "  function reorderAndAdd(): void {",
        "    entries = [",
        '      { id: "c", label: "Gamma" },',
        '      { id: "d", label: "Delta" },',
        '      { id: "a", label: "Alpha" },',
        "    ];",
        "  }",
        "</script>",
        "<h1>{panelTitle}</h1>",
        "<ul>",
        "  {#each entries as entry (entry.id)}",
        "    <li>{entry.label}</li>",
        "  {/each}",
        "</ul>",
        '<button type="button" onclick={reorderAndAdd}>Update</button>',
        "",
      ].join("\n"),
    );

    const ssrComponentPath = join(temporaryDirectory.path, "Greeting.svelte");
    await writeText(
      ssrComponentPath,
      [
        '<script lang="ts">',
        "  interface Props {",
        "    readonly name: string;",
        "  }",
        "  let { name }: Props = $props();",
        "</script>",
        "<p>Hello, {name}!</p>",
        "",
      ].join("\n"),
    );

    const mainPath = join(temporaryDirectory.path, "mod.ts");
    await writeText(
      mainPath,
      [
        'import { mount, unmount } from "svelte";',
        'import { render } from "svelte/server";',
        'import { openWindow } from "ttunlov:app/window";',
        'import Greeting from "./Greeting.svelte";',
        'import WindowPanel from "./WindowPanel.svelte";',
        "",
        "// Render via svelte/server without opening any window.",
        'const rendered = render(Greeting, { props: { name: "SSR" } });',
        "",
        "// Mount isolated Svelte 5 trees into two separate windows.",
        'await using firstWindow = await openWindow({ title: "Initial A", width: 400, height: 300 });',
        'await using secondWindow = await openWindow({ title: "Initial B", width: 400, height: 300 });',
        "",
        'let firstSeenWindowId = "";',
        'let secondSeenWindowId = "";',
        "",
        "const mountedFirst = mount(WindowPanel, {",
        "  target: firstWindow.document.body,",
        "  props: {",
        '    panelTitle: "Panel A",',
        "    onWindowId: (id: string) => { firstSeenWindowId = id; },",
        "  },",
        "});",
        "const mountedSecond = mount(WindowPanel, {",
        "  target: secondWindow.document.body,",
        "  props: {",
        '    panelTitle: "Panel B",',
        "    onWindowId: (id: string) => { secondSeenWindowId = id; },",
        "  },",
        "});",
        "",
        "const initialLabels = Array.from(firstWindow.document.querySelectorAll('li')).map((node) => node.textContent);",
        "const updateButton = firstWindow.document.querySelector('button');",
        "updateButton?.dispatchEvent(new Event('click', { bubbles: true }));",
        "await Promise.resolve();",
        "await Promise.resolve();",
        "const updatedLabels = Array.from(firstWindow.document.querySelectorAll('li')).map((node) => node.textContent);",
        "const secondLabels = Array.from(secondWindow.document.querySelectorAll('li')).map((node) => node.textContent);",
        "",
        "await unmount(mountedFirst);",
        "await unmount(mountedSecond);",
        "",
        "console.log(JSON.stringify({",
        "  ssrBody: rendered.body,",
        "  matchedFirstWindow: firstSeenWindowId === firstWindow.id,",
        "  matchedSecondWindow: secondSeenWindowId === secondWindow.id,",
        "  distinctWindows: firstSeenWindowId !== secondSeenWindowId,",
        "  firstTitle: firstWindow.title,",
        "  secondTitle: secondWindow.title,",
        "  initialLabels,",
        "  updatedLabels,",
        "  secondLabels,",
        "}));",
        "",
      ].join("\n"),
    );

    const binaryPath = join(temporaryDirectory.path, "svelte_window_app");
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
      readonly ssrBody: string;
      readonly matchedFirstWindow: boolean;
      readonly matchedSecondWindow: boolean;
      readonly distinctWindows: boolean;
      readonly firstTitle: string;
      readonly secondTitle: string;
      readonly initialLabels: readonly (string | null)[];
      readonly updatedLabels: readonly (string | null)[];
      readonly secondLabels: readonly (string | null)[];
    };

    expect(report.ssrBody).toContain("Hello, SSR!");
    expect(report.matchedFirstWindow).toBe(true);
    expect(report.matchedSecondWindow).toBe(true);
    expect(report.distinctWindows).toBe(true);
    expect(report.firstTitle).toBe("Panel A");
    expect(report.secondTitle).toBe("Panel B");
    expect(report.initialLabels).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(report.updatedLabels).toEqual(["Gamma", "Delta", "Alpha"]);
    expect(report.secondLabels).toEqual(["Alpha", "Beta", "Gamma"]);
  });
});
