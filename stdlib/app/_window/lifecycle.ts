/**
 * Native window lifecycle wiring, controller registration, handle construction, and open window registry.
 *
 * @module
 * @internal
 */
import type {
  InternalWindowController,
  MutableWindowState,
  Window,
  WindowOptions,
  WindowPosition,
  WindowRuntimeContext,
  WindowSize,
  WindowSnapshot,
} from "ttunlov:app/_window/types";
import type { Disposable } from "ttunlov:shared/types";
import {
  defineWindowFlagProps,
  openWindows,
  windowChannel,
  windowControllers,
} from "ttunlov:app/_window/bridge";
import { initializeWindowDocument } from "ttunlov:app/_window/document";
import {
  defineEventProperties,
  dispatchWithPhases,
  resolveEventTarget,
} from "ttunlov:app/_window/events";
import { makeStyleDeclaration } from "ttunlov:app/_window/style";
import {
  defineHiddenConstant,
  defineReadOnlyGetters,
  getNodeId,
  NON_BUBBLING_DOM_EVENTS,
  WINDOW_OPTION_KEYS,
} from "ttunlov:app/_window/types";
import { createListenerRegistry } from "ttunlov:shared/listeners";

/**
 * Synchronously returns all open `Window` instances.
 *
 * @returns Snapshot `readonly Window[]`.
 * @supports native
 *
 * @example
 * ```ts
 * import { getWindows, openWindow } from "ttunlov:app/window";
 *
 * await using win = await openWindow({ title: "Main" });
 * const open = getWindows();
 * console.log(`Open windows: ${open.length}, first title: ${win.title}`);
 * ```
 */
export function getWindows(): readonly Window[] {
  return Array.from(openWindows.values());
}

async function isCloseVetoed(
  listeners: readonly (() => boolean | Promise<boolean>)[],
  index: number,
): Promise<boolean> {
  if (index >= listeners.length) return false;
  const listener = listeners[index];
  if (listener !== undefined && (await listener()) === false) {
    return true;
  }
  return await isCloseVetoed(listeners, index + 1);
}

function createDOMControllerHandlers(
  context: WindowRuntimeContext,
): Pick<InternalWindowController, "handleDOMEvent"> {
  return {
    handleDOMEvent(eventType, nodeId, bubbles, cancelable, detail): void {
      const target = resolveEventTarget(context, nodeId);
      const domEvent = new Event(eventType, {
        bubbles: bubbles ?? !NON_BUBBLING_DOM_EVENTS.has(eventType),
        cancelable: cancelable ?? true,
      });
      if (detail !== undefined) defineEventProperties(domEvent, detail);
      dispatchWithPhases(context, target.nodeId, target.node, domEvent);
    },
  };
}

function registerWindowController(context: WindowRuntimeContext, fireClose: () => void): void {
  const windowId = context.windowId;
  windowControllers.set(windowId, {
    id: windowId,
    handleResize(width, height): void {
      context.windowState.width = width;
      context.windowState.height = height;
      context.resizeListeners.notify({ width, height });
    },
    handleMove(x, y): void {
      context.windowState.x = x;
      context.windowState.y = y;
      context.moveListeners.notify({ x, y });
    },
    handleFocus(focused): void {
      context.windowState.focused = focused;
      context.focusListeners.notify(focused);
    },
    handleScaleFactorChange(scaleFactor): void {
      context.windowState.scaleFactor = scaleFactor;
      context.scaleListeners.notify(scaleFactor);
    },
    async handleCloseRequested(): Promise<void> {
      if (await isCloseVetoed(context.closeRequestListeners.snapshot(), 0)) return;
      windowChannel.call<unknown>("close_window", { windowId });
      fireClose();
    },
    handleClosed: fireClose,
    handleMediaChange(queryId, matches): void {
      context.mediaQueries.get(queryId)?.update(matches);
    },
    ...createDOMControllerHandlers(context),
  });
}

