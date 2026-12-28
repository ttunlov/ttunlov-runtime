/**
 * `ttunlov:app/menu`: Creates native desktop menu bars and popup context menus.
 *
 * @module
 */

export { createMenu, setApplicationMenu, showContextMenu } from "ttunlov:app/_menu/builder";
export { MENU_ITEM_TYPE, MenuError, PREDEFINED_MENU_ROLE } from "ttunlov:app/_menu/types";
export type {
  ActionMenuItemOptions,
  CheckboxMenuItemOptions,
  ContextMenuPosition,
  Menu,
  MenuItemOptions,
  MenuItemType,
  PredefinedMenuItemOptions,
  PredefinedMenuRole,
  SeparatorMenuItemOptions,
  SubmenuOptions,
} from "ttunlov:app/_menu/types";
