/**
 * Tests for `ttunlov:io/shell` child process execution, streaming stdio, signals, and TTY checks.
 */
import { createTemporaryDirectory } from "ttunlov:io/filesystem";
import { exec, isTTY, ShellError, spawn, STDIO_MODE } from "ttunlov:io/shell";
import { SIGNAL } from "ttunlov:runtime/lifecycle";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:io/shell", () => {
  test("exec captures stdout, stderr, non-zero exit codes, and stdin input", async () => {
    const echoOutput = await exec("sh", {
      arguments: ["-c", "printf 'out'; printf 'err' >&2"],
    });
    expect(echoOutput.success).toBe(true);
    expect(echoOutput.code).toBe(0);
    expect(echoOutput.signal).toBeNull();
    expect(echoOutput.stdoutText()).toBe("out");
    expect(echoOutput.stderrText()).toBe("err");

    const failingOutput = await exec("sh", {
      arguments: ["-c", "exit 7"],
    });
    expect(failingOutput.success).toBe(false);
    expect(failingOutput.code).toBe(7);

    const stdinTextOutput = await exec("cat", {
      input: "piped text input",
    });
    expect(stdinTextOutput.success).toBe(true);
    expect(stdinTextOutput.stdoutText()).toBe("piped text input");

    const stdinBytesOutput = await exec("cat", {
      input: new Uint8Array([65, 66, 67]),
    });
    expect(stdinBytesOutput.success).toBe(true);
    expect(Array.from(stdinBytesOutput.stdout)).toEqual([65, 66, 67]);
  });

  test("exec respects workingDirectory, environment overrides, and clearEnvironment", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-shell-cwd-",
    });

    const cwdOutput = await exec("pwd", {
      workingDirectory: temporaryDirectory.path,
    });
    expect(cwdOutput.success).toBe(true);
    expect(cwdOutput.stdoutText().trim()).toBe(temporaryDirectory.path);

    const envOutput = await exec("sh", {
      arguments: [
        "-c",
        'printf "%s|%s" "${TTUNLOV_SHELL_VAR:-unset}" "${TTUNLOV_REMOVED_VAR:-cleared}"',
      ],
      environment: {
        TTUNLOV_SHELL_VAR: "custom-value",
        TTUNLOV_REMOVED_VAR: null,
      },
    });
    expect(envOutput.success).toBe(true);
    expect(envOutput.stdoutText()).toBe("custom-value|cleared");

    const clearedOutput = await exec("/usr/bin/env", {
      clearEnvironment: true,
      environment: { ONLY_KEY: "only-value" },
    });
    expect(clearedOutput.success).toBe(true);
    expect(clearedOutput.stdoutText().trim()).toBe("ONLY_KEY=only-value");
  });

  test("exec and spawn reject on missing executables and aborted AbortSignal", async () => {
    await assertRejects(() => exec("ttunlov-nonexistent-command-xyz"), ShellError);

    const alreadyAborted = new AbortController();
    alreadyAborted.abort(new Error("pre-aborted"));
    assertThrows(() => spawn("true", { signal: alreadyAborted.signal }), ShellError);

    const cancelController = new AbortController();
    const cancelTimer = setTimeout(() => {
      cancelController.abort();
    }, 30);
    try {
      await assertRejects(
        () => exec("sleep", { arguments: ["10"], signal: cancelController.signal }),
        ShellError,
      );
    } finally {
      clearTimeout(cancelTimer);
    }
  });

  test("spawn streams stdin/stdout and supports kill signals", async () => {
    await using echoChild = spawn("cat", {
      stdin: STDIO_MODE.pipe,
      stdout: STDIO_MODE.pipe,
      stderr: STDIO_MODE.null,
    });
    expect(echoChild.PID).toBeGreaterThan(0);
    expect(echoChild.stdin).not.toBeNull();
    expect(echoChild.stdout).not.toBeNull();
    expect(echoChild.stderr).toBeNull();

    if (echoChild.stdin !== null) {
      const writer = echoChild.stdin.getWriter();
      await writer.write(new TextEncoder().encode("streaming"));
      await writer.close();
      writer.releaseLock();
    }

    const chunks: number[] = [];
    if (echoChild.stdout !== null) {
      const reader = echoChild.stdout.getReader();
      while (true) {
        // oxlint-disable-next-line no-await-in-loop
        const step = await reader.read();
        if (step.done) {
          break;
        }
        for (const byteValue of step.value) {
          chunks.push(byteValue);
        }
      }
      reader.releaseLock();
    }

    const echoStatus = await echoChild.status;
    expect(echoStatus.success).toBe(true);
    expect(new TextDecoder().decode(new Uint8Array(chunks))).toBe("streaming");

    await using sleeper = spawn("sleep", {
      arguments: ["10"],
      stdout: STDIO_MODE.null,
      stderr: STDIO_MODE.null,
    });
    sleeper.kill(SIGNAL.SIGTERM);
    const sleeperStatus = await sleeper.status;
    expect(sleeperStatus.success).toBe(false);
    expect(sleeperStatus.signal).toBe(SIGNAL.SIGTERM);
  });

  test("isTTY returns boolean values for standard streams", () => {
    expect(typeof isTTY("stdin")).toBe("boolean");
    expect(typeof isTTY("stdout")).toBe("boolean");
    expect(typeof isTTY("stderr")).toBe("boolean");
  });
});
