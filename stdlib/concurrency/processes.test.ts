/**
 * Tests for `ttunlov:concurrency/processes` covering AOT child process forking,
 * cross-process/thread `BroadcastChannel` routing, and compile-time rejection
 * of remote worker URLs.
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

describe("ttunlov:concurrency/processes", () => {
  test("forks child processes with BroadcastChannel routing and rejects remote URLs", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-concurrency-processes-",
    });

    const treeDirectory = join(temporaryDirectory.path, "tree");
    const remoteDirectory = join(temporaryDirectory.path, "remote");
    await Promise.all([
      createDirectory(treeDirectory, { recursive: true }),
      createDirectory(remoteDirectory, { recursive: true }),
    ]);

    const treeWorkerPath = join(treeDirectory, "tree_worker.ts");
    await writeText(
      treeWorkerPath,
      [
        'import { isWorker, onMessage, postMessage } from "ttunlov:concurrency/workers";',
        'import { exit } from "ttunlov:runtime/lifecycle";',
        'import { getArguments } from "ttunlov:runtime/process";',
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
        'import { forkModule } from "ttunlov:concurrency/processes";',
        'import { spawnModule } from "ttunlov:concurrency/threads";',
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
        'const childOne = await forkModule(new URL("./tree_worker.ts", import.meta.url), { args: ["fork-1"], onMessage: record });',
        'const childTwo = await forkModule(new URL("./tree_worker.ts", import.meta.url), { args: ["fork-2"], onMessage: record });',
        'const threadOne = await spawnModule(new URL("./tree_worker.ts", import.meta.url), { args: ["thread-1"], onMessage: record });',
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

    const remoteUrlPath = join(remoteDirectory, "remote_url.ts");
    const remoteBinaryPath = join(remoteDirectory, "remote_should_not_exist");
    await writeText(
      remoteUrlPath,
      [
        'import { forkModule } from "ttunlov:concurrency/processes";',
        'await forkModule(new URL("https://example.com/worker.js"));',
        "",
      ].join("\n"),
    );

    const [treeCompile, remoteCompile] = await Promise.all([
      compileTestBinary(treeMainPath, treeBinaryPath),
      compileTestBinary(remoteUrlPath, remoteBinaryPath),
    ]);

    expect(treeCompile.stderrText()).toBe("");
    expect(treeCompile.success).toBe(true);
    expect(remoteCompile.success).toBe(false);
    expect(await exists(remoteBinaryPath)).toBe(false);

    const treeRun = await exec(treeBinaryPath);
    expect(treeRun.success).toBe(true);
    expect(treeRun.stdoutText()).toBe(
      "fork-1=20,fork-2=40,thread-1=60|fork-1,fork-2,thread-1|0,0,0\n",
    );
  });
});
