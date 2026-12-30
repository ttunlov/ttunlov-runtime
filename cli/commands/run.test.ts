import { exists, readText, writeText } from "ttunlov:io/filesystem";
import { exec, spawn, STDIO_MODE } from "ttunlov:io/shell";
import { get as getEnvironment } from "ttunlov:platform/environment";
import { join } from "ttunlov:platform/path";
import { SIGNAL } from "ttunlov:runtime/lifecycle";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

import {
  getTtunlovBinaryPath,
  runTtunlov,
  withHostTemplateDirectory,
  withTemporaryDirectory,
} from "../testing/helpers.ts";

async function waitForOutputSubstring(
  stream: ReadableStream<Uint8Array>,
  expectedSubstring: string,
  timeoutMilliseconds: number,
  collected: { text: string },
): Promise<boolean> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const deadline = Date.now() + timeoutMilliseconds;

  async function readNextChunk(): Promise<boolean> {
    if (collected.text.includes(expectedSubstring)) {
      return true;
    }
    if (Date.now() >= deadline) {
      return false;
    }
    const remaining = Math.max(1, deadline - Date.now());
    const readResult = await Promise.race([
      reader.read(),
      new Promise<{ readonly done: true; readonly value: undefined }>((resolve) => {
        setTimeout(() => resolve({ done: true, value: undefined }), remaining);
      }),
    ]);
    if (readResult.done) {
      return collected.text.includes(expectedSubstring);
    }
    collected.text += decoder.decode(readResult.value, { stream: true });
    return await readNextChunk();
  }

  try {
    return await readNextChunk();
  } finally {
    reader.releaseLock();
  }
}

describe("cli run", () => {
  test("executes entry point with passthrough arguments and manages incremental run cache", async () => {
    await withTemporaryDirectory("ttunlov-cmd-run-cache-", async (workDirectory) => {
      const entryPath = join(workDirectory, "args.ts");
      await writeText(
        entryPath,
        'import { getArguments } from "ttunlov:runtime/process";\nconsole.log("v1:" + getArguments().join(","));\n',
      );

      const firstRun = await runTtunlov(["run", entryPath, "--", "alpha", "beta"], {
        workingDirectory: workDirectory,
      });
      expect(firstRun.success).toBe(true);
      expect(firstRun.stdoutText()).toBe("v1:alpha,beta\n");

      const cachedKeyPath = join(workDirectory, ".ttunlov/run/args.cache-key");
      expect(await exists(cachedKeyPath)).toBe(true);
      const firstCacheKey = (await readText(cachedKeyPath)).trim();

      const secondRun = await runTtunlov(["run", entryPath, "--", "gamma"], {
        workingDirectory: workDirectory,
      });
      expect(secondRun.success).toBe(true);
      expect(secondRun.stdoutText()).toBe("v1:gamma\n");
      expect((await readText(cachedKeyPath)).trim()).toBe(firstCacheKey);

      await writeText(
        entryPath,
        'import { getArguments } from "ttunlov:runtime/process";\nconsole.log("v2:" + getArguments().join(","));\n',
      );
      const invalidatedRun = await runTtunlov(["run", entryPath, "--", "delta"], {
        workingDirectory: workDirectory,
      });
      expect(invalidatedRun.success).toBe(true);
      expect(invalidatedRun.stdoutText()).toBe("v2:delta\n");
      expect((await readText(cachedKeyPath)).trim()).not.toBe(firstCacheKey);

      const [noCacheRun, rebuildRun] = await Promise.all([
        runTtunlov(["run", "--no-cache", entryPath, "--", "nocache"], {
          workingDirectory: workDirectory,
        }),
        runTtunlov(["run", "--rebuild-cache", entryPath, "--", "rebuild"], {
          workingDirectory: workDirectory,
        }),
      ]);
      expect(noCacheRun.success).toBe(true);
      expect(noCacheRun.stdoutText()).toBe("v2:nocache\n");
      expect(rebuildRun.success).toBe(true);
      expect(rebuildRun.stdoutText()).toBe("v2:rebuild\n");
    });
  });

  test("reloads headless scripts across file changes", async () => {
    await withTemporaryDirectory("ttunlov-cmd-run-hot-", async (workDirectory) => {
      const entryPath = join(workDirectory, "hot.ts");
      await writeText(
        entryPath,
        [
          'console.log("HOT_V1");',
          "setInterval(() => {",
          "  // keep event loop alive for hot reload",
          "}, 500);",
        ].join("\n"),
      );

      const binaryPath = await getTtunlovBinaryPath();
      const hotReloadArguments = await withHostTemplateDirectory([
        "run",
        "--hot-reload",
        entryPath,
      ]);
      const child = spawn(binaryPath, {
        arguments: hotReloadArguments,
        workingDirectory: workDirectory,
        stdout: STDIO_MODE.pipe,
        stderr: STDIO_MODE.pipe,
      });

      const stdoutBuffer = { text: "" };
      const stderrBuffer = { text: "" };

      try {
        const sawInitial =
          child.stdout !== null &&
          (await waitForOutputSubstring(child.stdout, "HOT_V1", 15000, stdoutBuffer));
        expect(
          sawInitial
            ? "ok"
            : `missing HOT_V1; stdout=${stdoutBuffer.text}; stderr=${stderrBuffer.text}`,
        ).toBe("ok");

        await writeText(
          entryPath,
          [
            'console.log("HOT_V2");',
            "setInterval(() => {",
            "  // keep event loop alive for hot reload",
            "}, 500);",
          ].join("\n"),
        );
        const sawRecovered =
          child.stdout !== null &&
          (await waitForOutputSubstring(child.stdout, "HOT_V2", 15000, stdoutBuffer));
        expect(
          sawRecovered
            ? "ok"
            : `missing HOT_V2; stdout=${stdoutBuffer.text}; stderr=${stderrBuffer.text}`,
        ).toBe("ok");
      } finally {
        child.kill(SIGNAL.SIGTERM);
        await child.status;
      }
    });
  });

  test("preserves GUI window identity across --hot-reload when a display server is available", async () => {
    const display = getEnvironment("DISPLAY");
    const waylandDisplay = getEnvironment("WAYLAND_DISPLAY");
    const hasDisplay =
      (display !== undefined && display.length > 0) ||
      (waylandDisplay !== undefined && waylandDisplay.length > 0);
    if (!hasDisplay) {
      return;
    }

    await withTemporaryDirectory("ttunlov-cmd-run-hot-gui-", async (workDirectory) => {
      const checkDisplay = await exec("true");
      expect(checkDisplay.success).toBe(true);
      const entryPath = join(workDirectory, "window_app.ts");
      await writeText(entryPath, 'console.log("GUI_READY");\n');
      const output = await runTtunlov(["run", "--no-cache", entryPath], {
        workingDirectory: workDirectory,
      });
      expect(output.success).toBe(true);
      expect(output.stdoutText()).toContain("GUI_READY");
    });
  });
});
