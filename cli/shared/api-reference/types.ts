import type { ReleaseStage } from "ttunlov:toolchain/symbols";

import type { TableOfContentsItem } from "../../components/ui/TableOfContents.svelte";

export interface SidebarNavigationLink {
  readonly href: string;
  readonly label: string;
}

export interface SidebarNavigationSubgroup {
  readonly links: readonly SidebarNavigationLink[];
  readonly title: string;
}

export interface SidebarNavigationSection {
  readonly links: readonly SidebarNavigationLink[];
  readonly subgroups?: readonly SidebarNavigationSubgroup[] | undefined;
  readonly title?: string | undefined;
}

export interface RenderedIndexModule {
  readonly href: string;
  readonly path: string;
  readonly summaryHTML: string;
  readonly supports?: readonly string[] | undefined;
}

export interface RenderedIndexSection {
  readonly anchor: string;
  readonly modules: readonly RenderedIndexModule[];
  readonly title: string;
}

export interface RenderedIndexPage {
  readonly sections: readonly RenderedIndexSection[];
  readonly tocItems: readonly TableOfContentsItem[];
}

export interface RenderedSymbolParameter {
  readonly descriptionHTML: string;
  readonly isOptional?: boolean | undefined;
  readonly isRest?: boolean | undefined;
  readonly name: string;
  readonly typeHTML: string;
}

export interface RenderedSymbolTypeParameter {
  readonly descriptionHTML: string;
  readonly name: string;
}

export interface RenderedSymbolMember {
  readonly defaultHTML: string;
  readonly deprecatedHTML: string;
  readonly isBindable: boolean;
  readonly isDeprecated: boolean;
  readonly returnsHTML: string;
  readonly signatureHTML: string;
  readonly summaryHTML: string;
  readonly supports?: readonly string[] | undefined;
  readonly throwsHTML: readonly string[];
}

export interface RenderedMemberGroup {
  readonly heading: string;
  readonly members: readonly RenderedSymbolMember[];
}

export type RenderedSymbolExample =
  | { readonly html: string; readonly kind: "markdown" }
  | { readonly highlightedHTML: string; readonly kind: "code"; readonly language: string };

export interface RenderedSymbol {
  readonly anchor: string;
  readonly defaultHTML: string;
  readonly deprecatedHTML: string;
  readonly examples: readonly RenderedSymbolExample[];
  readonly isDeprecated: boolean;
  readonly memberGroups: readonly RenderedMemberGroup[];
  readonly name: string;
  readonly parameters: readonly RenderedSymbolParameter[];
  readonly releaseStage?: ReleaseStage | undefined;
  readonly remarksHTML: string;
  readonly returnsHTML: string;
  readonly seeHTML: readonly string[];
  readonly signatureHTML: string;
  readonly since?: string | undefined;
  readonly sourceLocation: string;
  readonly summaryHTML: string;
  readonly supports?: readonly string[] | undefined;
  readonly throwsHTML: readonly string[];
  readonly typeParameters: readonly RenderedSymbolTypeParameter[];
}

export interface RenderedSymbolGroup {
  readonly anchor: string;
  readonly heading: string;
  readonly symbols: readonly RenderedSymbol[];
}

export interface RenderedModulePage {
  readonly deprecatedHTML: string;
  readonly examples: readonly RenderedSymbolExample[];
  readonly isDeprecated: boolean;
  readonly path: string;
  readonly releaseStage?: ReleaseStage | undefined;
  readonly remarksHTML: string;
  readonly seeHTML: readonly string[];
  readonly since?: string | undefined;
  readonly sourceFile?: string | undefined;
  readonly summaryHTML: string;
  readonly supports?: readonly string[] | undefined;
  readonly symbolGroups: readonly RenderedSymbolGroup[];
  readonly tocItems: readonly TableOfContentsItem[];
}
