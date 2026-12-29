/**
 * DOM node wrappers, tree mutation methods, attribute/query helpers, and template content management.
 *
 * @module
 * @internal
 */
import type { NodeDescriptor, WindowRuntimeContext } from "ttunlov:app/_window/types";
import { defineNodeAttributeProps, windowChannel } from "ttunlov:app/_window/bridge";
import {
  addNodeEventListener,
  dispatchWithPhases,
  removeNodeEventListener,
} from "ttunlov:app/_window/events";
import { createClassList, makeStyleDeclaration } from "ttunlov:app/_window/style";
import {
  defineReadOnlyGetters,
  getNodeId,
  registerNodeIdentity,
  WindowError,
} from "ttunlov:app/_window/types";

export function lookupElementById(context: WindowRuntimeContext, matchId: number): Element {
  return (context.nodeRegistry.get(matchId) ??
    wrapNode(context, matchId, 1, "DIV", null)) as unknown as Element;
}

function resolveDescriptorNodeName(descriptor: NodeDescriptor, fallbackTagName: string): string {
  if (descriptor.nodeType === 3) return "#text";
  if (descriptor.nodeType === 8) return "#comment";
  if (descriptor.nodeType === 9) return "#document";
  if (descriptor.nodeType === 11) return "#document-fragment";
  return (descriptor.tagName ?? fallbackTagName).toUpperCase();
}

export function wrapNodeFromDescriptor(
  context: WindowRuntimeContext,
  descriptor: NodeDescriptor,
  fallbackTagName: string,
  fallbackNamespace: string | null,
): Node {
  const nodeName = resolveDescriptorNodeName(descriptor, fallbackTagName);
  const namespace = descriptor.namespaceURI ?? descriptor.namespace ?? fallbackNamespace;
  const wrapped = wrapNode(context, descriptor.nodeId, descriptor.nodeType, nodeName, namespace);
  if (
    descriptor.textContent !== undefined &&
    (descriptor.nodeType === 3 || descriptor.nodeType === 8)
  ) {
    context.characterData.set(descriptor.nodeId, descriptor.textContent);
  }
  const childDescriptors = descriptor.children;
  if (childDescriptors !== undefined && childDescriptors.length > 0) {
    const childList = context.nodeChildren.get(descriptor.nodeId);
    if (childList !== undefined) {
      childList.length = 0;
      for (const childDescriptor of childDescriptors) {
        const wrappedChild = wrapNodeFromDescriptor(context, childDescriptor, "#node", null);
        context.nodeParents.set(childDescriptor.nodeId, wrapped);
        childList.push(wrappedChild);
      }
    }
  }
  return wrapped;
}

function getNodeSibling(
  context: WindowRuntimeContext,
  nodeId: number,
  node: Node,
  offset: number,
): Node | null {
  const currentParent = context.nodeParents.get(nodeId) ?? null;
  if (currentParent === null) return null;
  const siblings = context.nodeChildren.get(getNodeId(currentParent));
  if (siblings === undefined) return null;
  const index = siblings.indexOf(node);
  if (index < 0) return null;
  return siblings[index + offset] ?? null;
}

function getOrCreateTemplateContent(
  context: WindowRuntimeContext,
  templateNodeId: number,
): DocumentFragment {
  const existing = context.templateContents.get(templateNodeId);
  if (existing !== undefined) return existing;
  const fragment = (context.documentObject as Document).createDocumentFragment();
  context.templateContents.set(templateNodeId, fragment);
  return fragment;
}

function populateTemplateContentFromDescriptors(
  context: WindowRuntimeContext,
  templateNodeId: number,
  descriptors: readonly NodeDescriptor[],
): void {
  const content = getOrCreateTemplateContent(context, templateNodeId);
  while (content.firstChild !== null) {
    (content.firstChild as ChildNode).remove();
  }
  for (const descriptor of descriptors) {
    const wrapped = wrapNodeFromDescriptor(context, descriptor, "#node", null);
    content.appendChild(wrapped);
  }
}

function clearInternalChildren(context: WindowRuntimeContext, internalChildren: Node[]): void {
  for (const previousChild of internalChildren) {
    context.nodeParents.delete(getNodeId(previousChild));
  }
  internalChildren.length = 0;
}

