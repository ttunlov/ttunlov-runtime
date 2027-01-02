/**
 * DOM event listener registration, capture/target/bubble dispatch, and event target helpers.
 *
 * @module ttunlov:app/_window/events
 * @internal
 */
import type { DispatchState, WindowRuntimeContext } from "ttunlov:app/_window/types";
import { getNodeId, WindowError } from "ttunlov:app/_window/types";

type ReadonlyEventListener =
  | ((event: Readonly<Event>) => void)
  | { readonly handleEvent: (object: Readonly<Event>) => void };

interface ListenerLookupRecord {
  readonly capture: boolean;
  readonly listener: ReadonlyEventListener;
  readonly type: string;
}

function normalizeCaptureFlag(options?: boolean | Readonly<EventListenerOptions>): boolean {
  if (typeof options === "boolean") return options;
  return options !== undefined && options.capture === true;
}

function normalizeAddListenerOptions(options?: boolean | Readonly<AddEventListenerOptions>): {
  readonly capture: boolean;
  readonly once: boolean;
  readonly passive: boolean;
} {
  if (typeof options === "boolean") {
    return { capture: options, once: false, passive: false };
  }
  if (options === undefined) {
    return { capture: false, once: false, passive: false };
  }
  return {
    capture: options.capture === true,
    once: options.once === true,
    passive: options.passive === true,
  };
}

function defineEventProperty(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates DOM Event dispatch properties in place
  event: Event,
  key: string,
  value: unknown,
): void {
  try {
    Object.defineProperty(event, key, { value, enumerable: true, configurable: true });
  } catch {
    // Ignore if runtime Event marks the property non-configurable.
  }
}

export function defineEventProperties(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- mutates DOM Event dispatch properties in place
  event: Event,
  properties: Readonly<Record<string, unknown>>,
): void {
  for (const key of Object.keys(properties)) {
    defineEventProperty(event, key, properties[key]);
  }
}

function invokeNodeListeners(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes once listeners from context.nodeListeners in place
  context: WindowRuntimeContext,
  nodeId: number,
  nodeObject: EventTarget,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates eventPhase and currentTarget on dispatched Event in place
  event: Event,
  phase: 1 | 2 | 3,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates passive listener flag on DispatchState in place
  dispatchState: DispatchState,
): void {
  const list = context.nodeListeners.get(nodeId);
  if (list === undefined || list.length === 0) return;
  defineEventProperty(event, "eventPhase", phase);
  defineEventProperty(event, "currentTarget", nodeObject);
  const snapshotList = list.slice();
  for (let index = 0; index < snapshotList.length; index += 1) {
    if (dispatchState.isImmediatePropagationStopped) break;
    const record = snapshotList[index];
    if (record === undefined || record.type !== event.type) continue;
    if ((phase === 1 && !record.capture) || (phase === 3 && record.capture)) continue;
    if (record.once) {
      const liveIndex = list.indexOf(record);
      if (liveIndex >= 0) list.splice(liveIndex, 1);
    }
    dispatchState.isInPassiveListener = record.passive;
    try {
      if (typeof record.listener === "function") {
        record.listener.call(nodeObject, event);
      } else {
        record.listener.handleEvent(event);
      }
    } finally {
      dispatchState.isInPassiveListener = false;
    }
  }
}

function isEventCancelBubble(event: Readonly<Event>): boolean {
  return (event as Event & { readonly cancelBubble?: boolean }).cancelBubble === true;
}

function buildEventPath(
  nodeParents: Readonly<ReadonlyMap<number, EventTarget | null>>,
  startNodeId: number,
  startNode: EventTarget,
): { readonly nodeId: number; readonly node: EventTarget }[] {
  const pathNodes: { readonly nodeId: number; readonly node: EventTarget }[] = [];
  let currentNode: EventTarget | null = startNode;
  let currentNodeId: number | undefined = startNodeId;
  while (currentNode !== null && currentNodeId !== undefined) {
    pathNodes.push({ nodeId: currentNodeId, node: currentNode });
    const nextParent: EventTarget | null = nodeParents.get(currentNodeId) ?? null;
    currentNode = nextParent;
    currentNodeId = nextParent === null ? undefined : getNodeId(nextParent);
  }
  return pathNodes;
}

