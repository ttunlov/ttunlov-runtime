/**
 * Native window lifecycle wiring, controller registration, handle construction, and open window registry.
 *
 * @module ttunlov:app/_window/lifecycle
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
import type { ListenerRegistry } from "ttunlov:shared/listeners";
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
  if (listener !== undefined && !(await listener())) {
    return true;
  }
  return isCloseVetoed(listeners, index + 1);
}

function createDOMControllerHandlers(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- event dispatch mutates once listeners in context.nodeListeners in place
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

function registerWindowController(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- controller callbacks mutate context.windowState in place
  context: WindowRuntimeContext,
  fireClose: () => void,
): void {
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
      windowChannel.call("close_window", { windowId });
      fireClose();
    },
    handleClosed: fireClose,
    handleMediaChange(queryId, matches): void {
      context.mediaQueries.get(queryId)?.update(matches);
    },
    ...createDOMControllerHandlers(context),
  });
}

// MediaQueryList's narrower "change" listener overload is not directly assignable to
// EventTarget.prototype.addEventListener's EventListener parameter without an unsafe cast.
function invokeEventTargetMethod(
  target: Readonly<EventTarget>,
  methodName: "addEventListener" | "removeEventListener",
  type: string,
  listener: unknown,
  options: boolean | Readonly<AddEventListenerOptions> | Readonly<EventListenerOptions> | undefined,
): void {
  const method: unknown = Reflect.get(EventTarget.prototype, methodName);
  if (typeof method === "function") {
    Reflect.apply(method, target, [type, listener, options]);
  }
}

class NativeMediaQueryList extends EventTarget implements MediaQueryList {
  readonly media: string;
  #matches: boolean;
  onchange: MediaQueryList["onchange"] = null;

  constructor(media: string, initialMatches: boolean) {
    super();
    this.media = media;
    this.#matches = initialMatches;
  }

  get matches(): boolean {
    return this.#matches;
  }

  override addEventListener(
    type: "change",
    listener: (this: Readonly<MediaQueryList>, event: Readonly<MediaQueryListEvent>) => unknown,
    options?: boolean | Readonly<AddEventListenerOptions>,
  ): void;
  override addEventListener(
    type: string,
    listener: EventListener | Readonly<EventListenerObject> | null,
    options?: boolean | Readonly<AddEventListenerOptions>,
  ): void;
  override addEventListener(
    type: string,
    listener:
      | ((this: Readonly<MediaQueryList>, event: Readonly<MediaQueryListEvent>) => unknown)
      | EventListener
      | Readonly<EventListenerObject>
      | null,
    options?: boolean | Readonly<AddEventListenerOptions>,
  ): void {
    invokeEventTargetMethod(this, "addEventListener", type, listener, options);
  }

  override removeEventListener(
    type: "change",
    listener: (this: Readonly<MediaQueryList>, event: Readonly<MediaQueryListEvent>) => unknown,
    options?: boolean | Readonly<EventListenerOptions>,
  ): void;
  override removeEventListener(
    type: string,
    listener: EventListener | Readonly<EventListenerObject> | null,
    options?: boolean | Readonly<EventListenerOptions>,
  ): void;
  override removeEventListener(
    type: string,
    listener:
      | ((this: Readonly<MediaQueryList>, event: Readonly<MediaQueryListEvent>) => unknown)
      | EventListener
      | Readonly<EventListenerObject>
      | null,
    options?: boolean | Readonly<EventListenerOptions>,
  ): void {
    invokeEventTargetMethod(this, "removeEventListener", type, listener, options);
  }

  update(nextMatches: boolean): void {
    this.#matches = nextMatches;
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- MediaQueryListEvent fields (matches, media) are defined on the Event immediately below
    const changeEvent = new Event("change") as MediaQueryListEvent;
    defineEventProperties(changeEvent, { matches: nextMatches, media: this.media });
    if (typeof this.onchange === "function") {
      this.onchange(changeEvent);
    }
    this.dispatchEvent(changeEvent);
  }
}

function createMatchMediaList(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers MediaQueryList updater in context.mediaQueries in place
  context: WindowRuntimeContext,
  query: string,
): MediaQueryList {
  const res = windowChannel.call<{
    readonly queryId: number;
    readonly media: string;
    readonly matches: boolean;
  }>("match_media", { windowId: context.windowId, query });
  const mediaQueryList = new NativeMediaQueryList(res.media, res.matches);
  context.mediaQueries.set(res.queryId, mediaQueryList);
  return mediaQueryList;
}

function createWindowSubscriptionMethods(context: {
  readonly closeListeners: Readonly<ListenerRegistry<() => void | Promise<void>>>;
  readonly closeRequestListeners: Readonly<ListenerRegistry<() => boolean | Promise<boolean>>>;
  readonly focusListeners: Readonly<ListenerRegistry<(focused: boolean) => void | Promise<void>>>;
  readonly moveListeners: Readonly<
    ListenerRegistry<(position: WindowPosition) => void | Promise<void>>
  >;
  readonly resizeListeners: Readonly<ListenerRegistry<(size: WindowSize) => void | Promise<void>>>;
  readonly scaleListeners: Readonly<
    ListenerRegistry<(scaleFactor: number) => void | Promise<void>>
  >;
}): Readonly<Record<string, unknown>> {
  return {
    onClose: context.closeListeners.add,
    onCloseRequested: context.closeRequestListeners.add,
    onFocusChange: context.focusListeners.add,
    onMove: context.moveListeners.add,
    onResize: context.resizeListeners.add,
    onScaleFactorChange: context.scaleListeners.add,
  };
}

function createWindowGeometryMethods(
  windowId: string,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- setPosition and setSize mutate windowState coordinates and dimensions in place
  windowState: MutableWindowState,
): Readonly<Record<string, unknown>> {
  return {
    focus: (): void => {
      windowChannel.call("focus", { windowId });
    },
    getPosition: (): WindowPosition => ({ x: windowState.x, y: windowState.y }),
    setPosition(position: WindowPosition): void {
      windowState.x = position.x;
      windowState.y = position.y;
      windowChannel.call("move", { windowId, x: position.x, y: position.y });
    },
    getSize: (): WindowSize => ({ width: windowState.width, height: windowState.height }),
    setSize(size: WindowSize): void {
      windowState.width = size.width;
      windowState.height = size.height;
      windowChannel.call("resize", { windowId, width: size.width, height: size.height });
    },
    requestAttention: (critical?: boolean): void => {
      windowChannel.call("request_attention", { windowId, critical: critical === true });
    },
  };
}

function createWindowHandle(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- wires window getters, geometry mutators, and matchMedia registry on context
  context: WindowRuntimeContext,
  fireClose: () => void,
): Window {
  const windowId = context.windowId;
  const windowState = context.windowState;
  const documentObject = context.documentObject;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Window accessors and flag properties are attached immediately below via defineReadOnlyGetters and defineWindowFlagProps
  const windowObject = {
    ...createWindowGeometryMethods(windowId, windowState),
    getComputedStyle: (element: Element): CSSStyleDeclaration =>
      makeStyleDeclaration(windowId, getNodeId(element), true),
    matchMedia: (query: string): MediaQueryList => createMatchMediaList(context, query),
    ...createWindowSubscriptionMethods(context),
    [Symbol.asyncDispose](): Promise<void> {
      return new Promise<void>((resolve) => {
        if (!windowState.isDisposed) {
          windowChannel.call("close_window", { windowId });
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
  const { bodyElement } = initializeWindowDocument(context, snapshot);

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
  const windowObject = createWindowHandle(context, fireClose);
  context.windowObject = windowObject;
  if (context.documentObject !== null) {
    defineHiddenConstant(context.documentObject, "__ttunlovOwningWindow", windowObject);
  }
  defineHiddenConstant(bodyElement, "__ttunlovOwningWindow", windowObject);
  openWindows.set(context.windowId, windowObject);
  return windowObject;
}

/**
 * Opens a native hardware-accelerated window and its isolated `Document`.
 *
 * @param options Title, geometry, chrome, and state.
 * @returns `Promise<Window>`.
 * @throws `WindowError` When GPU initialization fails, `icon` is invalid, called from a worker thread, or a second concurrent window is opened on a single-window platform.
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