function setNodeInnerHTML(
  context: WindowRuntimeContext,
  nodeId: number,
  node: Node,
  internalChildren: Node[],
  html: string,
): void {
  const res = windowChannel.call<{ readonly children: readonly NodeDescriptor[] }>(
    "set_inner_html",
    {
      windowId: context.windowId,
      nodeId,
      html,
    },
  );
  if (node.nodeName === "TEMPLATE") {
    populateTemplateContentFromDescriptors(context, nodeId, res.children);
    return;
  }
  clearInternalChildren(context, internalChildren);
  for (const descriptor of res.children) {
    const wrapped = wrapNodeFromDescriptor(context, descriptor, "#node", null);
    context.nodeParents.set(descriptor.nodeId, node);
    internalChildren.push(wrapped);
  }
}

function detachFromPreviousParent(
  context: WindowRuntimeContext,
  childId: number,
  child: Node,
): void {
  const previousParent = context.nodeParents.get(childId);
  if (previousParent === undefined || previousParent === null) return;
  const previousChildren = context.nodeChildren.get(getNodeId(previousParent));
  if (previousChildren === undefined) return;
  const previousIndex = previousChildren.indexOf(child);
  if (previousIndex >= 0) previousChildren.splice(previousIndex, 1);
}

function recordInsertedNodeInJsTree(
  context: WindowRuntimeContext,
  parentNode: Node,
  internalChildren: Node[],
  child: Node,
  insertIndex: number,
): void {
  const childId = getNodeId(child);
  if (child.nodeType === 11) {
    const fragmentChildren = context.nodeChildren.get(childId);
    if (fragmentChildren === undefined || fragmentChildren.length === 0) return;
    const moved = fragmentChildren.splice(0, fragmentChildren.length);
    for (const entry of moved) {
      context.nodeParents.set(getNodeId(entry), parentNode);
    }
    if (insertIndex >= 0) internalChildren.splice(insertIndex, 0, ...moved);
    else internalChildren.push(...moved);
    return;
  }
  detachFromPreviousParent(context, childId, child);
  context.nodeParents.set(childId, parentNode);
  if (insertIndex >= 0) internalChildren.splice(insertIndex, 0, child);
  else internalChildren.push(child);
}

function insertChildNode<T extends Node>(
  context: WindowRuntimeContext,
  nodeId: number,
  parentNode: Node,
  internalChildren: Node[],
  child: T,
  refChild: Node | null,
): T {
  const childId = getNodeId(child);
  const payload: Record<string, unknown> = {
    windowId: context.windowId,
    parentId: nodeId,
    childId,
  };
  if (refChild !== null) payload["referenceId"] = getNodeId(refChild);
  windowChannel.call<unknown>("insert_before", payload);
  const index = refChild === null ? -1 : internalChildren.indexOf(refChild);
  recordInsertedNodeInJsTree(context, parentNode, internalChildren, child, index);
  return child;
}

function replaceChildNode<T extends Node>(
  context: WindowRuntimeContext,
  nodeId: number,
  parentNode: Node,
  internalChildren: Node[],
  newChild: Node,
  oldChild: T,
): T {
  const newChildId = getNodeId(newChild);
  const oldChildId = getNodeId(oldChild);
  windowChannel.call<unknown>("replace_child", {
    windowId: context.windowId,
    parentId: nodeId,
    newChildId,
    oldChildId,
  });
  const previousIndexInParent = newChild.nodeType === 11 ? -1 : internalChildren.indexOf(newChild);
  const replaceIndex = internalChildren.indexOf(oldChild);
  context.nodeParents.delete(oldChildId);
  if (replaceIndex >= 0) {
    internalChildren.splice(replaceIndex, 1);
  }
  const adjustedInsertIndex =
    previousIndexInParent >= 0 && replaceIndex >= 0 && previousIndexInParent < replaceIndex
      ? replaceIndex - 1
      : replaceIndex;
  recordInsertedNodeInJsTree(context, parentNode, internalChildren, newChild, adjustedInsertIndex);
  return oldChild;
}

function removeChildNode<T extends Node>(
  context: WindowRuntimeContext,
  nodeId: number,
  internalChildren: Node[],
  child: T,
): T {
  const childId = getNodeId(child);
  if (!context.windowState.isDisposed) {
    windowChannel.call<unknown>("remove_child", {
      windowId: context.windowId,
      parentId: nodeId,
      childId,
    });
  }
  context.nodeParents.delete(childId);
  const index = internalChildren.indexOf(child);
  if (index >= 0) internalChildren.splice(index, 1);
  return child;
}

