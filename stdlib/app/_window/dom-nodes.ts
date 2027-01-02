/**
 * DOM node wrappers, tree mutation methods, attribute/query helpers, and template content management.
 *
 * @module ttunlov:app/_window/dom-nodes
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

export function lookupElementById(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers fallback element in context on cache miss
  context: WindowRuntimeContext,
  matchId: number,
): Element {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps element nodeId into structural Element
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates nodeChildren, nodeParents, and characterData on context in place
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

function getOrCreateTemplateContent(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- caches created template fragment in context.templateContents in place
  context: WindowRuntimeContext,
  templateNodeId: number,
): DocumentFragment {
  const existing = context.templateContents.get(templateNodeId);
  if (existing !== undefined) return existing;
  if (context.documentObject === null) throw new WindowError("Window document is not initialized");
  const fragment = context.documentObject.createDocumentFragment();
  context.templateContents.set(templateNodeId, fragment);
  return fragment;
}

function populateTemplateContentFromDescriptors(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- populates template fragment children in context in place
  context: WindowRuntimeContext,
  templateNodeId: number,
  descriptors: readonly NodeDescriptor[],
): void {
  const content = getOrCreateTemplateContent(context, templateNodeId);
  while (content.firstChild !== null) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- wrapped DOM nodes implement remove() via createNodeMutationMethods
    (content.firstChild as Node & { remove(): void }).remove();
  }
  for (const descriptor of descriptors)
    content.append(wrapNodeFromDescriptor(context, descriptor, "#node", null));
}

function clearInternalChildren(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes child parent links from context.nodeParents in place
  context: WindowRuntimeContext,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- clears internal DOM child list in place without reallocating
  internalChildren: Node[],
): void {
  for (const previousChild of internalChildren) {
    context.nodeParents.delete(getNodeId(previousChild));
  }
  internalChildren.length = 0;
}

function setNodeInnerHTML(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- replaces parsed descendant nodes in context in place
  context: WindowRuntimeContext,
  nodeId: number,
  nodeName: string,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- replaces internal DOM child list in place without reallocating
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
  if (nodeName === "TEMPLATE") {
    populateTemplateContentFromDescriptors(context, nodeId, res.children);
    return;
  }
  clearInternalChildren(context, internalChildren);
  const parentNode = context.nodeRegistry.get(nodeId) ?? null;
  for (const descriptor of res.children) {
    const wrapped = wrapNodeFromDescriptor(context, descriptor, "#node", null);
    context.nodeParents.set(descriptor.nodeId, parentNode);
    internalChildren.push(wrapped);
  }
}

function detachFromPreviousParent(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes moved node from previous parent's child list in context in place
  context: WindowRuntimeContext,
  childId: number,
  child: EventTarget,
): void {
  const previousParent = context.nodeParents.get(childId);
  if (previousParent === undefined || previousParent === null) return;
  const previousChildren = context.nodeChildren.get(getNodeId(previousParent));
  if (previousChildren === undefined) return;
  const previousIndex = previousChildren.findIndex((entry) => entry === child);
  if (previousIndex >= 0) previousChildren.splice(previousIndex, 1);
}

function recordInsertedNodeInJsTree(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates nodeParents and fragment children in context in place
  context: WindowRuntimeContext,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM Node parent link stored in nodeParents map
  parentNode: Node,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- inserts child nodes into internal DOM child list in place
  internalChildren: Node[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM Node inserted into internal child list
  child: Node,
  insertIndex: number,
): void {
  const childId = getNodeId(child);
  if (child.nodeType === 11) {
    const fragmentChildren = context.nodeChildren.get(childId);
    if (fragmentChildren === undefined || fragmentChildren.length === 0) return;
    const moved = fragmentChildren.splice(0);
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates DOM parent/child tree in context in place
  context: WindowRuntimeContext,
  nodeId: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM Node parent link stored in nodeParents map
  parentNode: Node,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- inserts child node into internal DOM child list in place
  internalChildren: Node[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM insertBefore contract returns caller-supplied Node T
  child: T,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM insertBefore reference sibling lookup
  refChild: Node | null,
): T {
  const childId = getNodeId(child);
  const payload: Record<string, unknown> = {
    windowId: context.windowId,
    parentId: nodeId,
    childId,
  };
  if (refChild !== null) payload["referenceId"] = getNodeId(refChild);
  windowChannel.call("insert_before", payload);
  const index = refChild === null ? -1 : internalChildren.indexOf(refChild);
  recordInsertedNodeInJsTree(context, parentNode, internalChildren, child, index);
  return child;
}

function replaceChildNode<T extends Node>(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- updates DOM parent/child tree in context in place
  context: WindowRuntimeContext,
  nodeId: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM Node parent link stored in nodeParents map
  parentNode: Node,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- replaces child node in internal DOM child list in place
  internalChildren: Node[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM replaceChild inserts newChild into internal child list
  newChild: Node,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM replaceChild contract removes and returns oldChild T
  oldChild: T,
): T {
  const newChildId = getNodeId(newChild);
  const oldChildId = getNodeId(oldChild);
  windowChannel.call("replace_child", {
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes child parent link from context.nodeParents in place
  context: WindowRuntimeContext,
  nodeId: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes child from internal DOM child list in place
  internalChildren: Node[],
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM removeChild contract removes and returns child T
  child: T,
): T {
  const childId = getNodeId(child);
  if (!context.windowState.isDisposed) {
    windowChannel.call("remove_child", {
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

function detachFromParent(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- removes node from parent child list in context in place
  context: WindowRuntimeContext,
  nodeId: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM Node removed from parent child list
  node: Node,
): void {
  const currentParent = context.nodeParents.get(nodeId) ?? null;
  if (currentParent === null) return;
  const parentId = getNodeId(currentParent);
  const parentChildren = context.nodeChildren.get(parentId) ?? [];
  removeChildNode(context, parentId, parentChildren, node);
}

function createNodeMutationMethods(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM child mutation methods update context tree in place
  context: WindowRuntimeContext,
  nodeId: number,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM child mutation methods update internalChildren in place
  internalChildren: Node[],
  getNode: () => Node,
): Pick<Node, "appendChild" | "insertBefore" | "removeChild" | "replaceChild" | "contains"> &
  Pick<Element, "append" | "remove"> & {
    readonly after: Element["append"];
    readonly before: Element["append"];
    readonly getRootNode: () => Node;
    readonly replaceWith: Element["append"];
  } {
  const windowId = context.windowId;
  const toTextNode = (text: string): Node => {
    if (context.documentObject === null) {
      throw new WindowError("Window document is not initialized");
    }
    return context.documentObject.createTextNode(text);
  };
  const insertRelativeToNode = (
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM sibling reference node for parent.insertBefore
    referenceNode: Node | null,
    // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DOM nodes inserted into parent child list in place
    nodes: readonly (Node | string)[],
  ): void => {
    const currentParent = context.nodeParents.get(nodeId) ?? null;
    if (currentParent === null) return;
    for (const entry of nodes) {
      currentParent.insertBefore(
        typeof entry === "string" ? toTextNode(entry) : entry,
        referenceNode,
      );
    }
  };
  const appendChild = <T extends Node>(child: T): T => {
    const childId = getNodeId(child);
    windowChannel.call("append_child", { windowId, parentId: nodeId, childId });
    recordInsertedNodeInJsTree(context, getNode(), internalChildren, child, -1);
    return child;
  };
  return {
    appendChild,
    insertBefore: (child, refChild) =>
      insertChildNode(context, nodeId, getNode(), internalChildren, child, refChild),
    removeChild: (child) => removeChildNode(context, nodeId, internalChildren, child),
    replaceChild: (newChild, oldChild) =>
      replaceChildNode(context, nodeId, getNode(), internalChildren, newChild, oldChild),
    append(...nodes): void {
      for (const entry of nodes) {
        appendChild(typeof entry === "string" ? toTextNode(entry) : entry);
      }
    },
    before(...nodes): void {
      insertRelativeToNode(getNode(), nodes);
    },
    after(...nodes): void {
      insertRelativeToNode(getNode().nextSibling, nodes);
    },
    replaceWith(...nodes): void {
      const self = getNode();
      if ((context.nodeParents.get(nodeId) ?? null) === null) return;
      insertRelativeToNode(self, nodes);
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
    contains: (other): boolean =>
      other !== null &&
      (other === getNode() || internalChildren.some((child) => child.contains(other))),
  };
}

function readNodeBoundingRect(windowId: string, nodeId: number): DOMRect {
  const rect = windowChannel.call<Omit<DOMRect, "toJSON">>("get_bounding_client_rect", {
    windowId,
    nodeId,
  });
  return { ...rect, toJSON: (): Record<string, number> => ({ ...rect }) };
}

function createNodeAttributeMethods(
  windowId: string,
  nodeId: number,
): Readonly<Record<string, unknown>> {
  const callAttr = (operation: string, name: string, value?: string): string | null =>
    windowChannel.call<{ readonly value?: string | null }>(
      operation,
      value === undefined ? { windowId, nodeId, name } : { windowId, nodeId, name, value },
    ).value ?? null;
  const setAttribute = (name: string, value: string): void => {
    callAttr("set_attribute", name, value);
  };
  const getAttribute = (name: string): string | null => callAttr("get_attribute", name);
  const removeAttribute = (name: string): void => {
    callAttr("remove_attribute", name);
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- querySelector/querySelectorAll cache matched elements in context in place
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- clones template content fragment into context.templateContents in place
  context: WindowRuntimeContext,
  sourceNodeId: number,
  clonedNode: EventTarget,
): void {
  const sourceContent = context.templateContents.get(sourceNodeId);
  if (sourceContent === undefined) return;
  const clonedContent = getOrCreateTemplateContent(context, getNodeId(clonedNode));
  const clonedFragment = sourceContent.cloneNode(true);
  clonedContent.append(clonedFragment);
}

function createNodeElementMethods(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- cloneNode and click dispatch mutate context node maps and listeners in place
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

function attachCharacterDataAccessors(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- defines nodeValue and data accessors on node object in place
  node: Record<string, unknown>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- data/nodeValue accessors update context.characterData in place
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
    windowChannel.call("set_text_content", { windowId, nodeId, text: value });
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
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- defines DOM node property accessors on node object in place
  node: Record<string, unknown>,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- textContent and innerHTML setters mutate context node tree in place
  context: WindowRuntimeContext,
  nodeId: number,
  nodeType: number,
  nodeName: string,
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- childNodes, children, and innerHTML setters read/mutate internalChildren in place
  internalChildren: Node[],
): void {
  const windowId = context.windowId;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- node record is augmented in place to implement the DOM Node contract
  const typedNode = node as unknown as Node;
  const styleObject = nodeType === 1 ? makeStyleDeclaration(windowId, nodeId, false) : undefined;
  const isNodeConnected = (): boolean => {
    if (nodeType === 9) return true;
    let currentId: number | undefined = nodeId;
    while (currentId !== undefined) {
      const parent = context.nodeParents.get(currentId) ?? null;
      if (parent === null) return false;
      if (parent === context.documentObject) return true;
      currentId = getNodeId(parent);
    }
    return false;
  };
  const getNodeSibling = (offset: number): Node | null => {
    const currentParent = context.nodeParents.get(nodeId) ?? null;
    if (currentParent === null) return null;
    const siblings = context.nodeChildren.get(getNodeId(currentParent));
    if (siblings === undefined) return null;
    const index = siblings.indexOf(typedNode);
    if (index < 0) return null;
    return siblings[index + offset] ?? null;
  };
  defineReadOnlyGetters(node, {
    ownerDocument: () => (nodeType === 9 ? null : context.documentObject),
    isConnected: isNodeConnected,
    parentNode: () => context.nodeParents.get(nodeId) ?? null,
    parentElement: () => {
      const parent = context.nodeParents.get(nodeId) ?? null;
      return parent !== null && parent.nodeType === 1 ? parent : null;
    },
    childNodes: () => internalChildren.slice(),
    children: () => internalChildren.filter((entry) => entry.nodeType === 1),
    firstChild: () => internalChildren[0] ?? null,
    lastChild: () => internalChildren.at(-1) ?? null,
    previousSibling: () => getNodeSibling(-1),
    nextSibling: () => getNodeSibling(1),
    classList: () => createClassList(windowId, nodeId),
    style: () => styleObject,
  });
  attachCharacterDataAccessors(node, context, nodeId, nodeType);
  Object.defineProperty(node, "textContent", {
    get: (): string | null => {
      if (nodeType === 3 || nodeType === 8) {
        const nodeValue: unknown = Reflect.get(node, "nodeValue");
        return typeof nodeValue === "string" ? nodeValue : null;
      }
      return windowChannel.call<{ readonly text: string }>("get_text_content", {
        windowId,
        nodeId,
      }).text;
    },
    set: (next: string | null): void => {
      const value = next ?? "";
      if (nodeType === 3 || nodeType === 8) context.characterData.set(nodeId, value);
      else clearInternalChildren(context, internalChildren);
      windowChannel.call("set_text_content", { windowId, nodeId, text: value });
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(node, "innerHTML", {
    get: (): string =>
      windowChannel.call<{ readonly html: string }>("get_inner_html", { windowId, nodeId }).html,
    set: (html: string): void => {
      setNodeInnerHTML(context, nodeId, nodeName, internalChildren, html);
    },
    enumerable: true,
    configurable: true,
  });
}

export function wrapNode(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers wrapped Node in context.nodeRegistry and nodeChildren in place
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
  let typedNode: Node | null = null;
  const getNode = (): Node => {
    if (typedNode === null) throw new WindowError("DOM node is not initialized");
    return typedNode;
  };
  const eventTargetMethods: Pick<
    EventTarget,
    "addEventListener" | "removeEventListener" | "dispatchEvent"
  > = {
    addEventListener: (type, listener, options): void => {
      addNodeEventListener(context, nodeId, type, listener, options);
    },
    removeEventListener: (type, listener, options): void => {
      removeNodeEventListener(context, nodeId, type, listener, options);
    },
    dispatchEvent: (event): boolean => dispatchWithPhases(context, nodeId, getNode(), event),
  };
  const node: Record<string, unknown> = {
    nodeType,
    nodeName,
    tagName: nodeName,
    namespaceURI,
    ...eventTargetMethods,
    ...createNodeMutationMethods(context, nodeId, internalChildren, getNode),
    ...createNodeElementMethods(context, nodeId, nodeName, namespaceURI, getNode),
  };

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- node record is augmented in place to implement the DOM Node contract
  typedNode = node as unknown as Node;
  registerNodeIdentity(typedNode, nodeId, context.windowId);
  attachNodeAccessors(node, context, nodeId, nodeType, nodeName, internalChildren);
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
