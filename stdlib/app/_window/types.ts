/**
 * Shared public and internal types, constants, and pure node helpers for native OS windows.
 *
 * @module ttunlov:app/_window/types
 * @internal
 */
import type { ListenerRegistry } from "ttunlov:shared/listeners";
import type { AsyncDisposable, Disposable } from "ttunlov:shared/types";

/**
 * Thrown or rejected on GPU surface initialization failure, invalid `icon` bytes (PNG or RGBA),
 * worker-thread calls (`isWorker === true`), or a second concurrent window on a single-window platform.
 *
 * Inherits `cause`, `message`, `name` (always `"WindowError"`), and `stack` from `Error`.
 *
 * @example
 * ```ts
 * import { openWindow, WindowError } from "ttunlov:app/window";
 *
 * try {
 *   await using win = await openWindow({ title: "Primary" });
 *   console.log(`Opened window ${win.id}`);
 * } catch (error: unknown) {
 *   if (error instanceof WindowError) {
 *     console.error(`Window creation failed: ${error.message}`);
 *   } else {
 *     throw error;
 *   }
 * }
 * ```
 */
export class WindowError extends Error {
  /**
   * Creates a new `WindowError` with `name === "WindowError"`.
   *
   * @param message Diagnostic message.
   * @param options Standard `ErrorOptions` (`{ readonly cause?: unknown }`).
   */
  constructor(message?: string, options?: Readonly<ErrorOptions>) {
    super(message, options);
    this.name = "WindowError";
  }
}

/**
 * Frozen lookup of window presentation states.
 *
 * - `WINDOW_STATE.normal` (`"normal"`): Standard floating desktop window or default mobile surface.
 * - `WINDOW_STATE.minimized` (`"minimized"`): Minimized to the OS taskbar, dock, or window switcher.
 * - `WINDOW_STATE.maximized` (`"maximized"`): Expanded to fill the current display's desktop work area.
 * - `WINDOW_STATE.fullscreen` (`"fullscreen"`): Borderless fullscreen presentation covering the entire display.
 *
 * @example
 * ```ts
 * import { openWindow, WINDOW_STATE } from "ttunlov:app/window";
 *
 * await using win = await openWindow({
 *   title: "Presentation",
 *   state: WINDOW_STATE.maximized,
 * });
 * console.log(`Window state: ${win.state}`);
 * ```
 */
export const WINDOW_STATE: {
  readonly normal: "normal";
  readonly minimized: "minimized";
  readonly maximized: "maximized";
  readonly fullscreen: "fullscreen";
} = {
  /** Standard floating desktop window or default mobile surface. */
  normal: "normal",
  /** Minimized to the OS taskbar, dock, or window switcher. */
  minimized: "minimized",
  /** Expanded to fill the current display's desktop work area. */
  maximized: "maximized",
  /** Borderless fullscreen presentation covering the entire display. */
  fullscreen: "fullscreen",
} as const;

/**
 * Window presentation state: `"normal" | "minimized" | "maximized" | "fullscreen"`.
 *
 * @example
 * ```ts
 * import type { Window, WindowState } from "ttunlov:app/window";
 * import { openWindow, WINDOW_STATE } from "ttunlov:app/window";
 *
 * function toggleFullscreen(win: Window): WindowState {
 *   const next: WindowState =
 *     win.state === WINDOW_STATE.fullscreen ? WINDOW_STATE.normal : WINDOW_STATE.fullscreen;
 *   win.state = next;
 *   return next;
 * }
 *
 * await using win = await openWindow({ title: "Fullscreen Toggle" });
 * console.log(`State: ${toggleFullscreen(win)}`);
 * ```
 */
export type WindowState = (typeof WINDOW_STATE)[keyof typeof WINDOW_STATE];

