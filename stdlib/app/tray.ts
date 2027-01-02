/* oxlint-disable max-lines */
/**
 * Manages native desktop system tray and menu-bar icons.
 *
 * @module ttunlov:app/tray
 */
import type { Menu } from "ttunlov:app/menu";
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

declare const $ttunlov_app_tray_bridge: __TtunlovHostChannelBridge;

// Intentionally duplicated from `ttunlov:app/menu` (instead of importing a runtime symbol)
// so `UiTray` stays tree-shakeable without pulling in `UiMenu`.
const MENU_ID_SYMBOL = Symbol.for("ttunlov.ui.menu.id");

/**
 * Rejected by `createTrayIcon()` or thrown by `TrayIcon.setIcon()` if `icon` bytes (PNG or ICO)
 * cannot be decoded or no system tray host is available.
 *
 * Inherited `Error` properties:
 * - `cause`: Underlying cause when `options?.cause` is provided.
 * - `message`: Diagnostic message.
 * - `name`: Always `"TrayIconError"`.
 * - `stack`: Error stack trace.
 *
 * @example
 * ```ts
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createTrayIcon, TrayIconError } from "ttunlov:app/tray";
 *
 * try {
 *   await using tray = await createTrayIcon({ icon: new Uint8Array([]) });
 *   console.log(`Tray active: ${!tray.disposed}`);
 * } catch (error: unknown) {
 *   if (error instanceof TrayIconError || error instanceof UnsupportedPlatformError) {
 *     console.log(`Tray icon unavailable: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class TrayIconError extends Error {
  /**
   * Creates a new `TrayIconError` with `name === "TrayIconError"`.
   *
   * @param message Diagnostic message.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "TrayIconError";
  }
}

/**
 * Frozen lookup of mouse buttons (`left`, `right`, `middle`).
 *
 * @example
 * ```ts
 * import { TRAY_CLICK_BUTTON } from "ttunlov:app/tray";
 *
 * console.log(
 *   `Buttons: ${TRAY_CLICK_BUTTON.left}, ${TRAY_CLICK_BUTTON.right}, ${TRAY_CLICK_BUTTON.middle}`,
 * );
 * ```
 */
export const TRAY_CLICK_BUTTON = {
  left: "left",
  right: "right",
  middle: "middle",
} as const;

/**
 * `"left" | "right" | "middle"` mouse button in `TrayClickEvent`.
 *
 * @example
 * ```ts
 * import type { TrayClickButton } from "ttunlov:app/tray";
 * import { TRAY_CLICK_BUTTON } from "ttunlov:app/tray";
 *
 * function isPrimaryClick(button: TrayClickButton): boolean {
 *   return button === TRAY_CLICK_BUTTON.left;
 * }
 *
 * console.log(isPrimaryClick(TRAY_CLICK_BUTTON.left));
 * ```
 */
export type TrayClickButton = (typeof TRAY_CLICK_BUTTON)[keyof typeof TRAY_CLICK_BUTTON];

/**
 * Click event payload for `onClick` and `onDoubleClick`.
 *
 * @example
 * ```ts
 * import type { TrayClickEvent } from "ttunlov:app/tray";
 * import { readBytes } from "ttunlov:io/embedded";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createTrayIcon, TRAY_CLICK_BUTTON, TrayIconError } from "ttunlov:app/tray";
 *
 * const icon = await readBytes("tray.png");
 *
 * try {
 *   await using tray = await createTrayIcon({ icon });
 *   using sub = tray.onClick((event: TrayClickEvent) => {
 *     if (event.button === TRAY_CLICK_BUTTON.left) {
 *       console.log(`Left-clicked tray at (${event.x}, ${event.y})`);
 *     }
 *   });
 *   console.log(`Click listener active: ${!sub.disposed}`);
 * } catch (error: unknown) {
 *   if (!(error instanceof UnsupportedPlatformError || error instanceof TrayIconError)) {
 *     throw error;
 *   }
 * }
 * ```
 */
export interface TrayClickEvent {
  /** `"left"`, `"right"`, or `"middle"`. */
  readonly button: TrayClickButton;
  /** Screen X coordinate. */
  readonly x: number;
  /** Screen Y coordinate. */
  readonly y: number;
}

/**
 * `AsyncDisposable` handle to an active desktop system tray or menu-bar status icon.
 *
 * Inherited from `AsyncDisposable`:
 * - `readonly disposed: boolean`: `true` once disposal begins.
 * - `[Symbol.asyncDispose](): Promise<void>`: Removes the icon and releases resources.
 *
 * @example
 * ```ts
 * import type { TrayIcon } from "ttunlov:app/tray";
 * import { readBytes } from "ttunlov:io/embedded";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createTrayIcon, TrayIconError } from "ttunlov:app/tray";
 *
 * const icon = await readBytes("tray.png");
 *
 * try {
 *   await using tray: TrayIcon = await createTrayIcon({ icon, tooltip: "Idle" });
 *   tray.setTooltip("Running");
 *   tray.setTitle("12ms");
 * } catch (error: unknown) {
 *   if (!(error instanceof UnsupportedPlatformError || error instanceof TrayIconError)) {
 *     throw error;
 *   }
 * }
 * ```
 */
