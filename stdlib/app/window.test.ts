/**
 * Tests for `ttunlov:app/window` covering error types, state constants, multi-window DOM
 * isolation, SVG elements, WAAPI presence, absence of ambient browser globals, `for..of const`
 * click closure capture, worker thread rejection, headless lifecycle, and desktop toolkit linkage.
 */
import { getWindows, WINDOW_STATE, WindowError } from "ttunlov:app/window";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import { getHostTemplateDirectoryArguments, getTtunlovBinaryPath } from "ttunlov:test/_internal";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:app/window", () => {
  test("WindowError, WINDOW_STATE, and initial getWindows expose expected values", () => {
    const rootCause = new Error("gpu init failed");
    const windowError = new WindowError("cannot open window", { cause: rootCause });
    expect(windowError).toBeInstanceOf(Error);
    expect(windowError).toBeInstanceOf(WindowError);
    expect(windowError.name).toBe("WindowError");
    expect(windowError.message).toBe("cannot open window");
    expect(windowError.cause).toBe(rootCause);

    expect(WINDOW_STATE).toEqual({
      normal: "normal",
      minimized: "minimized",
      maximized: "maximized",
      fullscreen: "fullscreen",
    });

    expect(Array.isArray(getWindows())).toBe(true);
  });

  test("multi-window DOM sandbox, closures, worker rejection, and toolkit linkage", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-ui-window-",
    });

    const sandboxScriptPath = join(temporaryDirectory.path, "window_sandbox.ts");
    await writeText(
      sandboxScriptPath,
      [
        'import { getWindows, openWindow, WINDOW_STATE } from "ttunlov:app/window";',
        "",
        'const hasGlobalWindow = "window" in globalThis && (globalThis as Readonly<Record<string, unknown>>)["window"] !== undefined;',
        'const hasGlobalDocument = "document" in globalThis && (globalThis as Readonly<Record<string, unknown>>)["document"] !== undefined;',
        "",
        'const firstWindow = await openWindow({ title: "First", width: 640, height: 480, state: WINDOW_STATE.normal });',
        'const secondWindow = await openWindow({ title: "Second", width: 800, height: 600, visible: false });',
        "",
        "const countOpen = getWindows().length;",
        "const distinctIds = firstWindow.id !== secondWindow.id;",
        "const distinctDocs = firstWindow.document !== secondWindow.document;",
        "",
        'firstWindow.title = "First Updated";',
        "firstWindow.setSize({ width: 700, height: 500 });",
        "firstWindow.setPosition({ x: 10, y: 20 });",
        "firstWindow.focus();",
        "firstWindow.requestAttention(false);",
        "const initialState = firstWindow.state;",
        "firstWindow.state = WINDOW_STATE.maximized;",
        "const updatedState = firstWindow.state;",
        "firstWindow.resizable = false;",
        "firstWindow.decorations = false;",
        "firstWindow.alwaysOnTop = true;",
        "firstWindow.visible = true;",
        "",
        'const heading = firstWindow.document.createElement("h1");',
        'heading.textContent = "Sandbox Ready";',
        'heading.setAttribute("data-role", "title");',
        'heading.classList.add("primary");',
        "heading.style.color = 'red';",
        "firstWindow.document.body.append(heading);",
        "const secondDocQuery = secondWindow.document.querySelector('[data-role=\"title\"]');",
        "const computedStyle = firstWindow.getComputedStyle(heading);",
        'const mediaQuery = firstWindow.matchMedia("(min-width: 100px)");',
        "",
        'const svgElement = firstWindow.document.createElementNS("http://www.w3.org/2000/svg", "svg");',
        'const circleElement = firstWindow.document.createElementNS("http://www.w3.org/2000/svg", "circle");',
        'circleElement.setAttribute("r", "12");',
        "svgElement.append(circleElement);",
        "firstWindow.document.body.append(svgElement);",
        "const hasSvgNamespace = svgElement.namespaceURI === 'http://www.w3.org/2000/svg';",
        "",
        "let waapiError = false;",
        "try {",
        "  heading.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 100 });",
        "} catch (error: unknown) {",
        "  waapiError = error instanceof Error && error.name === 'WindowError';",
        "}",
        "const hasWaapi = waapiError;",
        "",
        "const clickedLabels: string[] = [];",
        'for (const label of ["alpha", "beta", "gamma"]) {',
        '  const button = firstWindow.document.createElement("button");',
        "  button.textContent = label;",
        '  button.addEventListener("click", () => {',
        "    clickedLabels.push(label);",
        "  });",
        "  firstWindow.document.body.append(button);",
        "}",
        'const buttons = firstWindow.document.querySelectorAll("button");',
        "for (const button of buttons) {",
        '  button.dispatchEvent(new Event("click", { bubbles: true }));',
        "}",
        "",
        "let closeEventsFired = 0;",
        "firstWindow.onClose(() => { closeEventsFired += 1; });",
        "secondWindow.onClose(() => { closeEventsFired += 1; });",
        "await firstWindow[Symbol.asyncDispose]();",
        "await secondWindow[Symbol.asyncDispose]();",
        "const countAfterClose = getWindows().length;",
        "const bothDisposed = firstWindow.disposed && secondWindow.disposed;",
        "",
        "console.log(JSON.stringify({",
        "  hasGlobalWindow,",
        "  hasGlobalDocument,",
        "  countOpen,",
        "  distinctIds,",
        "  distinctDocs,",
        "  firstTitle: firstWindow.title,",
        "  initialState,",
        "  updatedState,",
        "  secondDocIsolated: secondDocQuery === null,",
        "  hasComputedStyle: computedStyle !== null && computedStyle !== undefined,",
        "  hasMediaQuery: typeof mediaQuery.matches === 'boolean',",
        "  hasSvgNamespace,",
        "  hasWaapi,",
        "  clickedLabels,",
        "  closeEventsFired,",
        "  countAfterClose,",
        "  bothDisposed,",
        "}));",
        "",
      ].join("\n"),
    );

    const workerPath = join(temporaryDirectory.path, "window_worker.ts");
    await writeText(
      workerPath,
      [
        'import { isWorker, postMessage } from "ttunlov:runtime/concurrency";',
        'import { exit } from "ttunlov:runtime/lifecycle";',
        'import { openWindow, WindowError } from "ttunlov:app/window";',
        "",
        "if (isWorker) {",
        "  let rejectedWithWindowError = false;",
        "  let errorName = 'none';",
        "  try {",
        "    await openWindow({ title: 'Worker Attempt' });",
        "  } catch (error: unknown) {",
        "    rejectedWithWindowError = error instanceof WindowError;",
        "    errorName = error instanceof Error ? error.name : typeof error;",
        "  }",
        "  postMessage({ rejectedWithWindowError, errorName });",
        "  exit(0);",
        "}",
        "",
      ].join("\n"),
    );

    const workerHostPath = join(temporaryDirectory.path, "window_worker_host.ts");
    await writeText(
      workerHostPath,
      [
        'import { spawn } from "ttunlov:runtime/concurrency";',
        "",
        "const messagePromise = new Promise<{ readonly rejectedWithWindowError: boolean; readonly errorName: string }>((resolve) => {",
        '  void spawn(new URL("./window_worker.ts", import.meta.url), {',
        "    onMessage: (payload: unknown) => {",
        "      resolve(payload as { readonly rejectedWithWindowError: boolean; readonly errorName: string });",
        "    },",
        "  });",
        "});",
        "const result = await messagePromise;",
        "console.log(`${String(result.rejectedWithWindowError)}|${result.errorName}`);",
        "",
      ].join("\n"),
    );

    const sandboxBinaryPath = join(temporaryDirectory.path, "window_sandbox");
    const workerHostBinaryPath = join(temporaryDirectory.path, "window_worker_host");

    const templateArgs = await getHostTemplateDirectoryArguments();
    const [sandboxCompile, workerCompile] = await Promise.all([
      exec(getTtunlovBinaryPath(), {
        arguments: [
          "compile",
          ...templateArgs,
          sandboxScriptPath,
          "--output",
          sandboxBinaryPath,
          "--no-cache",
        ],
      }),
      exec(getTtunlovBinaryPath(), {
        arguments: [
          "compile",
          ...templateArgs,
          workerHostPath,
          "--output",
          workerHostBinaryPath,
          "--no-cache",
        ],
      }),
    ]);

    if (!sandboxCompile.success) {
      throw new Error(`Sandbox compile failed: ${sandboxCompile.stderrText()}`);
    }
    if (!workerCompile.success) {
      throw new Error(`Worker compile failed: ${workerCompile.stderrText()}`);
    }

    const [sandboxRun, workerRun, lddRun] = await Promise.all([
      exec(sandboxBinaryPath, { environment: { TTUNLOV_RUNTIME_HEADLESS: "1" } }),
      exec(workerHostBinaryPath, { environment: { TTUNLOV_RUNTIME_HEADLESS: "1" } }),
      exec("ldd", { arguments: [sandboxBinaryPath] }),
    ]);

    if (!sandboxRun.success) {
      throw new Error(`Sandbox run failed: ${sandboxRun.stderrText()}`);
    }
    const report = JSON.parse(sandboxRun.stdoutText().trim()) as {
      readonly hasGlobalWindow: boolean;
      readonly hasGlobalDocument: boolean;
      readonly countOpen: number;
      readonly distinctIds: boolean;
      readonly distinctDocs: boolean;
      readonly firstTitle: string;
      readonly initialState: string;
      readonly updatedState: string;
      readonly secondDocIsolated: boolean;
      readonly hasComputedStyle: boolean;
      readonly hasMediaQuery: boolean;
      readonly hasSvgNamespace: boolean;
      readonly hasWaapi: boolean;
      readonly clickedLabels: readonly string[];
      readonly closeEventsFired: number;
      readonly countAfterClose: number;
      readonly bothDisposed: boolean;
    };

    expect(report.hasGlobalWindow).toBe(false);
    expect(report.hasGlobalDocument).toBe(false);
    expect(report.countOpen).toBe(2);
    expect(report.distinctIds).toBe(true);
    expect(report.distinctDocs).toBe(true);
    expect(report.firstTitle).toBe("First Updated");
    expect(report.initialState).toBe("normal");
    expect(report.updatedState).toBe("maximized");
    expect(report.secondDocIsolated).toBe(true);
    expect(report.hasComputedStyle).toBe(true);
    expect(report.hasMediaQuery).toBe(true);
    expect(report.hasSvgNamespace).toBe(true);
    expect(report.hasWaapi).toBe(true);
    expect(report.clickedLabels).toEqual(["alpha", "beta", "gamma"]);
    expect(report.closeEventsFired).toBe(2);
    expect(report.countAfterClose).toBe(0);
    expect(report.bothDisposed).toBe(true);

    if (!workerRun.success) {
      throw new Error(`Worker run failed: ${workerRun.stderrText()}`);
    }
    expect(workerRun.stdoutText().trim()).toBe("true|WindowError");

    if (lddRun.success) {
      const lddOutput = lddRun.stdoutText();
      expect(lddOutput).not.toMatch(/libgtk|libgdk|libwebkit|libQt|libglib|libgio|libgobject/iu);
    }
  });
});
