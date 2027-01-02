/**
 * Tests for `ttunlov:app/menu` covering item types, predefined roles, accelerator validation,
 * duplicate ID rejection, item mutation methods, handle validation, and disposal semantics.
 */
import type { Menu } from "ttunlov:app/menu";
import { AcceleratorError } from "ttunlov:app/accelerator";
import {
  createMenu,
  MENU_ITEM_TYPE,
  MenuError,
  PREDEFINED_MENU_ROLE,
  setApplicationMenu,
} from "ttunlov:app/menu";
import { assertRejects, assertThrows, expect } from "ttunlov:test/expect";
import { describe, test } from "ttunlov:test/runner";

describe("ttunlov:app/menu", () => {
  test("MenuError and constants expose expected values", () => {
    const rootCause = new Error("nested");
    const menuError = new MenuError("bad menu", { cause: rootCause });
    expect(menuError).toBeInstanceOf(Error);
    expect(menuError).toBeInstanceOf(MenuError);
    expect(menuError.name).toBe("MenuError");
    expect(menuError.message).toBe("bad menu");
    expect(menuError.cause).toBe(rootCause);

    expect(MENU_ITEM_TYPE).toEqual({
      action: "action",
      checkbox: "checkbox",
      submenu: "submenu",
      separator: "separator",
      predefined: "predefined",
    });

    expect(PREDEFINED_MENU_ROLE.copy).toBe("copy");
    expect(PREDEFINED_MENU_ROLE.paste).toBe("paste");
    expect(PREDEFINED_MENU_ROLE.quit).toBe("quit");
    expect(PREDEFINED_MENU_ROLE.about).toBe("about");
  });

  test("creates empty and complex nested menus and disposes idempotently", () => {
    const emptyMenu = createMenu([]);
    expect(emptyMenu.disposed).toBe(false);
    emptyMenu[Symbol.dispose]();
    expect(emptyMenu.disposed).toBe(true);
    emptyMenu[Symbol.dispose]();
    expect(emptyMenu.disposed).toBe(true);

    using fullMenu = createMenu([
      {
        type: MENU_ITEM_TYPE.submenu,
        id: "file-menu",
        label: "File",
        items: [
          {
            type: MENU_ITEM_TYPE.action,
            id: "save",
            label: "Save",
            accelerator: "primary+s",
            enabled: true,
            onSelect() {
              // No-op callback for registration check.
            },
          },
          {
            type: MENU_ITEM_TYPE.checkbox,
            id: "autosave",
            label: "Auto Save",
            checked: false,
            accelerator: "option+f4",
            onToggle() {
              // No-op callback for registration check.
            },
          },
          { type: MENU_ITEM_TYPE.separator },
          {
            type: MENU_ITEM_TYPE.predefined,
            role: PREDEFINED_MENU_ROLE.quit,
            label: "Exit App",
          },
        ],
      },
      {
        type: MENU_ITEM_TYPE.predefined,
        role: PREDEFINED_MENU_ROLE.copy,
      },
    ]);

    expect(fullMenu.disposed).toBe(false);
  });

  test("rejects empty and duplicate menu item identifiers", () => {
    assertThrows(
      () => createMenu([{ type: MENU_ITEM_TYPE.action, id: "", label: "Empty" }]),
      MenuError,
    );
    assertThrows(
      () => createMenu([{ type: MENU_ITEM_TYPE.action, id: "   ", label: "Blank" }]),
      MenuError,
    );
    assertThrows(
      () =>
        createMenu([
          { type: MENU_ITEM_TYPE.action, id: "duplicate", label: "First" },
          { type: MENU_ITEM_TYPE.action, id: "duplicate", label: "Second" },
        ]),
      MenuError,
    );
    assertThrows(
      () =>
        createMenu([
          { type: MENU_ITEM_TYPE.action, id: "shared", label: "Top" },
          {
            type: MENU_ITEM_TYPE.submenu,
            id: "sub",
            label: "Sub",
            items: [
              { type: MENU_ITEM_TYPE.checkbox, id: "shared", label: "Nested", checked: true },
            ],
          },
        ]),
      MenuError,
    );
  });

  test("wraps invalid accelerator errors in MenuError with AcceleratorError cause", () => {
    let caughtError: unknown;
    try {
      createMenu([
        {
          type: MENU_ITEM_TYPE.action,
          id: "bad-shortcut",
          label: "Bad",
          accelerator: "CmdOrCtrl+Ctrl+S",
        },
      ]);
    } catch (error: unknown) {
      caughtError = error;
    }

    expect(caughtError).toBeInstanceOf(MenuError);
    if (caughtError instanceof MenuError) {
      expect(caughtError.cause).toBeInstanceOf(AcceleratorError);
    }
  });

  test("supports mutating enabled, label, and checkbox checked state", () => {
    using menu = createMenu([
      {
        type: MENU_ITEM_TYPE.submenu,
        id: "view-menu",
        label: "View",
        items: [
          { type: MENU_ITEM_TYPE.action, id: "zoom-in", label: "Zoom In" },
          { type: MENU_ITEM_TYPE.checkbox, id: "sidebar", label: "Sidebar", checked: true },
        ],
      },
    ]);

    menu.setItemEnabled("zoom-in", false);
    menu.setItemLabel("zoom-in", "Zoom In (Disabled)");
    menu.setItemEnabled("view-menu", false);
    menu.setItemLabel("view-menu", "View Options");
    menu.setItemChecked("sidebar", false);
    menu.setItemChecked("sidebar", true);

    assertThrows(() => {
      menu.setItemEnabled("missing", true);
    }, MenuError);
    assertThrows(() => {
      menu.setItemLabel("missing", "Nope");
    }, MenuError);
    assertThrows(() => {
      menu.setItemChecked("missing", true);
    }, MenuError);
    assertThrows(() => {
      menu.setItemChecked("zoom-in", true);
    }, MenuError);
    assertThrows(() => {
      menu.setItemChecked("view-menu", true);
    }, MenuError);
  });

  test("throws MenuError when mutating a disposed menu", () => {
    const menu = createMenu([
      { type: MENU_ITEM_TYPE.checkbox, id: "flag", label: "Flag", checked: false },
    ]);
    menu[Symbol.dispose]();

    assertThrows(() => {
      menu.setItemEnabled("flag", false);
    }, MenuError);
    assertThrows(() => {
      menu.setItemLabel("flag", "Changed");
    }, MenuError);
    assertThrows(() => {
      menu.setItemChecked("flag", true);
    }, MenuError);
  });

  test("setApplicationMenu rejects invalid menu handles and accepts null", async () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- intentional invalid-type input for runtime validation test
    const fakeMenu = {
      disposed: false,
      setItemChecked() {},
      setItemEnabled() {},
      setItemLabel() {},
      [Symbol.dispose]() {},
    } as unknown as Menu;

    assertThrows(() => setApplicationMenu(fakeMenu), MenuError);
    using appMenu = createMenu([{ type: MENU_ITEM_TYPE.action, id: "quit", label: "Quit" }]);
    await setApplicationMenu(appMenu);
    await setApplicationMenu(null);

    const disposedMenu = createMenu([{ type: MENU_ITEM_TYPE.action, id: "gone", label: "Gone" }]);
    disposedMenu[Symbol.dispose]();
    await assertRejects(() => setApplicationMenu(disposedMenu), MenuError);
  });
});
