/**
 * Public option interfaces, constants, error class, and internal state types for desktop menus.
 *
 * @module ttunlov:app/_menu/types
 * @internal
 */

import type { Disposable } from "ttunlov:shared/types";

/**
 * Thrown synchronously for invalid `accelerator` syntax (e.g., `"CmdOrCtrl+Shift+S"`, `"Alt+F4"`),
 * duplicate item `id`s, unknown `id`s in `setItemEnabled()` / `setItemChecked()` / `setItemLabel()`,
 * or `setItemChecked()` on non-checkbox items.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause when `options?.cause` is provided.
 * - `message`: Diagnostic message.
 * - `name`: Always `"MenuError"`.
 * - `stack`: Error stack trace.
 *
 * @example
 * ```ts
 * import { createMenu, MENU_ITEM_TYPE, MenuError } from "ttunlov:app/menu";
 *
 * try {
 *   using menu = createMenu([
 *     { type: MENU_ITEM_TYPE.action, id: "dup", label: "First" },
 *     { type: MENU_ITEM_TYPE.action, id: "dup", label: "Second" },
 *   ]);
 *   console.log(`Created menu (disposed=${menu.disposed})`);
 * } catch (error: unknown) {
 *   if (error instanceof MenuError) {
 *     console.error(`Invalid menu definition: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class MenuError extends Error {
  /**
   * Creates a new `MenuError` with `name === "MenuError"`.
   *
   * @param message Diagnostic message.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "MenuError";
  }
}

/**
 * Frozen lookup of item type discriminators (`action`, `checkbox`, `submenu`, `separator`, `predefined`).
 *
 * @example
 * ```ts
 * import { createMenu, MENU_ITEM_TYPE } from "ttunlov:app/menu";
 *
 * using menu = createMenu([{ type: MENU_ITEM_TYPE.action, id: "new", label: "New File" }]);
 * console.log(`Menu created: ${!menu.disposed}`);
 * ```
 */
export const MENU_ITEM_TYPE: {
  readonly action: "action";
  readonly checkbox: "checkbox";
  readonly submenu: "submenu";
  readonly separator: "separator";
  readonly predefined: "predefined";
} = {
  action: "action",
  checkbox: "checkbox",
  submenu: "submenu",
  separator: "separator",
  predefined: "predefined",
} as const;

/**
 * Frozen lookup of OS-standard predefined menu roles.
 *
 * @example
 * ```ts
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE } from "ttunlov:app/menu";
 *
 * using editMenu = createMenu([
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.cut },
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.copy },
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.paste },
 * ]);
 * console.log(`Edit menu active: ${!editMenu.disposed}`);
 * ```
 */
export const PREDEFINED_MENU_ROLE: {
  readonly about: "about";
  readonly quit: "quit";
  readonly hide: "hide";
  readonly hideOthers: "hideOthers";
  readonly showAll: "showAll";
  readonly undo: "undo";
  readonly redo: "redo";
  readonly cut: "cut";
  readonly copy: "copy";
  readonly paste: "paste";
  readonly selectAll: "selectAll";
  readonly minimize: "minimize";
  readonly maximize: "maximize";
  readonly fullscreen: "fullscreen";
  readonly closeWindow: "closeWindow";
} = {
  about: "about",
  quit: "quit",
  hide: "hide",
  hideOthers: "hideOthers",
  showAll: "showAll",
  undo: "undo",
  redo: "redo",
  cut: "cut",
  copy: "copy",
  paste: "paste",
  selectAll: "selectAll",
  minimize: "minimize",
  maximize: "maximize",
  fullscreen: "fullscreen",
  closeWindow: "closeWindow",
} as const;

/**
 * `"action" | "checkbox" | "submenu" | "separator" | "predefined"` item discriminator.
 *
 * @example
 * ```ts
 * import type { MenuItemType } from "ttunlov:app/menu";
 * import { MENU_ITEM_TYPE } from "ttunlov:app/menu";
 *
 * const itemType: MenuItemType = MENU_ITEM_TYPE.action;
 * console.log(`Item type: ${itemType}`);
 * ```
 */
export type MenuItemType = (typeof MENU_ITEM_TYPE)[keyof typeof MENU_ITEM_TYPE];

/**
 * OS-standard predefined menu role strings.
 *
 * @example
 * ```ts
 * import type { PredefinedMenuRole } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE } from "ttunlov:app/menu";
 *
 * const role: PredefinedMenuRole = PREDEFINED_MENU_ROLE.about;
 * using menu = createMenu([{ type: MENU_ITEM_TYPE.predefined, role }]);
 * console.log(`Menu active: ${!menu.disposed}`);
 * ```
 */
export type PredefinedMenuRole = (typeof PREDEFINED_MENU_ROLE)[keyof typeof PREDEFINED_MENU_ROLE];