function detachFromParent(context: WindowRuntimeContext, nodeId: number, node: Node): void {
  const currentParent = context.nodeParents.get(nodeId) ?? null;
  if (currentParent === null) return;
  const parentId = getNodeId(currentParent);
  const parentChildren = context.nodeChildren.get(parentId) ?? [];
  removeChildNode(context, parentId, parentChildren, node);
}

function toDOMNode(context: WindowRuntimeContext, entry: Node | string): Node {
  return typeof entry === "string"
    ? (context.documentObject as Document).createTextNode(entry)
    : entry;
}

function insertRelativeToNode(
  context: WindowRuntimeContext,
  nodeId: number,
  referenceNode: Node | null,
  nodes: readonly (Node | string)[],
): void {
  const currentParent = context.nodeParents.get(nodeId) ?? null;
  if (currentParent === null) return;
  for (const entry of nodes) {
    currentParent.insertBefore(toDOMNode(context, entry), referenceNode);
  }
}

function createNodeMutationMethods(
  context: WindowRuntimeContext,
  nodeId: number,
  internalChildren: Node[],
  getNode: () => Node,
): Readonly<Record<string, unknown>> {
  const windowId = context.windowId;
  const appendChild = <T extends Node>(child: T): T => {
    const childId = getNodeId(child);
    windowChannel.call<unknown>("append_child", { windowId, parentId: nodeId, childId });
    recordInsertedNodeInJsTree(context, getNode(), internalChildren, child, -1);
    return child;
  };
  return {
    appendChild,
    insertBefore: <T extends Node>(child: T, refChild: Node | null): T =>
      insertChildNode(context, nodeId, getNode(), internalChildren, child, refChild),
    removeChild: <T extends Node>(child: T): T =>
      removeChildNode(context, nodeId, internalChildren, child),
    replaceChild: <T extends Node>(newChild: Node, oldChild: T): T =>
      replaceChildNode(context, nodeId, getNode(), internalChildren, newChild, oldChild),
    append(...nodes: (Node | string)[]): void {
      for (const entry of nodes) {
        appendChild(toDOMNode(context, entry));
      }
    },
    before(...nodes: (Node | string)[]): void {
      const self = getNode();
      insertRelativeToNode(context, nodeId, self, nodes);
    },
    after(...nodes: (Node | string)[]): void {
      const self = getNode();
      insertRelativeToNode(context, nodeId, self.nextSibling, nodes);
    },
    replaceWith(...nodes: (Node | string)[]): void {
      const self = getNode();
      const currentParent = context.nodeParents.get(nodeId) ?? null;
      if (currentParent === null) return;
      insertRelativeToNode(context, nodeId, self, nodes);
      detachFromParent(context, nodeId, self);
    },
    remove(): void {
      detachFromParent(context, nodeId, getNode());
    },
    getRootNode(): Node {
      let current: Node = getNode();
      let parent = context.nodeParents.get(getNodeId(current)) ?? null;
      while (parent !== null) {
        current = parent;
        parent = context.nodeParents.get(getNodeId(current)) ?? null;
      }
      return current;
    },
    contains: (other: Node | null): boolean =>
      other !== null &&
      (other === getNode() || internalChildren.some((child) => child.contains(other))),
  };
}

function readNodeBoundingRect(windowId: string, nodeId: number): DOMRect {
  const rect = windowChannel.call<{
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  }>("get_bounding_client_rect", { windowId, nodeId });
  return { ...rect, toJSON: (): Record<string, number> => ({ ...rect }) };
}

function createNodeAttributeMethods(
  windowId: string,
  nodeId: number,
): Readonly<Record<string, unknown>> {
  const setAttribute = (name: string, value: string): void => {
    windowChannel.call<unknown>("set_attribute", { windowId, nodeId, name, value });
  };
  const getAttribute = (name: string): string | null =>
    windowChannel.call<{ readonly value: string | null }>("get_attribute", {
      windowId,
      nodeId,
      name,
    }).value;
  const removeAttribute = (name: string): void => {
    windowChannel.call<unknown>("remove_attribute", { windowId, nodeId, name });
  };
  return {
    setAttribute,
    setAttributeNS: (_namespace: string | null, name: string, value: string): void => {
      setAttribute(name, value);
    },
    getAttribute,
    hasAttribute: (name: string): boolean => getAttribute(name) !== null,
    removeAttribute,
    removeAttributeNS: (_namespace: string | null, name: string): void => {
      removeAttribute(name);
    },
  };
}

