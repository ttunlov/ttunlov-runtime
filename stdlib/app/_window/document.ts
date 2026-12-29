/**
 * Document factory methods and initialization for isolated per-window Document trees.
 *
 * @module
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
import { getNodeId, getNodeWindowId, XHTML_NAMESPACE } from "ttunlov:app/_window/types";

function createDocumentNodeByRPC(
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
  context: WindowRuntimeContext,
  tagName: string,
  namespaceURI: string | null,
  includeNamespaceInPayload: boolean,
): Element {
  const payload: Record<string, unknown> = includeNamespaceInPayload
    ? { windowId: context.windowId, tagName, namespace: namespaceURI ?? "" }
    : { windowId: context.windowId, tagName };
  const res = windowChannel.call<NodeDescriptor>("create_element", payload);
  return wrapNodeFromDescriptor(context, res, tagName, namespaceURI) as unknown as Element;
}

function importForeignNode(context: WindowRuntimeContext, sourceNode: Node, deep: boolean): Node {
  const targetDocument = context.documentObject as Document;
  if (sourceNode.nodeType === 3) {
    return targetDocument.createTextNode(
      (sourceNode as { readonly nodeValue?: string | null }).nodeValue ?? "",
    );
  }
  if (sourceNode.nodeType === 8) {
    return targetDocument.createComment(
      (sourceNode as { readonly nodeValue?: string | null }).nodeValue ?? "",
    );
  }
  if (sourceNode.nodeType === 11) {
    const fragment = targetDocument.createDocumentFragment();
    if (deep) {
      for (const child of Array.from(sourceNode.childNodes)) {
        fragment.append(importForeignNode(context, child, true));
      }
    }
    return fragment;
  }
  const sourceElement = sourceNode as unknown as Element;
  const tagName = sourceElement.nodeName.toLowerCase();
  const created =
    sourceElement.namespaceURI !== null && sourceElement.namespaceURI !== XHTML_NAMESPACE
      ? targetDocument.createElementNS(sourceElement.namespaceURI, tagName)
      : targetDocument.createElement(tagName);
  if (deep) {
    const html = sourceElement.innerHTML;
    if (html.length > 0) created.innerHTML = html;
  }
  return created;
}

function createDocumentFactoryMethods(
  context: WindowRuntimeContext,
): Readonly<Record<string, unknown>> {
  const windowId = context.windowId;
  return {
    createElement: (tagName: string): HTMLElement =>
      createDocumentElement(context, tagName, XHTML_NAMESPACE, false) as unknown as HTMLElement,
    createElementNS: (namespaceURI: string | null, qualifiedName: string): Element =>
      createDocumentElement(context, qualifiedName, namespaceURI, true),
    createTextNode: (data: string): Text =>
      createDocumentNodeByRPC(
        context,
        "create_text_node",
        { windowId, data },
        3,
        "#text",
        data,
      ) as unknown as Text,
    createComment: (data: string): Comment =>
      createDocumentNodeByRPC(
        context,
        "create_comment",
        { windowId, data },
        8,
        "#comment",
        data,
      ) as unknown as Comment,
    createDocumentFragment: (): DocumentFragment =>
      createDocumentNodeByRPC(
        context,
        "create_document_fragment",
        { windowId },
        11,
        "#document-fragment",
      ) as unknown as DocumentFragment,
    importNode(node: Node, deep?: boolean): Node {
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
        (node as unknown as Element).namespaceURI ?? null,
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
        : (lookupElementById(context, res.nodeId) as unknown as HTMLElement);
    },
  };
}

function createWindowDocument(
  context: WindowRuntimeContext,
  documentNode: Node,
  documentElement: HTMLElement,
  headElement: HTMLElement,
  bodyElement: HTMLElement,
): Document {
  const windowId = context.windowId;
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
        windowChannel.call<unknown>("set_title", { windowId, title: next });
      },
    },
  });
  return documentNode as unknown as Document;
}

export function initializeWindowDocument(
  context: WindowRuntimeContext,
  snapshot: WindowSnapshot,
): { readonly documentObject: Document; readonly bodyElement: HTMLElement } {
  const documentElement = wrapNode(
    context,
    snapshot.documentElementNodeId,
    1,
    "HTML",
    XHTML_NAMESPACE,
  ) as unknown as HTMLElement;
  const headElement = wrapNode(
    context,
    snapshot.headNodeId,
    1,
    "HEAD",
    XHTML_NAMESPACE,
  ) as unknown as HTMLElement;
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
  const documentObject = createWindowDocument(
    context,
    documentNode,
    documentElement,
    headElement,
    bodyElement,
  );
  context.documentObject = documentObject;
  return { documentObject, bodyElement };
}
