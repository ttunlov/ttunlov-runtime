/**
 * Tests for `ttunlov:runtime/lifecycle` exit hooks, terminal arguments, and OS signals.
 */
import { createDirectory, createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec, spawn, STDIO_MODE } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { SIGNAL } from "ttunlov:runtime/lifecycle";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function delay(milliseconds: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

interface StreamLineReader {
  readLine(): Promise<string | null>;
  release(): void;
}

function createStreamLineReader(stream: Readonly<ReadableStream<Uint8Array>>): StreamLineReader {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let bufferedText = "";
  let reachedEndOfStream = false;

  async function readLine(): Promise<string | null> {
    const newlineIndex = bufferedText.indexOf("\n");
    if (newlineIndex !== -1) {
      const line = bufferedText.slice(0, newlineIndex + 1);
      bufferedText = bufferedText.slice(newlineIndex + 1);
      return line;
    }
    if (reachedEndOfStream) {
      if (bufferedText.length === 0) {
        return null;
      }
      const remaining = bufferedText;
      bufferedText = "";
      return remaining;
    }
    const chunk = await reader.read();
    if (chunk.done) {
      reachedEndOfStream = true;
      bufferedText += decoder.decode();
    } else {
      bufferedText += decoder.decode(chunk.value, { stream: true });
    }
    return readLine();
  }

  return {
    readLine,
    release(): void {
      reader.releaseLock();
    },
  };
}

describe("ttunlov:runtime/lifecycle", () => {
  test("terminal arguments, beforeExit rearm, and explicit exit run concurrently", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-lifecycle-suite-",
    });

    const binaryPath = getTtunlovBinaryPath();

    const argumentsDirectory = join(temporaryDirectory.path, "args");
    const beforeExitDirectory = join(temporaryDirectory.path, "before_exit");
    const explicitExitDirectory = join(temporaryDirectory.path, "explicit_exit");
    const signalDirectory = join(temporaryDirectory.path, "signals");
    await Promise.all([
      createDirectory(argumentsDirectory, { recursive: true }),
      createDirectory(beforeExitDirectory, { recursive: true }),
      createDirectory(explicitExitDirectory, { recursive: true }),
      createDirectory(signalDirectory, { recursive: true }),
    ]);

    const argumentsEntryPath = join(argumentsDirectory, "args.ts");
    const argumentsBinaryPath = join(argumentsDirectory, "args_app");
    await writeText(
      argumentsEntryPath,
      [
        'import { getArguments } from "ttunlov:runtime/process";',
        "const args = getArguments();",
        "const isFrozen = Object.isFrozen(args);",
        "let didThrowOnPush = false;",
        "try {",
        '  (args as unknown as string[]).push("mutated");',
        "} catch {",
        "  didThrowOnPush = true;",
        "}",
        'console.log(`${isFrozen}:${didThrowOnPush}:${args.join(",")}`);',
        "",
      ].join("\n"),
    );

    const beforeExitEntryPath = join(beforeExitDirectory, "before_exit.ts");
    await writeText(
      beforeExitEntryPath,
      [
        'import { onBeforeExit, onExit, onMemoryWarning, onResume, onSignal, onSuspend, SIGNAL } from "ttunlov:runtime/lifecycle";',
        'import { UnsupportedPlatformError } from "ttunlov:shared/errors";',
        "const events: string[] = [];",
        "let hasRearmed = false;",
        'onSuspend(() => { events.push("suspend"); });',
        'onResume(() => { events.push("resume"); });',
        'onMemoryWarning(() => { events.push("memory"); });',
        "let sigbreakRejected = false;",
        "try {",
        "  onSignal(SIGNAL.SIGBREAK, () => {});",
        "} catch (error: unknown) {",
        "  sigbreakRejected = error instanceof UnsupportedPlatformError;",
        "}",
        "events.push(`sigbreakRejected:${sigbreakRejected}`);",
        "onBeforeExit(async () => {",
        "  await Promise.resolve();",
        "  if (!hasRearmed) {",
        "    hasRearmed = true;",
        '    events.push("beforeExit:rearm");',
        '    setTimeout(() => { events.push("timer:fired"); }, 10);',
        "  } else {",
        '    events.push("beforeExit:final");',
        "  }",
        "});",
        "onExit((code: number) => {",
        "  events.push(`exit:${code}`);",
        '  console.log(events.join("|"));',
        "});",
        "",
      ].join("\n"),
    );

    const explicitExitEntryPath = join(explicitExitDirectory, "explicit_exit.ts");
    await writeText(
      explicitExitEntryPath,
      [
        'import { exit, onBeforeExit, onExit } from "ttunlov:runtime/lifecycle";',
        'onBeforeExit(() => { console.log("beforeExit-must-not-run"); });',
        "onExit((code: number) => { console.log(`onExit:${code}`); });",
        'console.log("before-exit-call");',
        "exit(42);",
        "",
      ].join("\n"),
    );

    const signalEntryPath = join(signalDirectory, "signals.ts");
    const signalBinaryPath = join(signalDirectory, "signal_app");
    await writeText(
      signalEntryPath,
      [
        'import { onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";',
        "const termSub = onSignal(SIGNAL.SIGTERM, () => {",
        '  console.log("received:SIGTERM");',
        "  termSub[Symbol.dispose]();",
        "});",
        "const intSub = onSignal(SIGNAL.SIGINT, () => {",
        '  console.log("received:SIGINT");',
        "  intSub[Symbol.dispose]();",
        "});",
        'console.log("ready");',
        "",
      ].join("\n"),
    );

    const templateArgs = await getHostTemplateDirectoryArguments();
    const [argumentsRun, argumentsCompile, beforeExitRun, explicitExitRun, signalCompile] =
      await Promise.all([
        exec(binaryPath, {
          arguments: [
            "run",
            ...templateArgs,
            "--no-cache",
            argumentsEntryPath,
            "--",
            "alpha",
            "--flag",
            "42",
          ],
        }),
        exec(binaryPath, {
          arguments: [
            "compile",
            ...templateArgs,
            "--no-cache",
            argumentsEntryPath,
            "--output",
            argumentsBinaryPath,
          ],
        }),
        exec(binaryPath, {
          arguments: ["run", ...templateArgs, "--no-cache", beforeExitEntryPath],
        }),
        exec(binaryPath, {
          arguments: ["run", ...templateArgs, "--no-cache", explicitExitEntryPath],
        }),
        exec(binaryPath, {
          arguments: [
            "compile",
            ...templateArgs,
            "--no-cache",
            signalEntryPath,
            "--output",
            signalBinaryPath,
          ],
        }),
      ]);

    const expectedArgumentsOutput = "true:true:alpha,--flag,42\n";
    expect(argumentsRun.stderrText()).toBe("");
    expect(argumentsRun.success).toBe(true);
    expect(argumentsRun.stdoutText()).toBe(expectedArgumentsOutput);
    expect(argumentsCompile.stderrText()).toBe("");
    expect(argumentsCompile.success).toBe(true);
    expect(beforeExitRun.stderrText()).toBe("");
    expect(beforeExitRun.success).toBe(true);
    expect(beforeExitRun.stdoutText()).toBe(
      "sigbreakRejected:true|beforeExit:rearm|timer:fired|beforeExit:final|exit:0\n",
    );
    expect(explicitExitRun.stderrText()).toBe("");
    expect(explicitExitRun.code).toBe(42);
    expect(explicitExitRun.stdoutText()).toBe("before-exit-call\nonExit:42\n");
    expect(signalCompile.stderrText()).toBe("");
    expect(signalCompile.success).toBe(true);

    const runCompiledArguments = async (): Promise<void> => {
      const executionOutput = await exec(argumentsBinaryPath, {
        arguments: ["alpha", "--flag", "42"],
      });
      expect(executionOutput.success).toBe(true);
      expect(executionOutput.stdoutText()).toBe(expectedArgumentsOutput);
    };

    const runSignalKeepAlive = async (): Promise<void> => {
      await using childProcess = spawn(signalBinaryPath, {
        stdout: STDIO_MODE.pipe,
        stderr: STDIO_MODE.pipe,
      });
      const stdoutStream = childProcess.stdout;
      expect(stdoutStream).not.toBeNull();
      if (stdoutStream === null) {
        return;
      }

      let hasExitedEarly = false;
      const statusPromise = childProcess.status.then((status) => {
        hasExitedEarly = true;
        return status;
      });

      const lineReader = createStreamLineReader(stdoutStream);
      try {
        expect(await lineReader.readLine()).toBe("ready\n");

        childProcess.kill(SIGNAL.SIGTERM);
        expect(await lineReader.readLine()).toBe("received:SIGTERM\n");

        await delay(50);
        expect(hasExitedEarly).toBe(false);

        childProcess.kill(SIGNAL.SIGINT);
        expect(await lineReader.readLine()).toBe("received:SIGINT\n");
      } finally {
        lineReader.release();
      }

      const exitStatus = await statusPromise;
      expect(exitStatus.success).toBe(true);
    };

    await Promise.all([runCompiledArguments(), runSignalKeepAlive()]);
  });
});