function createMatchMediaList(context: WindowRuntimeContext, query: string): MediaQueryList {
  const res = windowChannel.call<{
    readonly queryId: number;
    readonly media: string;
    readonly matches: boolean;
  }>("match_media", { windowId: context.windowId, query });
  const target = new EventTarget();
  let matches = res.matches;
  const mediaQueryList: MediaQueryList = {
    media: res.media,
    get matches(): boolean {
      return matches;
    },
    onchange: null,
    addEventListener: (type, listener, options) =>
      target.addEventListener(type, listener as EventListenerOrEventListenerObject | null, options),
    removeEventListener: (type, listener, options) =>
      target.removeEventListener(
        type,
        listener as EventListenerOrEventListenerObject | null,
        options,
      ),
    dispatchEvent: (event) => target.dispatchEvent(event),
  };
  context.mediaQueries.set(res.queryId, {
    update(nextMatches: boolean): void {
      matches = nextMatches;
      const changeEvent = new Event("change") as MediaQueryListEvent;
      defineEventProperties(changeEvent, { matches: nextMatches, media: res.media });
      if (typeof mediaQueryList.onchange === "function") {
        mediaQueryList.onchange(changeEvent);
      }
      target.dispatchEvent(changeEvent);
    },
  });
  return mediaQueryList;
}

function createWindowSubscriptionMethods(
  context: WindowRuntimeContext,
): Readonly<Record<string, unknown>> {
  return {
    onClose: (handler: () => void | Promise<void>): Disposable =>
      context.closeListeners.add(handler),
    onCloseRequested: (handler: () => boolean | Promise<boolean>): Disposable =>
      context.closeRequestListeners.add(handler),
    onFocusChange: (handler: (focused: boolean) => void | Promise<void>): Disposable =>
      context.focusListeners.add(handler),
    onMove: (handler: (position: WindowPosition) => void | Promise<void>): Disposable =>
      context.moveListeners.add(handler),
    onResize: (handler: (size: WindowSize) => void | Promise<void>): Disposable =>
      context.resizeListeners.add(handler),
    onScaleFactorChange: (handler: (scaleFactor: number) => void | Promise<void>): Disposable =>
      context.scaleListeners.add(handler),
  };
}

function createWindowGeometryMethods(
  windowId: string,
  windowState: MutableWindowState,
): Readonly<Record<string, unknown>> {
  return {
    focus: (): void => {
      windowChannel.call<unknown>("focus", { windowId });
    },
    getPosition: (): WindowPosition => ({ x: windowState.x, y: windowState.y }),
    setPosition(position: WindowPosition): void {
      windowState.x = position.x;
      windowState.y = position.y;
      windowChannel.call<unknown>("move", { windowId, x: position.x, y: position.y });
    },
    getSize: (): WindowSize => ({ width: windowState.width, height: windowState.height }),
    setSize(size: WindowSize): void {
      windowState.width = size.width;
      windowState.height = size.height;
      windowChannel.call<unknown>("resize", { windowId, width: size.width, height: size.height });
    },
    requestAttention: (critical?: boolean): void => {
      windowChannel.call<unknown>("request_attention", { windowId, critical: critical === true });
    },
  };
}

function createWindowHandle(
  context: WindowRuntimeContext,
  documentObject: Document,
  fireClose: () => void,
): Window {
  const windowId = context.windowId;
  const windowState = context.windowState;
  const windowObject = {
    ...createWindowGeometryMethods(windowId, windowState),
    getComputedStyle: (element: Element): CSSStyleDeclaration =>
      makeStyleDeclaration(windowId, getNodeId(element), true),
    matchMedia: (query: string): MediaQueryList => createMatchMediaList(context, query),
    ...createWindowSubscriptionMethods(context),
    [Symbol.asyncDispose](): Promise<void> {
      return new Promise<void>((resolve) => {
        if (!windowState.isDisposed) {
          windowChannel.call<unknown>("close_window", { windowId });
          fireClose();
        }
        resolve();
      });
    },
  } as unknown as Window;

  defineReadOnlyGetters(windowObject, {
    id: () => windowId,
    document: () => documentObject,
    disposed: () => windowState.isDisposed,
    focused: () => windowState.focused,
    scaleFactor: () => windowState.scaleFactor,
  });
  defineWindowFlagProps(windowObject, windowId, windowState);
  return windowObject;
}