/**
 * Outer top-left screen coordinates in logical CSS pixels.
 *
 * @example
 * ```ts
 * import type { WindowPosition } from "ttunlov:app/window";
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ width: 480, height: 320 });
 * const pos: WindowPosition = win.getPosition();
 * console.log(`Window at (${pos.x}, ${pos.y})`);
 * win.setPosition({ x: pos.x + 20, y: pos.y + 20 });
 * ```
 */
export interface WindowPosition {
  /** Horizontal coordinate in logical CSS pixels. */
  readonly x: number;
  /** Vertical coordinate in logical CSS pixels. */
  readonly y: number;
}

/**
 * Client viewport dimensions in logical CSS pixels (physical pixels ÷ `win.scaleFactor`).
 *
 * @example
 * ```ts
 * import type { WindowSize } from "ttunlov:app/window";
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ width: 960, height: 540 });
 * const current: WindowSize = win.getSize();
 * console.log(`Viewport: ${current.width}x${current.height}`);
 * win.setSize({ width: 1024, height: 600 });
 * ```
 */
export interface WindowSize {
  /** Inner viewport height in logical CSS pixels. */
  readonly height: number;
  /** Inner viewport width in logical CSS pixels. */
  readonly width: number;
}

/**
 * Options for `openWindow()`. On single-window platforms, desktop-only fields (`x`, `y`, `resizable`,
 * `decorations`, `alwaysOnTop`, `icon`) are ignored.
 *
 * @example
 * ```ts
 * import type { WindowOptions } from "ttunlov:app/window";
 * import { openWindow, WINDOW_STATE } from "ttunlov:app/window";
 *
 * const options: WindowOptions = {
 *   title: "Preferences",
 *   width: 720,
 *   height: 500,
 *   minWidth: 360,
 *   minHeight: 240,
 *   state: WINDOW_STATE.normal,
 * };
 *
 * await using win = await openWindow(options);
 * console.log(`Opened "${win.title}"`);
 * ```
 */
export interface WindowOptions {
  /**
   * Keep above normal windows.
   *
   * @default `false`
   * @supports native linux macos windows
   */
  readonly alwaysOnTop?: boolean;
  /**
   * Show titlebar and borders.
   *
   * @default `true`
   * @supports native linux macos windows
   */
  readonly decorations?: boolean;
  /**
   * Initial viewport height in logical CSS pixels.
   *
   * @default `600`
   */
  readonly height?: number;
  /**
   * PNG or RGBA desktop window icon bytes.
   *
   * @supports native linux macos windows
   */
  readonly icon?: Readonly<Uint8Array>;
  /** Max viewport height in logical CSS pixels. */
  readonly maxHeight?: number;
  /** Max viewport width in logical CSS pixels. */
  readonly maxWidth?: number;
  /** Min viewport height in logical CSS pixels. */
  readonly minHeight?: number;
  /** Min viewport width in logical CSS pixels. */
  readonly minWidth?: number;
  /**
   * Allow user resizing.
   *
   * @default `true`
   * @supports native linux macos windows
   */
  readonly resizable?: boolean;
  /**
   * Initial presentation state.
   *
   * @default `WINDOW_STATE.normal`
   */
  readonly state?: WindowState;
  /** Initial title. */
  readonly title?: string;
  /**
   * Transparent surface.
   *
   * @default `false`
   */
  readonly transparent?: boolean;
  /**
   * Show immediately.
   *
   * @default `true`
   */
  readonly visible?: boolean;
  /**
   * Initial viewport width in logical CSS pixels.
   *
   * @default `800`
   */
  readonly width?: number;
  /**
   * Initial outer left coordinate in logical CSS pixels.
   *
   * @supports native linux macos windows
   */
  readonly x?: number;
  /**
   * Initial outer top coordinate in logical CSS pixels.
   *
   * @supports native linux macos windows
   */
  readonly y?: number;
}

