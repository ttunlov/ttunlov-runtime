/**
 * DOM event listener registration, capture/target/bubble dispatch, and event target helpers.
 *
 * @module
 * @internal
 */
import type {
  DispatchState,
  DOMEventListenerRecord,
  WindowRuntimeContext,
} from "ttunlov:app/_window/types";
import { getNodeId } from "ttunlov:app/_window/types";

function normalizeCaptureFlag(options?: boolean | EventListenerOptions): boolean {
  if (typeof options === "boolean") return options;
  return options !== undefined && options.capture === true;
}

function normalizeAddListenerOptions(options?: boolean | AddEventListenerOptions): {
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

function defineEventProperty(event: Event, key: string, value: unknown): void {
  try {
    Object.defineProperty(event, key, { value, enumerable: true, configurable: true });
  } catch {
    // Ignore if runtime Event marks the property non-configurable.
  }
}

export function defineEventProperties(
  event: Event,
  properties: Readonly<Record<string, unknown>>,
): void {
  for (const key of Object.keys(properties)) {
    defineEventProperty(event, key, properties[key]);
  }
}

function invokeNodeListeners(
  context: WindowRuntimeContext,
  nodeId: number,
  nodeObject: Node,
  event: Event,
  phase: 1 | 2 | 3,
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

function isEventCancelBubble(event: Event): boolean {
  return (event as Event & { readonly cancelBubble?: boolean }).cancelBubble === true;
}

function buildEventPath(
  context: WindowRuntimeContext,
  startNodeId: number,
  startNode: Node,
): { readonly nodeId: number; readonly node: Node }[] {
  const pathNodes: { readonly nodeId: number; readonly node: Node }[] = [];
  let currentNode: Node | null = startNode;
  let currentNodeId: number | undefined = startNodeId;
  while (currentNode !== null && currentNodeId !== undefined) {
    pathNodes.push({ nodeId: currentNodeId, node: currentNode });
    const nextParent: Node | null = context.nodeParents.get(currentNodeId) ?? null;
    currentNode = nextParent;
    currentNodeId = nextParent === null ? undefined : getNodeId(nextParent);
  }
  return pathNodes;
}

function attachEventDispatchControls(
  event: Event,
  startNode: Node,
  composedPathNodes: readonly Node[],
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
  context: WindowRuntimeContext,
  startNodeId: number,
  startNode: Node,
  event: Event,
): boolean {
  const pathNodes = buildEventPath(context, startNodeId, startNode);
  const composedPathNodes = pathNodes.map((entry) => entry.node);
  const dispatchState: DispatchState = {
    isPropagationStopped: false,
    isImmediatePropagationStopped: false,
    isDefaultPrevented: event.defaultPrevented === true,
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
  context: WindowRuntimeContext,
  nodeId: number | undefined,
): { readonly node: Node; readonly nodeId: number } {
  const hasKnownNode = nodeId !== undefined && context.nodeRegistry.has(nodeId);
  return {
    node: hasKnownNode ? (context.nodeRegistry.get(nodeId) as Node) : (context.bodyElement as Node),
    nodeId: hasKnownNode ? nodeId : context.snapshot.bodyNodeId,
  };
}

function findNodeListenerIndex(
  list: readonly DOMEventListenerRecord[],
  type: string,
  listener: EventListenerOrEventListenerObject,
  capture: boolean,
): number {
  return list.findIndex(
    (record) => record.type === type && record.listener === listener && record.capture === capture,
  );
}

export function addNodeEventListener(
  context: WindowRuntimeContext,
  nodeId: number,
  type: string,
  listener: EventListenerOrEventListenerObject | null,
  options?: boolean | AddEventListenerOptions,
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
  context: WindowRuntimeContext,
  nodeId: number,
  type: string,
  listener: EventListenerOrEventListenerObject | null,
  options?: boolean | EventListenerOptions,
): void {
  if (listener === null) return;
  const list = context.nodeListeners.get(nodeId);
  if (list === undefined) return;
  const matchIndex = findNodeListenerIndex(list, type, listener, normalizeCaptureFlag(options));
  if (matchIndex >= 0) {
    list.splice(matchIndex, 1);
  }
}