function createWindowContext(snapshot: WindowSnapshot): WindowRuntimeContext {
  return {
    windowId: snapshot.id,
    snapshot,
    windowState: {
      title: snapshot.title,
      x: snapshot.x,
      y: snapshot.y,
      width: snapshot.width,
      height: snapshot.height,
      scaleFactor: snapshot.scaleFactor,
      focused: snapshot.focused,
      visible: snapshot.visible,
      resizable: snapshot.resizable,
      decorations: snapshot.decorations,
      alwaysOnTop: snapshot.alwaysOnTop,
      state: snapshot.state,
      isDisposed: false,
    },
    closeListeners: createListenerRegistry(),
    closeRequestListeners: createListenerRegistry(),
    focusListeners: createListenerRegistry(),
    moveListeners: createListenerRegistry(),
    resizeListeners: createListenerRegistry(),
    scaleListeners: createListenerRegistry(),
    mediaQueries: new Map(),
    nodeRegistry: new Map(),
    nodeListeners: new Map(),
    nodeParents: new Map(),
    nodeChildren: new Map(),
    templateContents: new Map(),
    characterData: new Map(),
    adoptedStyleSheets: [],
    windowObject: null,
    documentObject: null,
    bodyElement: null,
  };
}

function createWindowInstance(snapshot: WindowSnapshot): Window {
  const context = createWindowContext(snapshot);
  const { documentObject, bodyElement } = initializeWindowDocument(context, snapshot);

  const fireClose = (): void => {
    if (context.windowState.isDisposed) return;
    context.windowState.isDisposed = true;
    openWindows.delete(context.windowId);
    windowControllers.delete(context.windowId);
    const closeSnapshot = context.closeListeners.snapshot();
    context.closeListeners.clear();
    context.closeRequestListeners.clear();
    context.focusListeners.clear();
    context.moveListeners.clear();
    context.resizeListeners.clear();
    context.scaleListeners.clear();
    context.mediaQueries.clear();
    context.nodeRegistry.clear();
    context.nodeListeners.clear();
    context.nodeParents.clear();
    context.nodeChildren.clear();
    context.templateContents.clear();
    context.characterData.clear();
    for (const listener of closeSnapshot) {
      void listener();
    }
  };

  registerWindowController(context, fireClose);
  const windowObject = createWindowHandle(context, documentObject, fireClose);
  context.windowObject = windowObject;
  defineHiddenConstant(documentObject, "__ttunlovOwningWindow", windowObject);
  defineHiddenConstant(bodyElement, "__ttunlovOwningWindow", windowObject);
  openWindows.set(context.windowId, windowObject);
  return windowObject;
}

/**
 * Opens a native hardware-accelerated window and its isolated `Document`.
 *
 * @param options Title, geometry, chrome, and state.
 * @returns `Promise<Window>`.
 * @throws `WindowError` When GPU initialization fails, `icon` is invalid, called from a worker thread, or a second concurrent window is opened on `android`/`ios`.
 * @supports native
 *
 * @example
 * ```ts
 * import type { WindowSize } from "ttunlov:app/window";
 * import { openWindow, WINDOW_STATE } from "ttunlov:app/window";
 *
 * await using win = await openWindow({
 *   title: "Notes",
 *   width: 720,
 *   height: 500,
 *   state: WINDOW_STATE.normal,
 * });
 *
 * const { document } = win;
 * let saved = false;
 * const status = document.createElement("p");
 * status.textContent = "Unsaved draft";
 *
 * const saveBtn = document.createElement("button");
 * saveBtn.textContent = "Mark Saved";
 * saveBtn.addEventListener("click", () => {
 *   saved = true;
 *   status.textContent = "All changes saved";
 * });
 *
 * document.body.append(status, saveBtn);
 *
 * using resizeSub = win.onResize((size: WindowSize) => {
 *   console.log(`Window resized: ${size.width}x${size.height}`);
 * });
 *
 * using vetoSub = win.onCloseRequested(() => {
 *   if (!saved) {
 *     win.requestAttention(false);
 *     status.textContent = "Click 'Mark Saved' before closing!";
 *     return false;
 *   }
 *   return true;
 * });
 *
 * const { promise: closed, resolve } = Promise.withResolvers<void>();
 * using closeSub = win.onClose(() => {
 *   resolve();
 * });
 *
 * await closed;
 * console.log(`Closed (subs: ${!resizeSub.disposed}, ${!vetoSub.disposed}, ${!closeSub.disposed})`);
 * ```
 */
export function openWindow(options?: WindowOptions): Promise<Window> {
  return new Promise<Window>((resolve) => {
    const payload: Record<string, unknown> = {};
    if (options !== undefined) {
      for (const key of WINDOW_OPTION_KEYS) {
        if (options[key] !== undefined) {
          payload[key] = options[key];
        }
      }
      if (options.icon !== undefined) {
        payload["icon"] = Array.from(options.icon);
      }
    }
    const snapshot = windowChannel.call<WindowSnapshot>("open_window", payload);
    resolve(createWindowInstance(snapshot));
  });
}