/**
 * Open native OS window and isolated `Document`. Keeps the main event loop alive until closed.
 * `[Symbol.asyncDispose]()` bypasses `onCloseRequested`, unconditionally closes and releases the
 * GPU surface, and fires `onClose`.
 *
 * Inherits `readonly disposed: boolean` (`true` once disposal begins or the window closes) and
 * `[Symbol.asyncDispose](): Promise<void>` from `AsyncDisposable`.
 *
 * @example
 * ```ts
 * import type { Window, WindowSize } from "ttunlov:app/window";
 * import { openWindow } from "ttunlov:app/window";
 *
 * await using win: Window = await openWindow({ title: "Inspector", width: 640, height: 480 });
 * const { document } = win;
 * const heading = document.createElement("h1");
 * heading.textContent = "Window Ready";
 * document.body.append(heading);
 *
 * const computed = win.getComputedStyle(heading);
 * const darkQuery = win.matchMedia("(prefers-color-scheme: dark)");
 * console.log(`Font: ${computed.fontFamily}, Dark mode: ${darkQuery.matches}`);
 *
 * using resizeSub = win.onResize((size: WindowSize) => {
 *   console.log(`Resized to ${size.width}x${size.height}`);
 * });
 * console.log(`Resize listener active: ${!resizeSub.disposed}`);
 * ```
 */
export interface Window extends AsyncDisposable {
  /**
   * Keep above normal windows.
   *
   * @supports native linux macos windows
   */
  alwaysOnTop: boolean;
  /**
   * Show OS titlebar and borders.
   *
   * @supports native linux macos windows
   */
  decorations: boolean;
  /** Isolated HTML/SVG `Document`. */
  readonly document: Document;
  /** `true` when holding OS focus. */
  readonly focused: boolean;
  /** Unique window ID. */
  readonly id: string;
  /**
   * Allow user resizing.
   *
   * @supports native linux macos windows
   */
  resizable: boolean;
  /** Physical pixels per logical CSS pixel. */
  readonly scaleFactor: number;
  /** `"normal"`, `"minimized"`, `"maximized"`, or `"fullscreen"`. */
  state: WindowState;
  /** Window title. */
  title: string;
  /** Visibility flag. */
  visible: boolean;
  /** Requests OS input focus. */
  readonly focus: () => void;
  /**
   * Returns resolved styles for `element` in `win.document`.
   *
   * @param element Element belonging to this window's document.
   * @returns Resolved `CSSStyleDeclaration` for `element`.
   */
  readonly getComputedStyle: (element: Element) => CSSStyleDeclaration;
  /**
   * Returns the outer top-left position in logical CSS pixels.
   *
   * @returns Outer top-left screen coordinates.
   */
  readonly getPosition: () => WindowPosition;
  /**
   * Returns the client viewport size in logical CSS pixels.
   *
   * @returns Inner viewport dimensions.
   */
  readonly getSize: () => WindowSize;
  /**
   * Evaluates a CSS media query against viewport and system preferences.
   *
   * @param query CSS media query string.
   * @returns Live `MediaQueryList` reflecting the query match state.
   */
  readonly matchMedia: (query: string) => MediaQueryList;
  /**
   * Registers a handler that fires after the window closes.
   *
   * @param handler Callback invoked after close.
   * @returns Subscription handle that unregisters `handler` when disposed.
   */
  readonly onClose: (handler: () => void | Promise<void>) => Disposable;
  /**
   * Registers a close-veto hook run sequentially on OS close button/shortcut. Returning `false`
   * cancels closure.
   *
   * @param handler Callback returning `false` to cancel closure or `true` to allow it.
   * @returns Subscription handle that unregisters `handler` when disposed.
   */
  readonly onCloseRequested: (handler: () => boolean | Promise<boolean>) => Disposable;
  /**
   * Registers a handler that fires on focus changes.
   *
   * @param handler Callback receiving the new focus state.
   * @returns Subscription handle that unregisters `handler` when disposed.
   */
  readonly onFocusChange: (handler: (focused: boolean) => void | Promise<void>) => Disposable;
  /**
   * Registers a handler that fires when the window moves.
   *
   * @param handler Callback receiving the new outer top-left position.
   * @returns Subscription handle that unregisters `handler` when disposed.
   */
  readonly onMove: (handler: (position: WindowPosition) => void | Promise<void>) => Disposable;
  /**
   * Registers a handler that fires when the window resizes.
   *
   * @param handler Callback receiving the new client viewport size.
   * @returns Subscription handle that unregisters `handler` when disposed.
   */
  readonly onResize: (handler: (size: WindowSize) => void | Promise<void>) => Disposable;
  /**
   * Registers a handler that fires on DPI / scale factor changes.
   *
   * @param handler Callback receiving the new physical-to-logical scale factor.
   * @returns Subscription handle that unregisters `handler` when disposed.
   */
  readonly onScaleFactorChange: (
    handler: (scaleFactor: number) => void | Promise<void>,
  ) => Disposable;
  /**
   * Requests taskbar/dock attention.
   *
   * @param critical Whether to request urgent/critical attention. Defaults to `false`.
   */
  readonly requestAttention: (critical?: boolean) => void;
  /**
   * Moves the outer top-left corner in logical CSS pixels.
   *
   * @param position Target outer top-left screen coordinates.
   * @supports native linux macos windows
   */
  readonly setPosition: (position: WindowPosition) => void;
  /**
   * Resizes the client viewport in logical CSS pixels.
   *
   * @param size Target inner viewport dimensions.
   * @supports native linux macos windows
   */
  readonly setSize: (size: WindowSize) => void;
}