/**
 * Clickable action menu item.
 *
 * @example
 * ```ts
 * import type { ActionMenuItemOptions } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE } from "ttunlov:app/menu";
 *
 * const saveItem: ActionMenuItemOptions = {
 *   type: MENU_ITEM_TYPE.action,
 *   id: "save",
 *   label: "Save",
 *   accelerator: "CmdOrCtrl+S",
 *   onSelect() {
 *     console.log("Save selected");
 *   },
 * };
 *
 * using menu = createMenu([saveItem]);
 * console.log(`Menu active: ${!menu.disposed}`);
 * ```
 */
export interface ActionMenuItemOptions {
  /** Keyboard shortcut (e.g., `"CmdOrCtrl+S"`). */
  readonly accelerator?: string;
  /**
   * Whether the item is enabled.
   *
   * @default `true`
   */
  readonly enabled?: boolean;
  /** Unique item identifier. */
  readonly id: string;
  /** Display label. */
  readonly label: string;
  /** Activation callback. */
  readonly onSelect?: () => void | Promise<void>;
  /** Discriminator (`"action"`). */
  readonly type: typeof MENU_ITEM_TYPE.action;
}

/**
 * Toggleable checkbox menu item.
 *
 * @example
 * ```ts
 * import type { CheckboxMenuItemOptions } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE } from "ttunlov:app/menu";
 *
 * const wrapItem: CheckboxMenuItemOptions = {
 *   type: MENU_ITEM_TYPE.checkbox,
 *   id: "word-wrap",
 *   label: "Word Wrap",
 *   checked: true,
 *   onToggle(checked: boolean) {
 *     console.log(`Word Wrap: ${checked}`);
 *   },
 * };
 *
 * using menu = createMenu([wrapItem]);
 * menu.setItemChecked("word-wrap", false);
 * ```
 */
export interface CheckboxMenuItemOptions {
  /** Keyboard shortcut. */
  readonly accelerator?: string;
  /** Initial checked state. */
  readonly checked: boolean;
  /**
   * Whether the item is enabled.
   *
   * @default `true`
   */
  readonly enabled?: boolean;
  /** Unique item identifier. */
  readonly id: string;
  /** Display label. */
  readonly label: string;
  /** Toggle callback receiving the new state. */
  readonly onToggle?: (checked: boolean) => void | Promise<void>;
  /** Discriminator (`"checkbox"`). */
  readonly type: typeof MENU_ITEM_TYPE.checkbox;
}

/**
 * Logical CSS pixel coordinates inside the target `Window` for `showContextMenu()`.
 *
 * @example
 * ```ts
 * import type { ContextMenuPosition } from "ttunlov:app/menu";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE, showContextMenu } from "ttunlov:app/menu";
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Context Menu Demo" });
 * using menu = createMenu([{ type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.copy }]);
 * const position: ContextMenuPosition = { x: 120, y: 80 };
 *
 * try {
 *   await showContextMenu(win, menu, position);
 * } catch (error: unknown) {
 *   if (!(error instanceof UnsupportedPlatformError)) {
 *     throw error;
 *   }
 * }
 * ```
 */
export interface ContextMenuPosition {
  /** Horizontal coordinate in logical CSS pixels. */
  readonly x: number;
  /** Vertical coordinate in logical CSS pixels. */
  readonly y: number;
}

/**
 * `Disposable` handle to a native menu tree.
 *
 * Inherited from `Disposable`:
 * - `readonly disposed: boolean`: `true` after `[Symbol.dispose]()`.
 * - `[Symbol.dispose](): void`: Releases native menu resources.
 *
 * @example
 * ```ts
 * import type { Menu } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE } from "ttunlov:app/menu";
 *
 * using menu: Menu = createMenu([{ type: MENU_ITEM_TYPE.action, id: "export", label: "Export" }]);
 * menu.setItemLabel("export", "Export PDF...");
 * menu.setItemEnabled("export", false);
 * ```
 */
export interface Menu extends Disposable {
  /**
   * Updates a checkbox item's state.
   *
   * @param id Unique checkbox item identifier.
   * @param checked New checked state.
   * @throws `MenuError` When `id` is unknown or not a checkbox.
   */
  readonly setItemChecked: (id: string, checked: boolean) => void;
  /**
   * Enables or disables an item or submenu.
   *
   * @param id Unique item or submenu identifier.
   * @param enabled Whether the item or submenu should be enabled.
   * @throws `MenuError` When `id` is unknown.
   */
  readonly setItemEnabled: (id: string, enabled: boolean) => void;
  /**
   * Updates an item or submenu label.
   *
   * @param id Unique item or submenu identifier.
   * @param label New display label.
   * @throws `MenuError` When `id` is unknown.
   */
  readonly setItemLabel: (id: string, label: string) => void;
}

/**
 * OS-standard predefined role (e.g., Copy, Paste, Undo, Quit).
 *
 * @example
 * ```ts
 * import type { PredefinedMenuItemOptions } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE } from "ttunlov:app/menu";
 *
 * const copyItem: PredefinedMenuItemOptions = {
 *   type: MENU_ITEM_TYPE.predefined,
 *   role: PREDEFINED_MENU_ROLE.copy,
 * };
 *
 * using menu = createMenu([copyItem]);
 * console.log(`Menu active: ${!menu.disposed}`);
 * ```
 */
