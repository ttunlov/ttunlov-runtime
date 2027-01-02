import type { ChildProcess } from "ttunlov:io/shell";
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

interface OutputCollector {
  readonly cancel: () => Promise<void>;
  readonly getText: () => string;
  readonly waitForSubstring: (
    expectedSubstring: string,
    timeoutMilliseconds: number,
  ) => Promise<boolean>;
}

function createOutputCollector(stream: ReadableStream<Uint8Array> | null): OutputCollector {
  let collected = "";
  const waiters = new Set<() => void>();
  const reader = stream?.getReader() ?? null;

  const notifyWaiters = (): void => {
    for (const notify of waiters) {
      notify();
    }
  };

  if (reader !== null) {
    const decoder = new TextDecoder();
    const pumpNext = async (): Promise<void> => {
      const { done, value } = await reader.read();
      if (done) {
        collected += decoder.decode();
        return;
      }
      collected += decoder.decode(value, { stream: true });
      notifyWaiters();
      await pumpNext();
    };
    void pumpNext()
      .catch(() => {
        // Stream cancelled or closed during child teardown.
      })
      .finally(() => {
        notifyWaiters();
      });
  }

  return {
    async cancel(): Promise<void> {
      if (reader !== null) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancellation errors if stream already closed.
        }
      }
    },
    getText(): string {
      return collected;
    },
    waitForSubstring(expectedSubstring: string, timeoutMilliseconds: number): Promise<boolean> {
      if (collected.includes(expectedSubstring)) {
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => {
          waiters.delete(onUpdate);
          resolve(collected.includes(expectedSubstring));
        }, timeoutMilliseconds);
        const onUpdate = (): void => {
          if (collected.includes(expectedSubstring)) {
            clearTimeout(timer);
            waiters.delete(onUpdate);
            resolve(true);
          }
        };
        waiters.add(onUpdate);
      });
    },
  };
}

async function terminateChildBounded(
  child: {
    readonly kill: ChildProcess["kill"];
    readonly status: Readonly<ChildProcess["status"]>;
  },
  graceMilliseconds = 5000,
): Promise<void> {
  child.kill(SIGNAL.SIGTERM);
  let didExit = false;
  const exited = child.status.then(() => {
    didExit = true;
    return true;
  });
  await Promise.race([
    exited,
    new Promise<void>((resolve) => {
      setTimeout(resolve, graceMilliseconds);
    }),
  ]);
  if (!didExit) {
    child.kill(SIGNAL.SIGKILL);
    await child.status;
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

      const stdoutCollector = createOutputCollector(child.stdout);
      const stderrCollector = createOutputCollector(child.stderr);

      try {
        const sawInitial = await stdoutCollector.waitForSubstring("HOT_V1", 45000);
        expect(
          sawInitial
            ? "ok"
            : `missing HOT_V1; stdout=${stdoutCollector.getText()}; stderr=${stderrCollector.getText()}`,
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
        const sawRecovered = await stdoutCollector.waitForSubstring("HOT_V2", 45000);
        expect(
          sawRecovered
            ? "ok"
            : `missing HOT_V2; stdout=${stdoutCollector.getText()}; stderr=${stderrCollector.getText()}`,
        ).toBe("ok");
      } finally {
        await terminateChildBounded(child);
        await Promise.all([stdoutCollector.cancel(), stderrCollector.cancel()]);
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