export interface UIEventRecord {
  readonly bubbles?: boolean;
  readonly cancelable?: boolean;
  readonly detail?: Readonly<Record<string, unknown>>;
  readonly eventType?: string;
  readonly focused?: boolean;
  readonly height?: number;
  readonly matches?: boolean;
  readonly media?: string;
  readonly nodeId?: number;
  readonly queryId?: number;
  readonly scaleFactor?: number;
  readonly type: string;
  readonly width?: number;
  readonly windowId?: string;
  readonly x?: number;
  readonly y?: number;
}

export interface DOMEventListenerRecord {
  readonly capture: boolean;
  readonly listener:
    | ((event: Readonly<Event>) => void)
    | { readonly handleEvent: (object: Readonly<Event>) => void };
  readonly once: boolean;
  readonly passive: boolean;
  readonly type: string;
}

export interface NodeDescriptor {
  readonly children?: readonly NodeDescriptor[];
  readonly namespace?: string;
  readonly namespaceURI?: string;
  readonly nodeId: number;
  readonly nodeType: number;
  readonly tagName?: string;
  readonly textContent?: string;
}

export interface WindowSnapshot {
  readonly alwaysOnTop: boolean;
  readonly bodyNodeId: number;
  readonly decorations: boolean;
  readonly documentElementNodeId: number;
  readonly documentNodeId: number;
  readonly focused: boolean;
  readonly headNodeId: number;
  readonly height: number;
  readonly id: string;
  readonly resizable: boolean;
  readonly scaleFactor: number;
  readonly state: WindowState;
  readonly title: string;
  readonly visible: boolean;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface MutableWindowState {
  alwaysOnTop: boolean;
  decorations: boolean;
  focused: boolean;
  height: number;
  isDisposed: boolean;
  resizable: boolean;
  scaleFactor: number;
  state: WindowState;
  title: string;
  visible: boolean;
  width: number;
  x: number;
  y: number;
}

export interface InternalWindowController {
  readonly handleClosed: () => void;
  readonly handleCloseRequested: () => Promise<void>;
  readonly handleDOMEvent: (
    eventType: string,
    nodeId: number | undefined,
    bubbles: boolean | undefined,
    cancelable: boolean | undefined,
    detail: Readonly<Record<string, unknown>> | undefined,
  ) => void;
  readonly handleFocus: (focused: boolean) => void;
  readonly handleMediaChange: (queryId: number, matches: boolean) => void;
  readonly handleMove: (x: number, y: number) => void;
  readonly handleResize: (width: number, height: number) => void;
  readonly handleScaleFactorChange: (scaleFactor: number) => void;
  readonly id: string;
}

export interface DispatchState {
  isDefaultPrevented: boolean;
  isImmediatePropagationStopped: boolean;
  isInPassiveListener: boolean;
  isPropagationStopped: boolean;
}

export interface WindowRuntimeContext {
  readonly adoptedStyleSheets: CSSStyleSheet[];
  bodyElement: HTMLElement | null;
  readonly characterData: Map<number, string>;
  readonly closeListeners: Readonly<ListenerRegistry<() => void | Promise<void>>>;
  readonly closeRequestListeners: Readonly<ListenerRegistry<() => boolean | Promise<boolean>>>;
  documentObject: Document | null;
  readonly focusListeners: Readonly<ListenerRegistry<(focused: boolean) => void | Promise<void>>>;
  readonly mediaQueries: Map<number, { readonly update: (matches: boolean) => void }>;
  readonly moveListeners: Readonly<
    ListenerRegistry<(position: WindowPosition) => void | Promise<void>>
  >;
  readonly nodeChildren: Map<number, Node[]>;
  readonly nodeListeners: Map<number, DOMEventListenerRecord[]>;
  readonly nodeParents: Map<number, Node | null>;
  readonly nodeRegistry: Map<number, Node>;
  readonly resizeListeners: Readonly<ListenerRegistry<(size: WindowSize) => void | Promise<void>>>;
  readonly scaleListeners: Readonly<
    ListenerRegistry<(scaleFactor: number) => void | Promise<void>>
  >;
  readonly snapshot: WindowSnapshot;
  readonly templateContents: Map<number, DocumentFragment>;
  readonly windowId: string;
  windowObject: Window | null;
  readonly windowState: MutableWindowState;
}

export const XHTML_NAMESPACE: string = "http://www.w3.org/1999/xhtml";

export const NON_BUBBLING_DOM_EVENTS: ReadonlySet<string> = new Set<string>([
  "focus",
  "blur",
  "pointerenter",
  "pointerleave",
  "mouseenter",
  "mouseleave",
  "load",
  "error",
]);

export const WINDOW_OPTION_KEYS: readonly (keyof WindowOptions)[] = [
  "title",
  "width",
  "height",
  "x",
  "y",
  "minWidth",
  "minHeight",
  "maxWidth",
  "maxHeight",
  "resizable",
  "decorations",
  "alwaysOnTop",
  "visible",
  "transparent",
  "state",
];

export const WINDOW_MUTABLE_PROP_SPECS: readonly (readonly [
  keyof MutableWindowState,
  string,
  string,
])[] = [
  ["title", "set_title", "title"],
  ["visible", "set_visible", "visible"],
  ["resizable", "set_resizable", "resizable"],
  ["decorations", "set_decorations", "decorations"],
  ["alwaysOnTop", "set_always_on_top", "alwaysOnTop"],
  ["state", "set_state", "state"],
];

const nodeIdsByNode = new WeakMap<object, number>();
const windowIdsByNode = new WeakMap<object, string>();

export function registerNodeIdentity(node: object, nodeId: number, windowId: string): void {
  nodeIdsByNode.set(node, nodeId);
  windowIdsByNode.set(node, windowId);
}

export function getNodeId(node: object): number {
  const nodeId = nodeIdsByNode.get(node);
  if (nodeId === undefined) {
    throw new TypeError("Invalid or unregistered DOM node");
  }
  return nodeId;
}

export function getNodeWindowId(node: object): string | undefined {
  return windowIdsByNode.get(node);
}

export function defineHiddenConstant(target: object, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: false, configurable: false });
}

export function defineReadOnlyGetters(
  target: object,
  getters: Readonly<Record<string, () => unknown>>,
): void {
  for (const key of Object.keys(getters)) {
    const getter = getters[key];
    if (getter !== undefined) {
      Object.defineProperty(target, key, { get: getter, enumerable: true, configurable: true });
    }
  }
}