function createNodeQueryMethods(
  context: WindowRuntimeContext,
  nodeId: number,
): Readonly<Record<string, unknown>> {
  const windowId = context.windowId;
  return {
    querySelector(selectors: string): Element | null {
      const res = windowChannel.call<{ readonly nodeId: number | null }>("query_selector", {
        windowId,
        rootId: nodeId,
        selector: selectors,
      });
      return res.nodeId === null ? null : lookupElementById(context, res.nodeId);
    },
    querySelectorAll(selectors: string): readonly Element[] {
      const res = windowChannel.call<{ readonly nodeIds: readonly number[] }>(
        "query_selector_all",
        {
          windowId,
          rootId: nodeId,
          selector: selectors,
        },
      );
      return res.nodeIds.map((matchId) => lookupElementById(context, matchId));
    },
  };
}

export function cloneTemplateContentInto(
  context: WindowRuntimeContext,
  sourceNodeId: number,
  clonedNode: Node,
): void {
  const sourceContent = context.templateContents.get(sourceNodeId);
  if (sourceContent === undefined) return;
  const clonedContent = getOrCreateTemplateContent(context, getNodeId(clonedNode));
  const clonedFragment = sourceContent.cloneNode(true);
  clonedContent.appendChild(clonedFragment);
}

function createNodeElementMethods(
  context: WindowRuntimeContext,
  nodeId: number,
  nodeName: string,
  namespaceURI: string | null,
  getNode: () => Node,
): Readonly<Record<string, unknown>> {
  const windowId = context.windowId;
  return {
    ...createNodeAttributeMethods(windowId, nodeId),
    ...createNodeQueryMethods(context, nodeId),
    cloneNode(deep?: boolean): Node {
      const subtree = deep === true;
      const res = windowChannel.call<NodeDescriptor>("clone_node", {
        windowId,
        nodeId,
        subtree,
      });
      const cloned = wrapNodeFromDescriptor(context, res, nodeName, namespaceURI);
      if (subtree && nodeName === "TEMPLATE") {
        cloneTemplateContentInto(context, nodeId, cloned);
      }
      return cloned;
    },
    getBoundingClientRect: (): DOMRect => readNodeBoundingRect(windowId, nodeId),
    getTotalLength: (): number =>
      windowChannel.call<{ readonly length: number }>("get_svg_total_length", { windowId, nodeId })
        .length,
    animate: (): Animation => {
      throw new WindowError("Element.animate() is not supported by this host build");
    },
    focus(): void {},
    blur(): void {},
    click(): void {
      dispatchWithPhases(
        context,
        nodeId,
        getNode(),
        new Event("click", { bubbles: true, cancelable: true }),
      );
    },
  };
}

function isNodeConnected(context: WindowRuntimeContext, nodeId: number, nodeType: number): boolean {
  if (nodeType === 9) return true;
  let currentId: number | undefined = nodeId;
  while (currentId !== undefined) {
    const parent = context.nodeParents.get(currentId) ?? null;
    if (parent === null) return false;
    if (parent === context.documentObject) return true;
    currentId = getNodeId(parent);
  }
  return false;
}

function attachCharacterDataAccessors(
  node: Record<string, unknown>,
  context: WindowRuntimeContext,
  nodeId: number,
  nodeType: number,
): void {
  const windowId = context.windowId;
  const isCharacterData = nodeType === 3 || nodeType === 8;
  const readData = (): string => {
    const cached = context.characterData.get(nodeId);
    if (cached !== undefined) return cached;
    if (nodeType === 8) return "";
    const text = windowChannel.call<{ readonly text: string }>("get_text_content", {
      windowId,
      nodeId,
    }).text;
    context.characterData.set(nodeId, text);
    return text;
  };
  const writeData = (next: string | null): void => {
    const value = next ?? "";
    context.characterData.set(nodeId, value);
    windowChannel.call<unknown>("set_text_content", { windowId, nodeId, text: value });
  };
  Object.defineProperty(node, "nodeValue", {
    get: (): string | null => (isCharacterData ? readData() : null),
    set: (next: string | null): void => {
      if (isCharacterData) writeData(next);
    },
    enumerable: true,
    configurable: true,
  });
  if (isCharacterData) {
    Object.defineProperty(node, "data", {
      get: readData,
      set: writeData,
      enumerable: true,
      configurable: true,
    });
  }
}

