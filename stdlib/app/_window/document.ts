/**
 * Document factory methods and initialization for isolated per-window Document trees.
 *
 * @module ttunlov:app/_window/document
 * @internal
 */
import type {
  NodeDescriptor,
  Window,
  WindowRuntimeContext,
  WindowSnapshot,
} from "ttunlov:app/_window/types";
import { windowChannel } from "ttunlov:app/_window/bridge";
import {
  cloneTemplateContentInto,
  lookupElementById,
  wrapNode,
  wrapNodeFromDescriptor,
} from "ttunlov:app/_window/dom-nodes";
import {
  getNodeId,
  getNodeWindowId,
  WindowError,
  XHTML_NAMESPACE,
} from "ttunlov:app/_window/types";

interface ForeignSourceNode {
  readonly childNodes: readonly ForeignSourceNode[];
  readonly innerHTML?: string;
  readonly namespaceURI?: string | null;
  readonly nodeName: string;
  readonly nodeType: number;
  readonly nodeValue?: string | null;
}

function createDocumentNodeByRPC(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers created DOM node and character data in context in place
  context: WindowRuntimeContext,
  operation: string,
  payload: Readonly<Record<string, unknown>>,
  nodeType: number,
  nodeName: string,
  characterData?: string,
): Node {
  const res = windowChannel.call<{ readonly nodeId: number }>(operation, payload);
  if (characterData !== undefined) {
    context.characterData.set(res.nodeId, characterData);
  }
  return wrapNode(context, res.nodeId, nodeType, nodeName, null);
}

function createDocumentElement(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- registers created DOM element in context in place
  context: WindowRuntimeContext,
  tagName: string,
  namespaceURI: string | null,
  includeNamespaceInPayload: boolean,
): Element {
  const payload: Record<string, unknown> = includeNamespaceInPayload
    ? { windowId: context.windowId, tagName, namespace: namespaceURI ?? "" }
    : { windowId: context.windowId, tagName };
  const res = windowChannel.call<NodeDescriptor>("create_element", payload);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps element descriptor into structural Element object
  return wrapNodeFromDescriptor(context, res, tagName, namespaceURI) as unknown as Element;
}

function importForeignNode(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- creates imported DOM nodes in context.documentObject
  context: WindowRuntimeContext,
  sourceNode: ForeignSourceNode,
  deep: boolean,
): Node {
  const targetDocument = context.documentObject;
  if (targetDocument === null) {
    throw new WindowError("Window document is not initialized");
  }
  if (sourceNode.nodeType === 3) {
    return targetDocument.createTextNode(sourceNode.nodeValue ?? "");
  }
  if (sourceNode.nodeType === 8) {
    return targetDocument.createComment(sourceNode.nodeValue ?? "");
  }
  if (sourceNode.nodeType === 11) {
    const fragment = targetDocument.createDocumentFragment();
    if (deep) {
      for (const child of sourceNode.childNodes) {
        fragment.append(importForeignNode(context, child, true));
      }
    }
    return fragment;
  }
  const tagName = sourceNode.nodeName.toLowerCase();
  const created =
    sourceNode.namespaceURI !== undefined &&
    sourceNode.namespaceURI !== null &&
    sourceNode.namespaceURI !== XHTML_NAMESPACE
      ? targetDocument.createElementNS(sourceNode.namespaceURI, tagName)
      : targetDocument.createElement(tagName);
  if (deep) {
    const html = sourceNode.innerHTML ?? "";
    if (html.length > 0) created.innerHTML = html;
  }
  return created;
}