function attachEventDispatchControls(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- binds target, composedPath, and propagation methods on Event in place
  event: Event,
  startNode: EventTarget,
  composedPathNodes: readonly EventTarget[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- tracks propagation and defaultPrevented flags on DispatchState in place
  dispatchState: DispatchState,
): void {
  const originalStopPropagation = event.stopPropagation.bind(event);
  const originalStopImmediatePropagation = event.stopImmediatePropagation.bind(event);
  const originalPreventDefault = event.preventDefault.bind(event);

  defineEventProperties(event, {
    target: startNode,
    composedPath: (): readonly EventTarget[] => composedPathNodes.slice(),
    stopPropagation: (): void => {
      dispatchState.isPropagationStopped = true;
      defineEventProperty(event, "cancelBubble", true);
      originalStopPropagation();
    },
    stopImmediatePropagation: (): void => {
      dispatchState.isPropagationStopped = true;
      dispatchState.isImmediatePropagationStopped = true;
      defineEventProperty(event, "cancelBubble", true);
      originalStopImmediatePropagation();
    },
    preventDefault: (): void => {
      if (event.cancelable && !dispatchState.isInPassiveListener) {
        dispatchState.isDefaultPrevented = true;
        defineEventProperty(event, "defaultPrevented", true);
        originalPreventDefault();
      }
    },
  });
}

export function dispatchWithPhases(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes once listeners during event dispatch in place
  context: WindowRuntimeContext,
  startNodeId: number,
  startNode: EventTarget,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates dispatch properties on DOM Event in place
  event: Event,
): boolean {
  const pathNodes = buildEventPath(context.nodeParents, startNodeId, startNode);
  const composedPathNodes = pathNodes.map((entry) => entry.node);
  const dispatchState: DispatchState = {
    isPropagationStopped: false,
    isImmediatePropagationStopped: false,
    isDefaultPrevented: event.defaultPrevented,
    isInPassiveListener: false,
  };
  attachEventDispatchControls(event, startNode, composedPathNodes, dispatchState);

  for (let index = pathNodes.length - 1; index >= 1; index -= 1) {
    if (dispatchState.isPropagationStopped || isEventCancelBubble(event)) break;
    const entry = pathNodes[index];
    if (entry !== undefined) {
      invokeNodeListeners(context, entry.nodeId, entry.node, event, 1, dispatchState);
    }
  }
  if (!dispatchState.isPropagationStopped && !isEventCancelBubble(event)) {
    invokeNodeListeners(context, startNodeId, startNode, event, 2, dispatchState);
  }
  if (event.bubbles) {
    for (let index = 1; index < pathNodes.length; index += 1) {
      if (dispatchState.isPropagationStopped || isEventCancelBubble(event)) break;
      const entry = pathNodes[index];
      if (entry !== undefined) {
        invokeNodeListeners(context, entry.nodeId, entry.node, event, 3, dispatchState);
      }
    }
  }

  defineEventProperties(event, { eventPhase: 0, currentTarget: null });
  return !dispatchState.isDefaultPrevented;
}

export function resolveEventTarget(
  context: {
    readonly bodyElement: EventTarget | null;
    readonly nodeRegistry: Readonly<ReadonlyMap<number, EventTarget>>;
    readonly snapshot: { readonly bodyNodeId: number };
  },
  nodeId: number | undefined,
): { readonly node: EventTarget; readonly nodeId: number } {
  const knownNode = nodeId === undefined ? undefined : context.nodeRegistry.get(nodeId);
  if (knownNode !== undefined && nodeId !== undefined) {
    return { node: knownNode, nodeId };
  }
  if (context.bodyElement === null) {
    throw new WindowError("Window body element is not initialized");
  }
  return { node: context.bodyElement, nodeId: context.snapshot.bodyNodeId };
}

function findNodeListenerIndex(
  list: readonly ListenerLookupRecord[],
  type: string,
  listener: ReadonlyEventListener,
  capture: boolean,
): number {
  return list.findIndex(
    (record) => record.type === type && record.listener === listener && record.capture === capture,
  );
}

export function addNodeEventListener(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers listener in context.nodeListeners in place
  context: WindowRuntimeContext,
  nodeId: number,
  type: string,
  listener: ReadonlyEventListener | null,
  options?: boolean | Readonly<AddEventListenerOptions>,
): void {
  if (listener === null) return;
  const normalized = normalizeAddListenerOptions(options);
  let list = context.nodeListeners.get(nodeId);
  if (list === undefined) {
    list = [];
    context.nodeListeners.set(nodeId, list);
  }
  if (findNodeListenerIndex(list, type, listener, normalized.capture) >= 0) {
    return;
  }
  list.push({ type, listener, ...normalized });
}

export function removeNodeEventListener(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes listener from context.nodeListeners in place
  context: WindowRuntimeContext,
  nodeId: number,
  type: string,
  listener: ReadonlyEventListener | null,
  options?: boolean | Readonly<EventListenerOptions>,
): void {
  if (listener === null) return;
  const list = context.nodeListeners.get(nodeId);
  if (list === undefined) return;
  const matchIndex = findNodeListenerIndex(list, type, listener, normalizeCaptureFlag(options));
  if (matchIndex >= 0) {
    list.splice(matchIndex, 1);
  }
}
