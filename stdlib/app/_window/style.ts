/**
 * CSSStyleDeclaration and DOMTokenList proxies backed by the native window host channel.
 *
 * @module ttunlov:app/_window/style
 * @internal
 */
import { windowChannel } from "ttunlov:app/_window/bridge";
import { toCamelCase, toKebabCase } from "ttunlov:text/case";

function toCamelPropertyName(cssName: string): string {
  return cssName.startsWith("--") ? cssName : toCamelCase(cssName);
}

function toKebabPropertyName(jsName: string): string {
  return jsName.startsWith("--") ? jsName : toKebabCase(jsName);
}

function readStyleDeclarationMap(
  windowId: string,
  nodeId: number,
  readOnly: boolean,
): Readonly<Record<string, string>> {
  if (readOnly) {
    return windowChannel.call<{ readonly properties: Readonly<Record<string, string>> }>(
      "get_computed_style",
      {
        windowId,
        nodeId,
      },
    ).properties;
  }
  const res = windowChannel.call<{
    readonly declarations: readonly { readonly name: string; readonly value: string }[];
  }>("get_inline_style", { windowId, nodeId });
  const map: Record<string, string> = {};
  for (const entry of res.declarations) {
    map[entry.name] = entry.value;
  }
  return map;
}

function setInlineStyleProperty(
  windowId: string,
  nodeId: number,
  property: string,
  value: string,
  priority = "",
): void {
  windowChannel.call("set_inline_style", { windowId, nodeId, property, value, priority });
}

function applyInlineCSSText(windowId: string, nodeId: number, rawText: string): void {
  const existing = readStyleDeclarationMap(windowId, nodeId, false);
  for (const property of Object.keys(existing)) {
    windowChannel.call("remove_inline_style", { windowId, nodeId, property });
  }
  for (const statement of rawText.split(";")) {
    const colonIndex = statement.indexOf(":");
    if (colonIndex > 0) {
      setInlineStyleProperty(
        windowId,
        nodeId,
        statement.slice(0, colonIndex).trim(),
        statement.slice(colonIndex + 1).trim(),
      );
    }
  }
}

export function makeStyleDeclaration(
  windowId: string,
  nodeId: number,
  readOnly: boolean,
): CSSStyleDeclaration {
  const readMap = (): Readonly<Record<string, string>> =>
    readStyleDeclarationMap(windowId, nodeId, readOnly);
  const base: Record<string, unknown> = {
    getPropertyValue(property: string): string {
      const map = readMap();
      return map[property.toLowerCase()] ?? map[property] ?? "";
    },
    setProperty(property: string, value: string | null, priority?: string): void {
      if (readOnly) return;
      if (value === null || value === "") {
        windowChannel.call("remove_inline_style", { windowId, nodeId, property });
        return;
      }
      setInlineStyleProperty(windowId, nodeId, property, value, priority ?? "");
    },
    removeProperty(property: string): string {
      if (readOnly) return "";
      const res = windowChannel.call<{ readonly previous: string | null }>("remove_inline_style", {
        windowId,
        nodeId,
        property,
      });
      return res.previous ?? "";
    },
    get length(): number {
      return Object.keys(readMap()).length;
    },
    get cssText(): string {
      const map = readMap();
      return Object.keys(map)
        .map((key) => key + ": " + (map[key] ?? ""))
        .join("; ");
    },
    set cssText(rawText: string) {
      if (!readOnly) applyInlineCSSText(windowId, nodeId, rawText);
    },
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Proxy implements dynamic CSSStyleDeclaration property access backed by host RPC
  return new Proxy(base, {
    get(target, property): unknown {
      if (typeof property !== "string") return undefined;
      if (property in target) return target[property];
      const map = readStyleDeclarationMap(windowId, nodeId, readOnly);
      return (
        map[property] ??
        map[toKebabPropertyName(property)] ??
        map[toCamelPropertyName(property)] ??
        ""
      );
    },
    set(target, property, value): boolean {
      if (typeof property !== "string") return true;
      if (property === "cssText") {
        target["cssText"] = value;
        return true;
      }
      if (!readOnly)
        setInlineStyleProperty(windowId, nodeId, toKebabPropertyName(property), String(value));
      return true;
    },
  }) as unknown as CSSStyleDeclaration;
}

function readClassTokens(windowId: string, nodeId: number): string[] {
  const res = windowChannel.call<{ readonly value: string | null }>("get_attribute", {
    windowId,
    nodeId,
    name: "class",
  });
  return res.value === null || res.value.trim().length === 0 ? [] : res.value.trim().split(/\s+/u);
}

function writeClassValue(windowId: string, nodeId: number, value: string): void {
  windowChannel.call("set_attribute", { windowId, nodeId, name: "class", value });
}

function toggleClassToken(
  windowId: string,
  nodeId: number,
  token: string,
  force?: boolean,
): boolean {
  const current = readClassTokens(windowId, nodeId);
  const index = current.indexOf(token);
  const shouldAdd = force ?? index < 0;
  if (shouldAdd && index < 0) {
    current.push(token);
    writeClassValue(windowId, nodeId, current.join(" "));
    return true;
  }
  if (!shouldAdd && index >= 0) {
    current.splice(index, 1);
    writeClassValue(windowId, nodeId, current.join(" "));
    return false;
  }
  return shouldAdd;
}

export function createClassList(windowId: string, nodeId: number): DOMTokenList {
  const read = (): string[] => readClassTokens(windowId, nodeId);
  const write = (tokens: readonly string[]): void => {
    writeClassValue(windowId, nodeId, tokens.join(" "));
  };
  return {
    get length(): number {
      return read().length;
    },
    get value(): string {
      return read().join(" ");
    },
    set value(next: string) {
      writeClassValue(windowId, nodeId, next);
    },
    add(...tokens: readonly string[]): void {
      const current = read();
      for (const token of tokens) {
        if (token.length > 0 && !current.includes(token)) {
          current.push(token);
        }
      }
      write(current);
    },
    remove(...tokens: readonly string[]): void {
      write(read().filter((entry) => !tokens.includes(entry)));
    },
    contains: (token: string): boolean => read().includes(token),
    item: (index: number): string | null => read()[index] ?? null,
    replace(token: string, newToken: string): boolean {
      const current = read();
      const index = current.indexOf(token);
      if (index < 0) return false;
      current[index] = newToken;
      write(current);
      return true;
    },
    toggle: (token: string, force?: boolean): boolean =>
      toggleClassToken(windowId, nodeId, token, force),
    toString: (): string => read().join(" "),
  };
}
