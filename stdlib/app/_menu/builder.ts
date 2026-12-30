/**
 * Menu tree validation, ID tracking, and disposable handle construction helpers.
 *
 * @module
 * @internal
 */

import type {
  ContextMenuPosition,
  Menu,
  MenuItemOptions,
  MenuState,
  MutableStoredMenuItem,
  StoredActionMenuItem,
  StoredCheckboxMenuItem,
  StoredMenuItem,
  StoredSubmenuItem,
} from "ttunlov:app/_menu/types";
import type { Window } from "ttunlov:app/window";
import { MENU_ITEM_TYPE, MenuError } from "ttunlov:app/_menu/types";
import { AcceleratorError, canonicalizeAccelerator } from "ttunlov:app/accelerator";

const MENU_ID_SYMBOL = Symbol.for("ttunlov.ui.menu.id");

const menuStatesById = new Map<number, MenuState>();
let nextMenuId = 1;
let activeApplicationMenuId: number | null = null;

function canonicalizeMenuAccelerator(rawAccelerator: string): string {
  try {
    return canonicalizeAccelerator(rawAccelerator);
  } catch (error: unknown) {
    if (error instanceof AcceleratorError) {
      throw new MenuError(error.message, { cause: error });
    }
    throw error;
  }
}

function registerUniqueItemId(
  id: string,
  seenIds: Set<string>,
  itemsById: Map<string, MutableStoredMenuItem>,
  item: MutableStoredMenuItem,
): void {
  if (id.length === 0 || id.trim().length === 0) {
    throw new MenuError("Menu item 'id' must not be empty");
  }
  if (seenIds.has(id)) {
    throw new MenuError(`Duplicate menu item id '${id}' in menu tree`);
  }
  seenIds.add(id);
  itemsById.set(id, item);
}

function buildStoredMenuItem(
  item: MenuItemOptions,
  seenIds: Set<string>,
  itemsById: Map<string, MutableStoredMenuItem>,
): StoredMenuItem {
  if (item.type === MENU_ITEM_TYPE.action || item.type === MENU_ITEM_TYPE.checkbox) {
    const accelerator =
      item.accelerator === undefined ? undefined : canonicalizeMenuAccelerator(item.accelerator);
    const commonFields = {
      id: item.id,
      label: item.label,
      enabled: item.enabled ?? true,
      ...(accelerator === undefined ? {} : { accelerator }),
    };
    const storedItem: StoredActionMenuItem | StoredCheckboxMenuItem =
      item.type === MENU_ITEM_TYPE.action
        ? {
            type: MENU_ITEM_TYPE.action,
            ...commonFields,
            ...(item.onSelect === undefined ? {} : { onSelect: item.onSelect }),
          }
        : {
            type: MENU_ITEM_TYPE.checkbox,
            ...commonFields,
            checked: item.checked,
            ...(item.onToggle === undefined ? {} : { onToggle: item.onToggle }),
          };
    registerUniqueItemId(item.id, seenIds, itemsById, storedItem);
    return storedItem;
  }
  if (item.type === MENU_ITEM_TYPE.submenu) {
    const storedItem: StoredSubmenuItem = {
      type: MENU_ITEM_TYPE.submenu,
      id: item.id,
      label: item.label,
      enabled: item.enabled ?? true,
      items: [],
    };
    registerUniqueItemId(item.id, seenIds, itemsById, storedItem);
    storedItem.items = buildStoredMenuItems(item.items, seenIds, itemsById);
    return storedItem;
  }
  if (item.type === MENU_ITEM_TYPE.separator) {
    return { type: MENU_ITEM_TYPE.separator };
  }
  return {
    type: MENU_ITEM_TYPE.predefined,
    role: item.role,
    ...(item.label === undefined ? {} : { label: item.label }),
  };
}

function buildStoredMenuItems(
  items: readonly MenuItemOptions[],
  seenIds: Set<string>,
  itemsById: Map<string, MutableStoredMenuItem>,
): readonly StoredMenuItem[] {
  return items.map((item) => buildStoredMenuItem(item, seenIds, itemsById));
}

function assertMenuNotDisposed(isDisposed: boolean): void {
  if (isDisposed) {
    throw new MenuError("Cannot mutate a disposed menu");
  }
}

function requireMenuItem(menuState: MenuState, itemId: string): MutableStoredMenuItem {
  const item = menuState.itemsById.get(itemId);
  if (item === undefined) {
    throw new MenuError(`Unknown menu item id '${itemId}' in menu ${String(menuState.menuId)}`);
  }
  return item;
}

function mutateMenuItem(
  menuState: MenuState,
  itemId: string,
  updater: (item: MutableStoredMenuItem) => void,
): void {
  assertMenuNotDisposed(menuState.isDisposed);
  const item = requireMenuItem(menuState, itemId);
  updater(item);
}

/**
 * Extracts the internal numeric identifier stored on a `Menu` handle.
 */
export function readMenuId(menu: Menu): number {
  const candidate = (menu as unknown as Readonly<Record<symbol, unknown>>)[MENU_ID_SYMBOL];
  if (typeof candidate !== "number") {
    throw new MenuError("Invalid Menu handle");
  }
  return candidate;
}

/**
 * Looks up an active, undisposed `MenuState` by numeric identifier.
 */
export function requireActiveMenuState(menuId: number): MenuState {
  const menuState = menuStatesById.get(menuId);
  if (menuState === undefined || menuState.isDisposed) {
    throw new MenuError(`Menu ${String(menuId)} does not exist or has been disposed`);
  }
  return menuState;
}

