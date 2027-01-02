/**
 * Tests for `ttunlov:app/dialogs` covering error types, level constants, headless rejection
 * behavior, affirmative/negative/cancel result normalization, text prompts, and color clamping.
 */
import { DIALOG_LEVEL, DialogError } from "ttunlov:app/dialogs";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:app/dialogs", () => {
  test("DialogError and DIALOG_LEVEL expose expected values", () => {
    const rootCause = new Error("display server unavailable");
    const dialogError = new DialogError("cannot present", { cause: rootCause });
    expect(dialogError).toBeInstanceOf(Error);
    expect(dialogError).toBeInstanceOf(DialogError);
    expect(dialogError.name).toBe("DialogError");
    expect(dialogError.message).toBe("cannot present");
    expect(dialogError.cause).toBe(rootCause);

    expect(DIALOG_LEVEL).toEqual({
      error: "error",
      info: "info",
      warning: "warning",
    });
  });

  test("handles headless rejection and mock result normalization concurrently", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-ui-dialogs-",
    });

    const probeScriptPath = join(temporaryDirectory.path, "dialogs_probe.ts");
    await writeText(
      probeScriptPath,
      [
        'import { getArguments } from "ttunlov:runtime/process";',
        "import {",
        "  alert,",
        "  ask,",
        "  askCancelable,",
        "  confirm,",
        "  DIALOG_LEVEL,",
        "  DialogError,",
        "  pickColor,",
        "  prompt,",
        "  promptMultiline,",
        "  promptPassword,",
        '} from "ttunlov:app/dialogs";',
        "",
        "const scenario = getArguments()[0] ?? 'headless';",
        "if (scenario === 'headless') {",
        "  const outcomes: string[] = [];",
        "  for (const [label, action] of [",
        '    ["alert", () => alert("msg", { title: "Title", detail: "Detail", level: DIALOG_LEVEL.info })],',
        '    ["confirm", () => confirm("msg", { level: DIALOG_LEVEL.warning })],',
        '    ["ask", () => ask("msg", { level: DIALOG_LEVEL.error })],',
        '    ["askCancelable", () => askCancelable("msg")],',
        '    ["prompt", () => prompt("msg", { defaultValue: "seed" })],',
        '    ["promptMultiline", () => promptMultiline("msg")],',
        '    ["promptPassword", () => promptPassword("msg")],',
        '    ["pickColor", () => pickColor({ initialColor: { red: -10, green: 300, blue: Number.NaN } })],',
        "  ] as const) {",
        "    try {",
        "      await action();",
        "      outcomes.push(`${label}:resolved`);",
        "    } catch (error: unknown) {",
        '      outcomes.push(`${label}:${error instanceof DialogError ? "DialogError" : "other"}`);',
        "    }",
        "  }",
        '  console.log(outcomes.join("|"));',
        "} else {",
        '  await alert("Notice");',
        '  const confirmed = await confirm("Proceed?");',
        '  const asked = await ask("Continue?");',
        '  const triState = await askCancelable("Save?");',
        "  console.log(`${String(confirmed)}|${String(asked)}|${String(triState)}`);",
        "}",
        "",
      ].join("\n"),
    );

    const probeBinaryPath = join(temporaryDirectory.path, "dialogs_probe");
    const templateArgs = await getHostTemplateDirectoryArguments();
    const compileResult = await exec(getTtunlovBinaryPath(), {
      arguments: ["compile", ...templateArgs, probeScriptPath, "--output", probeBinaryPath],
    });
    expect(compileResult.success).toBe(true);

    const [headlessResult, okResult, cancelResult, yesResult, noResult, fallbackOkResult] =
      await Promise.all([
        exec(probeBinaryPath, {
          arguments: ["headless"],
          environment: { TTUNLOV_RUNTIME_HEADLESS: "1" },
        }),
        exec(probeBinaryPath, {
          arguments: ["mock"],
          environment: { TTUNLOV_TEST_DIALOG_RESULT: "ok" },
        }),
        exec(probeBinaryPath, {
          arguments: ["mock"],
          environment: { TTUNLOV_TEST_DIALOG_RESULT: "cancel" },
        }),
        exec(probeBinaryPath, {
          arguments: ["mock"],
          environment: { TTUNLOV_TEST_DIALOG_RESULT: "yes" },
        }),
        exec(probeBinaryPath, {
          arguments: ["mock"],
          environment: { TTUNLOV_TEST_DIALOG_RESULT: "no" },
        }),
        exec(probeBinaryPath, {
          arguments: ["mock"],
          environment: { TTUNLOV_TEST_DIALOG_RESULT: "blitz-fallback:ok" },
        }),
      ]);

    expect(headlessResult.success).toBe(true);
    expect(headlessResult.stdoutText().trim()).toBe(
      "alert:DialogError|confirm:DialogError|ask:DialogError|askCancelable:DialogError|prompt:DialogError|promptMultiline:DialogError|promptPassword:DialogError|pickColor:DialogError",
    );

    expect(okResult.success).toBe(true);
    expect(okResult.stdoutText().trim()).toBe("true|true|true");

    expect(cancelResult.success).toBe(true);
    expect(cancelResult.stdoutText().trim()).toBe("false|false|null");

    expect(yesResult.success).toBe(true);
    expect(yesResult.stdoutText().trim()).toBe("true|true|true");

    expect(noResult.success).toBe(true);
    expect(noResult.stdoutText().trim()).toBe("false|false|false");

    expect(fallbackOkResult.success).toBe(true);
    expect(fallbackOkResult.stdoutText().trim()).toBe("true|true|true");
  });
});