export interface TrayIcon extends AsyncDisposable {
  /**
   * Subscribes to single clicks.
   *
   * @param handler Click event callback.
   * @returns `Disposable` subscription.
   */
  readonly onClick: (handler: (event: TrayClickEvent) => void | Promise<void>) => Disposable;
  /**
   * Subscribes to double clicks.
   *
   * @param handler Double-click event callback.
   * @returns `Disposable` subscription.
   */
  readonly onDoubleClick: (handler: (event: TrayClickEvent) => void | Promise<void>) => Disposable;
  /**
   * Replaces the icon (PNG or ICO).
   *
   * @param icon PNG or ICO icon bytes.
   * @throws `TrayIconError` When icon bytes are invalid.
   */
  readonly setIcon: (icon: Readonly<Uint8Array>) => void;
  /**
   * Attaches or detaches a `ttunlov:app/menu` `Menu`.
   *
   * @param menu Context menu to attach, or `null` to detach.
   */
  readonly setMenu: (menu: Readonly<Menu> | null) => void;
  /**
   * Sets or clears text beside the icon when supported by the host.
   *
   * @param title Text to display beside the icon, or `null` to clear.
   */
  readonly setTitle: (title: string | null) => void;
  /**
   * Sets or clears hover tooltip text.
   *
   * @param tooltip Hover tooltip text, or `null` to clear.
   */
  readonly setTooltip: (tooltip: string | null) => void;
}

/**
 * Options for `createTrayIcon()`.
 *
 * @example
 * ```ts
 * import type { TrayIconOptions } from "ttunlov:app/tray";
 * import { readBytes } from "ttunlov:io/embedded";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createMenu, MENU_ITEM_TYPE } from "ttunlov:app/menu";
 * import { createTrayIcon, TrayIconError } from "ttunlov:app/tray";
 *
 * const icon = await readBytes("tray.png");
 *
 * using menu = createMenu([{ type: MENU_ITEM_TYPE.action, id: "ping", label: "Ping" }]);
 * const options: TrayIconOptions = {
 *   icon,
 *   tooltip: "Status Monitor",
 *   menu,
 *   showMenuOnLeftClick: false,
 * };
 *
 * try {
 *   await using tray = await createTrayIcon(options);
 *   console.log(`Tray ready (disposed=${tray.disposed})`);
 * } catch (error: unknown) {
 *   if (!(error instanceof UnsupportedPlatformError || error instanceof TrayIconError)) {
 *     throw error;
 *   }
 * }
 * ```
 */
export interface TrayIconOptions {
  /** PNG or ICO icon bytes. */
  readonly icon: Readonly<Uint8Array>;
  /**
   * Attached context menu.
   *
   * @default `undefined`
   */
  readonly menu?: Readonly<Menu>;
  /**
   * Open `menu` on left-click in addition to right-click.
   *
   * @default `false`
   */
  readonly showMenuOnLeftClick?: boolean;
  /**
   * Text shown beside the icon when supported by the host.
   *
   * @default `undefined`
   */
  readonly title?: string;
  /**
   * Hover tooltip text.
   *
   * @default `undefined`
   */
  readonly tooltip?: string;
}

interface TrayEventRecord {
  readonly button?: TrayClickButton;
  readonly trayId?: number;
  readonly type: string;
  readonly x?: number;
  readonly y?: number;
}

interface TrayListenerSet {
  readonly click: Readonly<ListenerRegistry<(event: TrayClickEvent) => void | Promise<void>>>;
  readonly doubleClick: Readonly<ListenerRegistry<(event: TrayClickEvent) => void | Promise<void>>>;
}

const trayListenersById = new Map<number, TrayListenerSet>();

const trayChannel = $ttunlov_create_host_channel($ttunlov_app_tray_bridge, {
  defaultErrorName: "TrayIconError",
  errorConstructors: { TrayIconError },
  drainOperation: "drain_events",
});

trayChannel.onEvents<TrayEventRecord>((eventRecord) => {
  if (eventRecord.trayId === undefined || eventRecord.button === undefined) {
    return;
  }
  const listenerSet = trayListenersById.get(eventRecord.trayId);
  if (listenerSet === undefined) {
    return;
  }
  const payload: TrayClickEvent = {
    button: eventRecord.button,
    x: eventRecord.x ?? 0,
    y: eventRecord.y ?? 0,
  };
  if (eventRecord.type !== "click" && eventRecord.type !== "doubleClick") {
    return;
  }
  const targets = eventRecord.type === "doubleClick" ? listenerSet.doubleClick : listenerSet.click;
  targets.notify(payload);
});

