/**
 * Tests for `ttunlov:app/tray` covering error types, click button constants, icon validation,
 * invalid menu handle rejection, and windowless tray icon lifecycle with deterministic mock host.
 */
import type { Menu } from "ttunlov:app/menu";
import { createTrayIcon, TRAY_CLICK_BUTTON, TrayIconError } from "ttunlov:app/tray";
import { createTemporaryDirectory, writeText } from "ttunlov:io/filesystem";
import { exec } from "ttunlov:io/shell";
import { join } from "ttunlov:platform/path";
import {
  getHostTemplateDirectoryArguments,
  getTtunlovBinaryPath,
} from "ttunlov:test/_internal/binary";
import { assertRejects } from "ttunlov:test/asserts";
import { expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

// Valid 1x1 transparent PNG bytes.
const MINIMAL_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe("ttunlov:app/tray", () => {
  test("TrayIconError and TRAY_CLICK_BUTTON expose expected values", () => {
    const rootCause = new Error("tray host missing");
    const trayError = new TrayIconError("failed to register", { cause: rootCause });
    expect(trayError).toBeInstanceOf(Error);
    expect(trayError).toBeInstanceOf(TrayIconError);
    expect(trayError.name).toBe("TrayIconError");
    expect(trayError.message).toBe("failed to register");
    expect(trayError.cause).toBe(rootCause);

    expect(TRAY_CLICK_BUTTON).toEqual({
      left: "left",
      right: "right",
      middle: "middle",
    });
  });

  test("rejects empty icon, invalid image bytes, and invalid menu handle", async () => {
    await assertRejects(() => createTrayIcon({ icon: new Uint8Array([]) }), TrayIconError);
    await assertRejects(
      () => createTrayIcon({ icon: new Uint8Array([1, 2, 3, 4]) }),
      TrayIconError,
    );

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    const invalidMenu = {
      disposed: false,
      setItemChecked() {},
      setItemEnabled() {},
      setItemLabel() {},
      [Symbol.dispose]() {},
    } as unknown as Menu;

    await assertRejects(
      () => createTrayIcon({ icon: MINIMAL_PNG_BYTES, menu: invalidMenu }),
      TrayIconError,
    );
  });

  test("supports windowless tray creation, updates, subscriptions, and disposal in mock mode", async () => {
    await using temporaryDirectory = await createTemporaryDirectory({
      prefix: "ttunlov-ui-tray-",
    });

    const scriptPath = join(temporaryDirectory.path, "tray_lifecycle.ts");
    await writeText(
      scriptPath,
      [
        'import { createMenu, MENU_ITEM_TYPE } from "ttunlov:app/menu";',
        'import { createTrayIcon, TrayIconError } from "ttunlov:app/tray";',
        "",
        "const pngBytes = new Uint8Array([",
        "  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,",
        "  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,",
        "  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,",
        "  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,",
        "  0x42, 0x60, 0x82,",
        "]);",
        "",
        'using menu = createMenu([{ type: MENU_ITEM_TYPE.action, id: "open", label: "Open" }]);',
        "const tray = await createTrayIcon({",
        "  icon: pngBytes,",
        '  tooltip: "Initial",',
        '  title: "Idle",',
        "  menu,",
        "  showMenuOnLeftClick: true,",
        "});",
        "const activeBefore = !tray.disposed;",
        "const clickSubscription = tray.onClick(() => {});",
        "const doubleClickSubscription = tray.onDoubleClick(() => {});",
        'tray.setTooltip("Updated");',
        "tray.setTooltip(null);",
        'tray.setTitle("Busy");',
        "tray.setTitle(null);",
        "tray.setMenu(null);",
        "tray.setMenu(menu);",
        "tray.setIcon(pngBytes);",
        "let invalidIconRejected = false;",
        "try {",
        "  tray.setIcon(new Uint8Array([]));",
        "} catch (error: unknown) {",
        "  invalidIconRejected = error instanceof TrayIconError;",
        "}",
        "clickSubscription[Symbol.dispose]();",
        "doubleClickSubscription[Symbol.dispose]();",
        "await tray[Symbol.asyncDispose]();",
        "await tray[Symbol.asyncDispose]();",
        "const disposedAfter = tray.disposed;",
        "let mutationAfterDisposeRejected = false;",
        "try {",
        '  tray.setTooltip("Should Fail");',
        "} catch (error: unknown) {",
        "  mutationAfterDisposeRejected = error instanceof TrayIconError;",
        "}",
        "console.log(`${activeBefore}|${invalidIconRejected}|${disposedAfter}|${mutationAfterDisposeRejected}`);",
        "",
      ].join("\n"),
    );

    const binaryPath = join(temporaryDirectory.path, "tray_lifecycle");
    const templateArgs = await getHostTemplateDirectoryArguments();
    const compileResult = await exec(getTtunlovBinaryPath(), {
      arguments: ["compile", ...templateArgs, scriptPath, "--output", binaryPath],
    });
    expect(compileResult.success).toBe(true);

    const runResult = await exec(binaryPath, {
      environment: { TTUNLOV_TEST_TRAY_HEADLESS: "1" },
    });
    expect(runResult.success).toBe(true);
    expect(runResult.stdoutText().trim()).toBe("true|true|true|true");
  });
});
