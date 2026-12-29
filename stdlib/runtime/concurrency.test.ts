/**
 * Tests for `ttunlov:runtime/concurrency` worker threads, `fork()` child processes,
 * structured clone, `MessageChannel`, `BroadcastChannel`, and URL validation.
 */
import {
  createDirectory,
  createTemporaryDirectory,
  exists,
  writeText,
} from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { getHostTemplateDirectoryArguments, getTtunlovBinaryPath } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:runtime/concurrency", () => {
  test("spawn threads, fork child processes, broadcast routing, and URL rejection run concurrently", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-concurrency-suite-",
    });

    const binaryPath = getTtunlovBinaryPath();

    const threadDirectory = join(temporaryDirectory.path, "thread");
    const treeDirectory = join(temporaryDirectory.path, "tree");
    const dynamicDirectory = join(temporaryDirectory.path, "dynamic");
    const remoteDirectory = join(temporaryDirectory.path, "remote");
    await Promise.all([
      createDirectory(threadDirectory, { recursive: true }),
      createDirectory(treeDirectory, { recursive: true }),
      createDirectory(dynamicDirectory, { recursive: true }),
      createDirectory(remoteDirectory, { recursive: true }),
    ]);

    // Case 1: spawn worker thread + structured clone + MessageChannel + BroadcastChannel
    const threadWorkerPath = join(threadDirectory, "thread_worker.ts");
    await writeText(
      threadWorkerPath,
      [
        'import { getArguments } from "ttunlov:runtime/process";',
        'import { isWorker, onMessage, postMessage } from "ttunlov:runtime/concurrency";',
        'import { exit, onSignal, SIGNAL } from "ttunlov:runtime/lifecycle";',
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
        'import { spawn } from "ttunlov:runtime/concurrency";',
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
        'const worker = await spawn(new URL("./thread_worker.ts", import.meta.url), {',
        '  args: ["job-alpha"],',
        "  onMessage: (message: unknown) => {",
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

    // Case 2: fork child processes + spawn thread sharing a BroadcastChannel router
    const treeWorkerPath = join(treeDirectory, "tree_worker.ts");
    await writeText(
      treeWorkerPath,
      [
        'import { getArguments } from "ttunlov:runtime/process";',
        'import { isWorker, onMessage, postMessage } from "ttunlov:runtime/concurrency";',
        'import { exit } from "ttunlov:runtime/lifecycle";',
        "const args = getArguments();",
        "if (isWorker) {",
        '  const label = args[0] ?? "unknown";',
        '  const broadcast = new BroadcastChannel("concurrency-tree-room");',
        "  onMessage((incoming: unknown) => {",
        "    const payload = incoming as { readonly n: number };",
        "    broadcast.postMessage({ from: label });",
        "    postMessage({ label, value: payload.n * 2 });",
        "    setTimeout(() => { broadcast.close(); exit(0); }, 40);",
        "  });",
        "}",
        "",
      ].join("\n"),
    );

    const treeMainPath = join(treeDirectory, "tree_main.ts");
    const treeBinaryPath = join(treeDirectory, "tree_app");
    await writeText(
      treeMainPath,
      [
        'import { fork, spawn } from "ttunlov:runtime/concurrency";',
        "const receivedBroadcasts: string[] = [];",
        'const broadcast = new BroadcastChannel("concurrency-tree-room");',
        "broadcast.onmessage = (event: MessageEvent<unknown>) => {",
        "  receivedBroadcasts.push((event.data as { readonly from: string }).from);",
        "};",
        "const results: string[] = [];",
        "const record = (message: unknown): void => {",
        "  const item = message as { readonly label: string; readonly value: number };",
        "  results.push(`${item.label}=${item.value}`);",
        "};",
        'const childOne = await fork(new URL("./tree_worker.ts", import.meta.url), { args: ["fork-1"], onMessage: record });',
        'const childTwo = await fork(new URL("./tree_worker.ts", import.meta.url), { args: ["fork-2"], onMessage: record });',
        'const threadOne = await spawn(new URL("./tree_worker.ts", import.meta.url), { args: ["thread-1"], onMessage: record });',
        "const waitExit = (worker: { onExit(handler: (code: number) => void): unknown }): Promise<number> => new Promise<number>((resolve) => { worker.onExit(resolve); });",
        "const allDone = Promise.all([waitExit(childOne), waitExit(childTwo), waitExit(threadOne)]);",
        "childOne.postMessage({ n: 10 });",
        "childTwo.postMessage({ n: 20 });",
        "threadOne.postMessage({ n: 30 });",
        "const codes = await allDone;",
        "await new Promise<void>((resolve) => { setTimeout(resolve, 60); });",
        "broadcast.close();",
        "await childOne[Symbol.asyncDispose]();",
        "await childTwo[Symbol.asyncDispose]();",
        "await threadOne[Symbol.asyncDispose]();",
        "results.sort();",
        "receivedBroadcasts.sort();",
        'console.log(`${results.join(",")}|${receivedBroadcasts.join(",")}|${codes.join(",")}`);',
        "",
      ].join("\n"),
    );

    // Case 3: compile-time rejection of dynamic and remote worker URLs
    const dynamicUrlPath = join(dynamicDirectory, "dynamic_url.ts");
    const dynamicBinaryPath = join(dynamicDirectory, "dynamic_should_not_exist");
    await writeText(
      dynamicUrlPath,
      [
        'import { spawn } from "ttunlov:runtime/concurrency";',
        'const target = "./thread_worker.ts";',
        "await spawn(new URL(target, import.meta.url));",
        "",
      ].join("\n"),
    );

    const remoteUrlPath = join(remoteDirectory, "remote_url.ts");
    const remoteBinaryPath = join(remoteDirectory, "remote_should_not_exist");
    await writeText(
      remoteUrlPath,
      [
        'import { spawn } from "ttunlov:runtime/concurrency";',
        'await spawn(new URL("https://example.com/worker.js"));',
        "",
      ].join("\n"),
    );

    const templateArgs = await getHostTemplateDirectoryArguments();
    const [threadCompile, treeCompile, dynamicCompile, remoteCompile] = await Promise.all([
      exec(binaryPath, {
        arguments: ["compile", ...templateArgs, threadMainPath, "--output", threadBinaryPath],
      }),
      exec(binaryPath, {
        arguments: ["compile", ...templateArgs, treeMainPath, "--output", treeBinaryPath],
      }),
      exec(binaryPath, {
        arguments: ["compile", ...templateArgs, dynamicUrlPath, "--output", dynamicBinaryPath],
      }),
      exec(binaryPath, {
        arguments: ["compile", ...templateArgs, remoteUrlPath, "--output", remoteBinaryPath],
      }),
    ]);

    expect(threadCompile.stderrText()).toBe("");
    expect(threadCompile.success).toBe(true);
    expect(treeCompile.stderrText()).toBe("");
    expect(treeCompile.success).toBe(true);
    expect(dynamicCompile.success).toBe(false);
    expect(remoteCompile.success).toBe(false);
    expect(await exists(dynamicBinaryPath)).toBe(false);
    expect(await exists(remoteBinaryPath)).toBe(false);

    const [threadRun, treeRun] = await Promise.all([exec(threadBinaryPath), exec(treeBinaryPath)]);

    expect(threadRun.success).toBe(true);
    expect(threadRun.stdoutText()).toBe("true|10|job-alpha|job-alpha:true:4|7\n");
    expect(treeRun.success).toBe(true);
    expect(treeRun.stdoutText()).toBe(
      "fork-1=20,fork-2=40,thread-1=60|fork-1,fork-2,thread-1|0,0,0\n",
    );
  });
});