export interface PredefinedMenuItemOptions {
  /** Overrides the OS default label. */
  readonly label?: string;
  /** Role from `PREDEFINED_MENU_ROLE`. */
  readonly role: PredefinedMenuRole;
  /** Discriminator (`"predefined"`). */
  readonly type: typeof MENU_ITEM_TYPE.predefined;
}

/**
 * Visual divider between menu items.
 *
 * @example
 * ```ts
 * import type { SeparatorMenuItemOptions } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE } from "ttunlov:app/menu";
 *
 * const divider: SeparatorMenuItemOptions = { type: MENU_ITEM_TYPE.separator };
 *
 * using menu = createMenu([
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.copy },
 *   divider,
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.paste },
 * ]);
 * console.log(`Menu active: ${!menu.disposed}`);
 * ```
 */
export interface SeparatorMenuItemOptions {
  /** Discriminator (`"separator"`). */
  readonly type: typeof MENU_ITEM_TYPE.separator;
}

/**
 * Nested submenu containing child items.
 *
 * @example
 * ```ts
 * import type { SubmenuOptions } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE } from "ttunlov:app/menu";
 *
 * const editSubmenu: SubmenuOptions = {
 *   type: MENU_ITEM_TYPE.submenu,
 *   id: "edit-menu",
 *   label: "Edit",
 *   items: [
 *     { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.undo },
 *     { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.redo },
 *   ],
 * };
 *
 * using menu = createMenu([editSubmenu]);
 * console.log(`Submenu created (disposed=${menu.disposed})`);
 * ```
 */
export interface SubmenuOptions {
  /**
   * Whether the submenu is enabled.
   *
   * @default `true`
   */
  readonly enabled?: boolean;
  /** Unique item identifier. */
  readonly id: string;
  /** Child items. */
  readonly items: readonly MenuItemOptions[];
  /** Display label. */
  readonly label: string;
  /** Discriminator (`"submenu"`). */
  readonly type: typeof MENU_ITEM_TYPE.submenu;
}

/**
 * Discriminated union of menu item options accepted by `createMenu()`.
 *
 * @example
 * ```ts
 * import type { MenuItemOptions } from "ttunlov:app/menu";
 * import { createMenu, MENU_ITEM_TYPE, PREDEFINED_MENU_ROLE } from "ttunlov:app/menu";
 *
 * const items: readonly MenuItemOptions[] = [
 *   { type: MENU_ITEM_TYPE.action, id: "open", label: "Open" },
 *   { type: MENU_ITEM_TYPE.separator },
 *   { type: MENU_ITEM_TYPE.predefined, role: PREDEFINED_MENU_ROLE.quit },
 * ];
 *
 * using menu = createMenu(items);
 * console.log(`Menu items: ${items.length}, disposed=${menu.disposed}`);
 * ```
 */
export type MenuItemOptions =
  | ActionMenuItemOptions
  | CheckboxMenuItemOptions
  | SubmenuOptions
  | SeparatorMenuItemOptions
  | PredefinedMenuItemOptions;

export interface StoredActionMenuItem {
  readonly accelerator?: string;
  enabled: boolean;
  readonly id: string;
  label: string;
  readonly onSelect?: () => void | Promise<void>;
  readonly type: typeof MENU_ITEM_TYPE.action;
}

export interface StoredCheckboxMenuItem {
  readonly accelerator?: string;
  checked: boolean;
  enabled: boolean;
  readonly id: string;
  label: string;
  readonly onToggle?: (checked: boolean) => void | Promise<void>;
  readonly type: typeof MENU_ITEM_TYPE.checkbox;
}

export interface StoredSubmenuItem {
  enabled: boolean;
  readonly id: string;
  items: readonly StoredMenuItem[];
  label: string;
  readonly type: typeof MENU_ITEM_TYPE.submenu;
}

export interface StoredSeparatorMenuItem {
  readonly type: typeof MENU_ITEM_TYPE.separator;
}

export interface StoredPredefinedMenuItem {
  readonly label?: string;
  readonly role: PredefinedMenuRole;
  readonly type: typeof MENU_ITEM_TYPE.predefined;
}

export type StoredMenuItem =
  | StoredActionMenuItem
  | StoredCheckboxMenuItem
  | StoredSubmenuItem
  | StoredSeparatorMenuItem
  | StoredPredefinedMenuItem;

export type MutableStoredMenuItem =
  | StoredActionMenuItem
  | StoredCheckboxMenuItem
  | StoredSubmenuItem;

export interface MenuState {
  isDisposed: boolean;
  readonly items: readonly StoredMenuItem[];
  readonly itemsById: Map<string, MutableStoredMenuItem>;
  readonly menuId: number;
}
