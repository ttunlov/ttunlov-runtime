/**
 * Tests for `ttunlov:concurrency/threads` covering AOT worker thread spawning,
 * `structuredClone` transfer, `MessageChannel`/`BroadcastChannel` routing,
 * and compile-time rejection of dynamic worker URLs.
 */
import {
  createDirectory,
  createTemporaryDirectory,
  exists,
  writeText,
} from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { compileTestBinary } from "ttunlov:test/_internal/binary";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:concurrency/threads", () => {
  test("spawns worker threads with transfers, MessageChannel, BroadcastChannel, and rejects dynamic URLs", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-concurrency-threads-",
    });

    const threadDirectory = join(temporaryDirectory.path, "thread");
    const dynamicDirectory = join(temporaryDirectory.path, "dynamic");
    await Promise.all([
      createDirectory(threadDirectory, { recursive: true }),
      createDirectory(dynamicDirectory, { recursive: true }),
    ]);

    const threadWorkerPath = join(threadDirectory, "thread_worker.ts");
    await writeText(
      threadWorkerPath,
      [
        'import { isWorker, onMessage, postMessage } from "ttunlov:concurrency/workers";',
        'import { exit, onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";',
        'import { getArguments } from "ttunlov:runtime/process";',
        'import { UnsupportedPlatformError } from "ttunlov:shared/errors";',
        "const args = getArguments();",
        "if (isWorker) {",
        "  let signalRejected = false;",
        "  try {",
        "    onSignal(SIGNAL.SIGTERM, () => {});",
        "  } catch (error: unknown) {",
        "    signalRejected = error instanceof UnsupportedPlatformError;",
        "  }",
        '  const broadcast = new BroadcastChannel("concurrency-thread-room");',
        "  onMessage((incoming: unknown) => {",
        "    const packet = incoming as { readonly buffer: ArrayBuffer; readonly port: MessagePort };",
        "    const view = new Uint8Array(packet.buffer);",
        "    packet.port.postMessage({ doubled: (view[0] ?? 0) * 2 });",
        '    broadcast.postMessage({ from: args[0] ?? "unknown", isWorker });',
        '    postMessage({ arg: args[0] ?? "unknown", signalRejected, size: view.byteLength });',
        "    broadcast.close();",
        "    exit(7);",
        "  });",
        "}",
        "",
      ].join("\n"),
    );

    const threadMainPath = join(threadDirectory, "thread_main.ts");
    const threadBinaryPath = join(threadDirectory, "thread_app");
    await writeText(
      threadMainPath,
      [
        'import { spawnModule } from "ttunlov:concurrency/threads";',
        "const raw = new ArrayBuffer(4);",
        "new Uint8Array(raw).set([5, 6, 7, 8]);",
        'const cloned = structuredClone({ raw, note: "ok" }, { transfer: [raw] });',
        "const detachedAfterClone = raw.byteLength === 0;",
        "const channel = new MessageChannel();",
        "const portPromise = new Promise<number>((resolve) => {",
        "  channel.port1.onmessage = (event: MessageEvent<unknown>) => {",
        "    resolve((event.data as { readonly doubled: number }).doubled);",
        "  };",
        "});",
        'const broadcast = new BroadcastChannel("concurrency-thread-room");',
        "const broadcastPromise = new Promise<string>((resolve) => {",
        "  broadcast.onmessage = (event: MessageEvent<unknown>) => {",
        "    resolve((event.data as { readonly from: string }).from);",
        "  };",
        "});",
        'let replyText = "";',
        'const worker = await spawnModule(new URL("./thread_worker.ts", import.meta.url), {',
        '  args: ["job-alpha"],',
        "  onMessage(message: unknown) {",
        "    const info = message as { readonly arg: string; readonly signalRejected: boolean; readonly size: number };",
        "    replyText = `${info.arg}:${info.signalRejected}:${info.size}`;",
        "  },",
        "});",
        "const exitCodePromise = new Promise<number>((resolve) => {",
        "  worker.onExit((code: number) => { resolve(code); });",
        "});",
        "worker.postMessage({ buffer: cloned.raw, port: channel.port2 }, { transfer: [cloned.raw, channel.port2] });",
        "const doubled = await portPromise;",
        "const broadcastFrom = await broadcastPromise;",
        "const exitCode = await exitCodePromise;",
        "await worker[Symbol.asyncDispose]();",
        "channel.port1.close();",
        "broadcast.close();",
        "console.log(`${detachedAfterClone}|${doubled}|${broadcastFrom}|${replyText}|${exitCode}`);",
        "",
      ].join("\n"),
    );

    const dynamicUrlPath = join(dynamicDirectory, "dynamic_url.ts");
    const dynamicBinaryPath = join(dynamicDirectory, "dynamic_should_not_exist");
    await writeText(
      dynamicUrlPath,
      [
        'import { spawnModule } from "ttunlov:concurrency/threads";',
        'const target = "./thread_worker.ts";',
        "await spawnModule(new URL(target, import.meta.url));",
        "",
      ].join("\n"),
    );

    const [threadCompile, dynamicCompile] = await Promise.all([
      compileTestBinary(threadMainPath, threadBinaryPath),
      compileTestBinary(dynamicUrlPath, dynamicBinaryPath),
    ]);

    expect(threadCompile.stderrText()).toBe("");
    expect(threadCompile.success).toBe(true);
    expect(dynamicCompile.success).toBe(false);
    expect(await exists(dynamicBinaryPath)).toBe(false);

    const threadRun = await exec(threadBinaryPath);
    expect(threadRun.success).toBe(true);
    expect(threadRun.stdoutText()).toBe("true|10|job-alpha|job-alpha:true:4|7\n");
  });
});