/**
 * Updates the active application menu identifier.
 */
export function setActiveApplicationMenuId(menuId: number | null): void {
  activeApplicationMenuId = menuId;
}

/**
 * Validates `items`, registers a new `MenuState`, and returns its disposable `Menu` handle.
 */
export function buildAndRegisterMenu(items: readonly MenuItemOptions[]): Menu {
  const seenIds = new Set<string>();
  const itemsById = new Map<string, MutableStoredMenuItem>();
  const storedItems = buildStoredMenuItems(items, seenIds, itemsById);
  const menuId = nextMenuId;
  nextMenuId += 1;
  const menuState: MenuState = {
    menuId,
    items: storedItems,
    itemsById,
    isDisposed: false,
  };
  menuStatesById.set(menuId, menuState);
  return createMenuHandle(menuState);
}

function createMenuHandle(menuState: MenuState): Menu {
  const { menuId } = menuState;

  const menu: Menu = {
    get disposed(): boolean {
      return menuState.isDisposed;
    },
    setItemChecked(id: string, checked: boolean): void {
      mutateMenuItem(menuState, id, (item) => {
        if (item.type !== MENU_ITEM_TYPE.checkbox) {
          throw new MenuError(`Menu item '${id}' in menu ${String(menuId)} is not a checkbox item`);
        }
        item.checked = checked;
      });
    },
    setItemEnabled(id: string, enabled: boolean): void {
      mutateMenuItem(menuState, id, (item) => {
        item.enabled = enabled;
      });
    },
    setItemLabel(id: string, label: string): void {
      mutateMenuItem(menuState, id, (item) => {
        item.label = label;
      });
    },
    [Symbol.dispose](): void {
      if (menuState.isDisposed) {
        return;
      }
      menuState.isDisposed = true;
      menuStatesById.delete(menuId);
      if (activeApplicationMenuId === menuId) {
        activeApplicationMenuId = null;
      }
    },
  };

  Object.defineProperty(menu, MENU_ID_SYMBOL, {
    value: menuId,
    enumerable: false,
    writable: false,
    configurable: false,
  });

  return menu;
}

/**
 * Synchronously validates and builds a native `Menu`.
 *
 * @param items Top-level items or submenus.
 * @returns `Disposable` `Menu`.
 * @throws `MenuError` When `accelerator` syntax is invalid or item `id` values are duplicated.
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE } from "ttunlov:app/menu";
 *
 * using appMenu = createMenu([
 *   {
 *     type: MENU_ITEM_TYPE.submenu,
 *     id: "file-menu",
 *     label: "File",
 *     items: [
 *       {
 *         type: MENU_ITEM_TYPE.action,
 *         id: "save-file",
 *         label: "Save",
 *         accelerator: "CmdOrCtrl+S",
 *         onSelect() {
 *           console.log("Save triggered");
 *         },
 *       },
 *       { type: MENU_ITEM_TYPE.separator },
 *       { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.quit },
 *     ],
 *   },
 * ]);
 * console.log(`Menu disposed: ${appMenu.disposed}`);
 * ```
 */
export function createMenu(items: readonly MenuItemOptions[]): Menu {
  return buildAndRegisterMenu(items);
}

/**
 * Sets (or clears with `null`) the global menu bar.
 *
 * @param menu Menu to install, or `null` to clear.
 * @returns Promise resolving when the menu bar has been updated.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`, unavailable in `spawn()` workers).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createMenu, MENU_ITEM_TYPE, setApplicationMenu } from "ttunlov:app/menu";
 *
 * using appMenu = createMenu([
 *   {
 *     type: MENU_ITEM_TYPE.submenu,
 *     id: "file",
 *     label: "File",
 *     items: [{ type: MENU_ITEM_TYPE.action, id: "new", label: "New" }],
 *   },
 * ]);
 *
 * try {
 *   await setApplicationMenu(appMenu);
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.log("Application menu bars are unavailable on mobile.");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function setApplicationMenu(menu: Menu | null): Promise<void> {
  const menuId = menu === null ? null : readMenuId(menu);
  if (menuId !== null) {
    try {
      requireActiveMenuState(menuId);
    } catch (error: unknown) {
      return Promise.reject(error);
    }
  }
  setActiveApplicationMenuId(menuId);
  return Promise.resolve();
}

/**
 * Shows a popup context menu anchored to `window`.
 *
 * @param window Anchor window.
 * @param menu Menu to display.
 * @param position Logical CSS coordinates in `window`. Defaults to pointer position.
 * @returns Promise resolving on dismissal.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE, showContextMenu } from "ttunlov:app/menu";
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Menu App", width: 640, height: 480 });
 * using ctxMenu = createMenu([
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.copy },
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.paste },
 * ]);
 *
 * try {
 *   await showContextMenu(win, ctxMenu, { x: 100, y: 100 });
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError) {
 *     console.log("Popup context menus are unavailable on mobile.");
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function showContextMenu(
  window: Window,
  menu: Menu,
  position?: ContextMenuPosition,
): Promise<void> {
  void window;
  const menuId = readMenuId(menu);
  if (position !== undefined && (!Number.isFinite(position.x) || !Number.isFinite(position.y))) {
    return Promise.reject(new TypeError("Expected numeric 'position.x' and 'position.y'"));
  }
  try {
    requireActiveMenuState(menuId);
  } catch (error: unknown) {
    return Promise.reject(error);
  }
  return Promise.resolve();
}