function readOptionalMenuId(menu: Readonly<Menu> | null | undefined): number | null {
  if (menu === null || menu === undefined) {
    return null;
  }
  const candidate: unknown = Reflect.get(menu, MENU_ID_SYMBOL);
  if (typeof candidate !== "number") {
    throw new TrayIconError("Invalid Menu handle");
  }
  return candidate;
}

function buildTrayIconMetadata(options: TrayIconOptions): Readonly<Record<string, unknown>> {
  const payload: Record<string, unknown> = {
    menuId: readOptionalMenuId(options.menu),
    showMenuOnLeftClick: options.showMenuOnLeftClick ?? false,
  };
  if (options.title !== undefined) {
    payload["title"] = options.title;
  }
  if (options.tooltip !== undefined) {
    payload["tooltip"] = options.tooltip;
  }
  return payload;
}

function assertTrayNotDisposed(isDisposed: boolean): void {
  if (isDisposed) {
    throw new TrayIconError("Cannot update a disposed tray icon");
  }
}

function createTrayIconHandle(trayId: number, listenerSet: TrayListenerSet): TrayIcon {
  let isDisposed = false;

  return {
    get disposed(): boolean {
      return isDisposed;
    },
    onClick: listenerSet.click.add,
    onDoubleClick: listenerSet.doubleClick.add,
    setIcon(icon: Readonly<Uint8Array>): void {
      assertTrayNotDisposed(isDisposed);
      trayChannel.callBinary("setIcon", { trayId }, icon);
    },
    setMenu(menu: Readonly<Menu> | null): void {
      assertTrayNotDisposed(isDisposed);
      trayChannel.call("setMenu", { trayId, menuId: readOptionalMenuId(menu) });
    },
    setTitle(title: string | null): void {
      assertTrayNotDisposed(isDisposed);
      trayChannel.call("setTitle", { trayId, title });
    },
    setTooltip(tooltip: string | null): void {
      assertTrayNotDisposed(isDisposed);
      trayChannel.call("setTooltip", { trayId, tooltip });
    },
    async [Symbol.asyncDispose](): Promise<void> {
      if (isDisposed) {
        return;
      }
      isDisposed = true;
      trayListenersById.delete(trayId);
      await trayChannel.callAsync("dispose", { trayId });
    },
  };
}

/**
 * Creates and displays a desktop system tray or menu-bar icon.
 *
 * @param options Icon bytes (PNG or ICO), optional tooltip, title, menu, and click behavior.
 * @returns Promise resolving to an `AsyncDisposable` `TrayIcon` handle.
 * @throws `TrayIconError` When `options.icon` is invalid or no tray host is available.
 * @throws `UnsupportedPlatformError` On unsupported platforms (`ttunlov:shared/errors`).
 * @supports native linux macos windows
 *
 * @example
 * ```ts
 * import type { TrayClickEvent } from "ttunlov:app/tray";
 * import { readBytes } from "ttunlov:io/embedded";
 * import { exit } from "ttunlov:runtime/lifecycle";
 * import { UnsupportedPlatformError } from "ttunlov:shared/errors";
 * import { createMenu, MENU_ITEM_TYPE } from "ttunlov:app/menu";
 * import { createTrayIcon, TRAY_CLICK_BUTTON, TrayIconError } from "ttunlov:app/tray";
 *
 * const iconBytes = await readBytes("tray.png");
 *
 * using menu = createMenu([
 *   {
 *     type: MENU_ITEM_TYPE.action,
 *     id: "quit-agent",
 *     label: "Quit",
 *     onSelect() {
 *       exit(0);
 *     },
 *   },
 * ]);
 *
 * try {
 *   await using tray = await createTrayIcon({
 *     icon: iconBytes,
 *     tooltip: "Background Sync: Idle",
 *     menu,
 *     showMenuOnLeftClick: false,
 *   });
 *
 *   using clickSub = tray.onClick((event: TrayClickEvent) => {
 *     if (event.button === TRAY_CLICK_BUTTON.left) {
 *       tray.setTooltip("Background Sync: Syncing...");
 *       console.log(`Tray clicked at (${event.x}, ${event.y})`);
 *     }
 *   });
 *
 *   console.log(`Tray running (clickSubDisposed=${clickSub.disposed})`);
 * } catch (error: unknown) {
 *   if (error instanceof UnsupportedPlatformError || error instanceof TrayIconError) {
 *     console.log(`Tray unavailable: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export function createTrayIcon(options: TrayIconOptions): Promise<TrayIcon> {
  try {
    const created = trayChannel.callBinaryJSON<{ readonly trayId: number }>(
      "create",
      buildTrayIconMetadata(options),
      options.icon,
    );
    const listenerSet: TrayListenerSet = {
      click: createListenerRegistry(),
      doubleClick: createListenerRegistry(),
    };
    trayListenersById.set(created.trayId, listenerSet);
    return Promise.resolve(createTrayIconHandle(created.trayId, listenerSet));
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
