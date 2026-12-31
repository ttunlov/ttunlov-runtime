import { getContext, setContext } from "svelte";

import type { ModuleSymbols } from "ttunlov:toolchain/symbols";

import type { ModuleSection } from "./grouping.ts";

export interface ApiReferenceContext {
  readonly modulesByPathname: ReadonlyMap<string, ModuleSymbols>;
  readonly sections: readonly ModuleSection[];
}

export const API_REFERENCE_CONTEXT_KEY: unique symbol = Symbol("ttunlov.cli.apiReferenceContext");

export function setApiReferenceContext(context: ApiReferenceContext): void {
  setContext(API_REFERENCE_CONTEXT_KEY, context);
}

export function getApiReferenceContext(): ApiReferenceContext {
  const current = getContext<ApiReferenceContext | undefined>(API_REFERENCE_CONTEXT_KEY);
  if (current === undefined) {
    throw new Error("ApiReferenceContext is not set in Svelte component context");
  }
  return current;
}