function attachNodeAccessors(
  node: Record<string, unknown>,
  context: WindowRuntimeContext,
  nodeId: number,
  nodeType: number,
  internalChildren: Node[],
  styleObject: CSSStyleDeclaration | undefined,
): void {
  const windowId = context.windowId;
  const typedNode = node as unknown as Node;
  defineReadOnlyGetters(node, {
    ownerDocument: () => (nodeType === 9 ? null : context.documentObject),
    isConnected: () => isNodeConnected(context, nodeId, nodeType),
    parentNode: () => context.nodeParents.get(nodeId) ?? null,
    parentElement: () => {
      const parent = context.nodeParents.get(nodeId) ?? null;
      return parent !== null && parent.nodeType === 1 ? (parent as unknown as Element) : null;
    },
    childNodes: () => internalChildren.slice(),
    children: () =>
      internalChildren.filter((entry) => entry.nodeType === 1) as unknown as Element[],
    firstChild: () => internalChildren[0] ?? null,
    lastChild: () => internalChildren.at(-1) ?? null,
    previousSibling: () => getNodeSibling(context, nodeId, typedNode, -1),
    nextSibling: () => getNodeSibling(context, nodeId, typedNode, 1),
    classList: () => createClassList(windowId, nodeId),
    style: () => styleObject,
  });
  attachCharacterDataAccessors(node, context, nodeId, nodeType);
  Object.defineProperty(node, "textContent", {
    get: (): string | null => {
      if (nodeType === 3 || nodeType === 8) {
        return (node as { nodeValue: string | null }).nodeValue;
      }
      return windowChannel.call<{ readonly text: string }>("get_text_content", {
        windowId,
        nodeId,
      }).text;
    },
    set: (next: string | null): void => {
      const value = next ?? "";
      if (nodeType === 3 || nodeType === 8) {
        context.characterData.set(nodeId, value);
      } else {
        clearInternalChildren(context, internalChildren);
      }
      windowChannel.call<unknown>("set_text_content", { windowId, nodeId, text: value });
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(node, "innerHTML", {
    get: (): string =>
      windowChannel.call<{ readonly html: string }>("get_inner_html", { windowId, nodeId }).html,
    set: (html: string): void => {
      setNodeInnerHTML(context, nodeId, typedNode, internalChildren, html);
    },
    enumerable: true,
    configurable: true,
  });
}

export function wrapNode(
  context: WindowRuntimeContext,
  nodeId: number,
  nodeType: number,
  nodeName: string,
  namespaceURI: string | null,
): Node {
  const existing = context.nodeRegistry.get(nodeId);
  if (existing !== undefined) return existing;

  const internalChildren: Node[] = [];
  context.nodeChildren.set(nodeId, internalChildren);
  const styleObject =
    nodeType === 1 ? makeStyleDeclaration(context.windowId, nodeId, false) : undefined;
  let typedNode: Node | null = null;
  const getNode = (): Node => typedNode as Node;

  const node: Record<string, unknown> = {
    nodeType,
    nodeName,
    tagName: nodeName,
    namespaceURI,
    addEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ): void => addNodeEventListener(context, nodeId, type, listener, options),
    removeEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | EventListenerOptions,
    ): void => removeNodeEventListener(context, nodeId, type, listener, options),
    dispatchEvent: (event: Event): boolean => dispatchWithPhases(context, nodeId, getNode(), event),
    ...createNodeMutationMethods(context, nodeId, internalChildren, getNode),
    ...createNodeElementMethods(context, nodeId, nodeName, namespaceURI, getNode),
  };

  typedNode = node as unknown as Node;
  registerNodeIdentity(typedNode, nodeId, context.windowId);
  attachNodeAccessors(node, context, nodeId, nodeType, internalChildren, styleObject);
  if (nodeType === 1 && nodeName === "TEMPLATE") {
    defineReadOnlyGetters(node, {
      content: () => getOrCreateTemplateContent(context, nodeId),
    });
  }
  defineNodeAttributeProps(node, context.windowId, nodeId, [
    ["id", "id"],
    ["className", "class"],
  ]);

  context.nodeRegistry.set(nodeId, typedNode);
  return typedNode;
}