function createDocumentFactoryMethods(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- factory closures register created nodes and clone templates in context
  context: WindowRuntimeContext,
): Readonly<Record<string, unknown>> {
  const windowId = context.windowId;
  return {
    createElement: (tagName: string): HTMLElement =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps created element into structural HTMLElement object
      createDocumentElement(context, tagName, XHTML_NAMESPACE, false) as unknown as HTMLElement,
    createElementNS: (namespaceURI: string | null, qualifiedName: string): Element =>
      createDocumentElement(context, qualifiedName, namespaceURI, true),
    createTextNode: (data: string): Text =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps text node into structural Text object
      createDocumentNodeByRPC(
        context,
        "create_text_node",
        { windowId, data },
        3,
        "#text",
        data,
      ) as unknown as Text,
    createComment: (data: string): Comment =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps comment node into structural Comment object
      createDocumentNodeByRPC(
        context,
        "create_comment",
        { windowId, data },
        8,
        "#comment",
        data,
      ) as unknown as Comment,
    createDocumentFragment: (): DocumentFragment =>
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps fragment node into structural DocumentFragment object
      createDocumentNodeByRPC(
        context,
        "create_document_fragment",
        { windowId },
        11,
        "#document-fragment",
      ) as unknown as DocumentFragment,
    importNode(node: ForeignSourceNode, deep?: boolean): Node {
      const subtree = deep === true;
      if (getNodeWindowId(node) !== windowId) {
        return importForeignNode(context, node, subtree);
      }
      const sourceNodeId = getNodeId(node);
      const res = windowChannel.call<NodeDescriptor>("import_node", {
        windowId,
        nodeId: sourceNodeId,
        subtree,
      });
      const imported = wrapNodeFromDescriptor(
        context,
        res,
        node.nodeName,
        node.namespaceURI ?? null,
      );
      if (subtree && node.nodeName === "TEMPLATE") {
        cloneTemplateContentInto(context, sourceNodeId, imported);
      }
      return imported;
    },
    getElementById(elementId: string): HTMLElement | null {
      const res = windowChannel.call<{ readonly nodeId: number | null }>("get_element_by_id", {
        windowId,
        id: elementId,
      });
      return res.nodeId === null
        ? null
        : // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge looks up element nodeId as structural HTMLElement
          (lookupElementById(context, res.nodeId) as unknown as HTMLElement);
    },
  };
}

export function initializeWindowDocument(
  // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- initializes window document, body, and node parent map in place
  context: WindowRuntimeContext,
  snapshot: WindowSnapshot,
): { readonly documentObject: Document; readonly bodyElement: HTMLElement } {
  const windowId = context.windowId;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps root HTML node into structural HTMLElement
  const documentElement = wrapNode(
    context,
    snapshot.documentElementNodeId,
    1,
    "HTML",
    XHTML_NAMESPACE,
  ) as unknown as HTMLElement;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps HEAD node into structural HTMLElement
  const headElement = wrapNode(
    context,
    snapshot.headNodeId,
    1,
    "HEAD",
    XHTML_NAMESPACE,
  ) as unknown as HTMLElement;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge wraps BODY node into structural HTMLElement
  const bodyElement = wrapNode(
    context,
    snapshot.bodyNodeId,
    1,
    "BODY",
    XHTML_NAMESPACE,
  ) as unknown as HTMLElement;
  const documentNode = wrapNode(context, snapshot.documentNodeId, 9, "#document", null);
  context.nodeParents.set(snapshot.documentElementNodeId, documentNode);
  context.nodeParents.set(snapshot.headNodeId, documentElement);
  context.nodeParents.set(snapshot.bodyNodeId, documentElement);
  context.bodyElement = bodyElement;

  Object.assign(documentNode, {
    documentElement,
    head: headElement,
    body: bodyElement,
    activeElement: null as Element | null,
    adoptedStyleSheets: context.adoptedStyleSheets,
    ...createDocumentFactoryMethods(context),
  });
  Object.defineProperties(documentNode, {
    defaultView: {
      configurable: true,
      enumerable: true,
      get(): Window | null {
        return context.windowObject;
      },
    },
    title: {
      configurable: true,
      enumerable: true,
      get(): string {
        return context.windowState.title;
      },
      set(next: string) {
        context.windowState.title = next;
        windowChannel.call("set_title", { windowId, title: next });
      },
    },
  });
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- native window DOM bridge augments wrapped #document node into structural Document
  const documentObject = documentNode as unknown as Document;
  context.documentObject = documentObject;
  return { documentObject, bodyElement };
}
