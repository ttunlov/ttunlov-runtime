/**
 * Unit and AOT integration tests for `ttunlov:concurrency/pool`.
 */
import { WorkerPoolError } from "ttunlov:concurrency/errors";
import { createWorkerPool } from "ttunlov:concurrency/pool";
import { createDirectory, createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { compileTestBinary } from "ttunlov:test/_internal/binary";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

function noopFactory(): Promise<never> {
  return Promise.reject(new Error("unused"));
}

describe("ttunlov:concurrency/pool", () => {
  test("validates concurrency, minimumWorkers, and idleTimeoutMilliseconds", async () => {
    expect(() => createWorkerPool(noopFactory, { concurrency: 0 })).toThrow(RangeError);
    expect(() => createWorkerPool(noopFactory, { concurrency: 2, minimumWorkers: 3 })).toThrow(
      RangeError,
    );
    expect(() => createWorkerPool(noopFactory, { concurrency: 2, minimumWorkers: -1 })).toThrow(
      RangeError,
    );
    expect(() =>
      createWorkerPool(noopFactory, { concurrency: 2, idleTimeoutMilliseconds: -1 }),
    ).toThrow(RangeError);
    expect(new WorkerPoolError("crash", { exitCode: 9 }).exitCode).toBe(9);

    await using defaultPool = createWorkerPool(noopFactory);
    expect(defaultPool.concurrency).toBe(Math.max(1, Math.floor(navigator.hardwareConcurrency)));
  });

  test("runs thread pool jobs, custom execute, idle reaping, minimumWorkers floor, and crash recovery", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-worker-pool-suite-",
    });

    const appDirectory = join(temporaryDirectory.path, "app");
    await createDirectory(appDirectory, { recursive: true });

    const workerPath = join(appDirectory, "pool_worker.ts");
    await writeText(
      workerPath,
      [
        'import { isWorker, onMessage, postMessage } from "ttunlov:concurrency/workers";',
        'import { exit } from "ttunlov:runtime/lifecycle";',
        "if (isWorker) {",
        "  onMessage((incoming: unknown) => {",
        '    if (typeof incoming === "number") {',
        "      if (incoming < 0) {",
        "        exit(42);",
        "      } else {",
        "        postMessage(incoming * incoming);",
        "      }",
        "      return;",
        "    }",
        "    if (incoming instanceof Uint8Array) {",
        "      const doubled = new Uint8Array(incoming.length);",
        "      for (let index = 0; index < incoming.length; index += 1) {",
        "        doubled[index] = (incoming[index] ?? 0) * 2;",
        "      }",
        "      postMessage(doubled, { transfer: [doubled.buffer] });",
        "    }",
        "  });",
        "}",
        "",
      ].join("\n"),
    );

    const mainPath = join(appDirectory, "pool_main.ts");
    const binaryPath = join(appDirectory, "pool_app");
    await writeText(
      mainPath,
      [
        'import { WorkerPoolError } from "ttunlov:concurrency/errors";',
        'import { createWorkerPool } from "ttunlov:concurrency/pool";',
        'import { spawnModule } from "ttunlov:concurrency/threads";',
        "",
        "function waitMilliseconds(milliseconds: number): Promise<void> {",
        "  return new Promise((resolve) => { setTimeout(resolve, milliseconds); });",
        "}",
        "",
        "// 1. Default execute + idleTimeoutMilliseconds: 0 immediate reap",
        "const immediatePool = createWorkerPool<number, number>(",
        '  (workerOptions) => spawnModule(new URL("./pool_worker.ts", import.meta.url), workerOptions),',
        "  { concurrency: 2, idleTimeoutMilliseconds: 0 },",
        ");",
        "const squares = await immediatePool.mapAll([2, 3, 4, 5]);",
        "await waitMilliseconds(20);",
        "const afterImmediateReap = immediatePool.workerCount;",
        "await immediatePool[Symbol.asyncDispose]();",
        "",
        "// 2. Timed idle reaping with minimumWorkers floor + crash recovery",
        "const floorPool = createWorkerPool<number, number>(",
        '  (workerOptions) => spawnModule(new URL("./pool_worker.ts", import.meta.url), workerOptions),',
        "  { concurrency: 2, minimumWorkers: 1, idleTimeoutMilliseconds: 30 },",
        ");",
        "const pair = await floorPool.mapAll([6, 7]);",
        "await waitMilliseconds(70);",
        "const afterTimedReap = floorPool.workerCount;",
        "let crashExitCode = -1;",
        "try {",
        "  await floorPool.run(-1);",
        "} catch (error: unknown) {",
        "  if (error instanceof WorkerPoolError) {",
        "    crashExitCode = error.exitCode ?? -2;",
        "  }",
        "}",
        "const recovered = await floorPool.run(9);",
        "await floorPool[Symbol.asyncDispose]();",
        "",
        "// 3. Custom execute with zero-copy ArrayBuffer transfer",
        "await using transferPool = createWorkerPool<Uint8Array, Uint8Array>(",
        '  (workerOptions) => spawnModule(new URL("./pool_worker.ts", import.meta.url), workerOptions),',
        "  {",
        "    concurrency: 2,",
        "    async execute({ worker, input, nextMessage }) {",
        "      worker.postMessage(input, { transfer: [input.buffer] });",
        "      return (await nextMessage()) as Uint8Array;",
        "    },",
        "  },",
        ");",
        "const doubledBytes = await transferPool.run(new Uint8Array([3, 5, 7]));",
        'console.log(`${squares.join(",")}|${afterImmediateReap}|${pair.join(",")}|${afterTimedReap}|${crashExitCode}|${recovered}|${Array.from(doubledBytes).join(",")}`);',
        "",
      ].join("\n"),
    );

    const compileResult = await compileTestBinary(mainPath, binaryPath);
    expect(compileResult.stderrText()).toBe("");
    expect(compileResult.success).toBe(true);

    const runResult = await exec(binaryPath);
    expect(runResult.stderrText()).toBe("");
    expect(runResult.success).toBe(true);
    expect(runResult.stdoutText()).toBe("4,9,16,25|0|36,49|1|42|81|6,10,14\n");
  });

  test("AOT-compiles inline spawnFunction pools, forkFunction processes, and rejects lexical captures", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-fn-worker-",
    });
    const appDirectory = join(temporaryDirectory.path, "app");
    const captureDirectory = join(temporaryDirectory.path, "capture");
    await Promise.all([
      createDirectory(appDirectory, { recursive: true }),
      createDirectory(captureDirectory, { recursive: true }),
    ]);

    const mathHelperPath = join(appDirectory, "math_helper.ts");
    await writeText(
      mathHelperPath,
      "export function triple(value: number): number {\n  return value * 3;\n}\n",
    );

    const mainPath = join(appDirectory, "fn_main.ts");
    const binaryPath = join(appDirectory, "fn_app");
    await writeText(
      mainPath,
      [
        'import { createWorkerPool } from "ttunlov:concurrency/pool";',
        'import { forkFunction } from "ttunlov:concurrency/processes";',
        'import { spawnFunction } from "ttunlov:concurrency/threads";',
        'import { onMessage, postMessage } from "ttunlov:concurrency/workers";',
        'import { exit } from "ttunlov:runtime/lifecycle";',
        'import { triple } from "./math_helper.ts";',
        "",
        "await using threadPool = createWorkerPool<number, number>(",
        "  (workerOptions) =>",
        "    spawnFunction(() => {",
        "      onMessage((value: unknown) => {",
        "        postMessage(triple(value as number));",
        "      });",
        "    }, workerOptions),",
        "  { concurrency: 2, idleTimeoutMilliseconds: 0 },",
        ");",
        "const tripled = await threadPool.mapAll([2, 4, 6]);",
        "",
        "let forkReply = '';",
        "await using forked = await forkFunction(",
        "  () => {",
        "    onMessage((value: unknown) => {",
        "      postMessage(`fork:${triple(value as number)}`);",
        "      exit(0);",
        "    });",
        "  },",
        "  {",
        "    onMessage(reply: unknown) {",
        "      forkReply = String(reply);",
        "    },",
        "  },",
        ");",
        "const forkExitPromise = new Promise<number>((resolve) => {",
        "  forked.onExit((code: number) => { resolve(code); });",
        "});",
        "forked.postMessage(7);",
        "const forkExit = await forkExitPromise;",
        'console.log(`${tripled.join(",")}|${forkReply}|${forkExit}`);',
        "",
      ].join("\n"),
    );

    const capturePath = join(captureDirectory, "capture_main.ts");
    const captureBinaryPath = join(captureDirectory, "capture_should_not_exist");
    await writeText(
      capturePath,
      [
        'import { spawnFunction } from "ttunlov:concurrency/threads";',
        "const outerValue = 123;",
        "await spawnFunction(() => {",
        "  console.log(outerValue);",
        "});",
        "",
      ].join("\n"),
    );

    const [okCompile, captureCompile] = await Promise.all([
      compileTestBinary(mainPath, binaryPath),
      compileTestBinary(capturePath, captureBinaryPath),
    ]);

    expect(okCompile.stderrText()).toBe("");
    expect(okCompile.success).toBe(true);
    expect(captureCompile.success).toBe(false);
    expect(captureCompile.stderrText()).toContain("cannot capture lexical binding `outerValue`");

    const runResult = await exec(binaryPath);
    expect(runResult.stderrText()).toBe("");
    expect(runResult.success).toBe(true);
    expect(runResult.stdoutText()).toBe("6,12,18|fork:21|0\n");
  });
});
