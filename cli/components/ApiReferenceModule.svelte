<script lang="ts">
  import type { ModuleSymbols } from "ttunlov:toolchain/symbols";

  import type { ModuleSection } from "../shared/api-reference-layout.ts";
  import {
    groupSymbolsByKind,
    stripRedundantModulePrefix,
    symbolAnchors,
  } from "../shared/api-reference-layout.ts";
  import ApiReferenceLayout from "./ApiReferenceLayout.svelte";
  import ApiReferenceSymbol from "./ApiReferenceSymbol.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SectionHeading from "./ui/SectionHeading.svelte";
  import type { TableOfContentsItem } from "./ui/TableOfContents.svelte";
  import TableOfContents from "./ui/TableOfContents.svelte";

  interface Props {
    readonly moduleDoc: ModuleSymbols;
    readonly sections: readonly ModuleSection[];
    readonly rootPrefix: string;
  }

  const { moduleDoc, sections, rootPrefix }: Props = $props();

  const anchors = $derived(symbolAnchors(moduleDoc.symbols));
  const groupedSymbols = $derived(groupSymbolsByKind(moduleDoc.symbols, anchors));
  const summaryMarkdown = $derived(
    moduleDoc.summary !== undefined && moduleDoc.summary.length > 0
      ? stripRedundantModulePrefix(moduleDoc.path, moduleDoc.summary)
      : "",
  );
  const tocItems = $derived<readonly TableOfContentsItem[]>(
    groupedSymbols.map((group) => ({
      label: group.heading,
      href: `#${group.anchor}`,
      children: group.symbols.map((item) => ({
        label: item.symbol.name,
        href: `#${item.anchor}`,
        isCode: true,
      })),
    })),
  );
</script>

{#snippet moduleTOC()}
  <TableOfContents items={tocItems} />
{/snippet}

<ApiReferenceLayout
  title={`${moduleDoc.path} — API Reference`}
  {rootPrefix}
  {sections}
  activeModulePath={moduleDoc.path}
  toc={groupedSymbols.length > 0 ? moduleTOC : undefined}
>
  <div class="module-header">
    <h1><code>{moduleDoc.path}</code></h1>
    {#if moduleDoc.supports !== undefined && moduleDoc.supports.length > 0}
      <span class="meta-sep" aria-hidden="true">|</span>
      <span class="meta-tokens">{moduleDoc.supports.join(" · ")}</span>
    {/if}
  </div>

  {#if summaryMarkdown.length > 0}
    <MarkdownProse content={summaryMarkdown} />
  {/if}

  {#if groupedSymbols.length === 0}
    <p><em>No exported symbols.</em></p>
  {:else}
    <div class="toc-inline">
      {@render moduleTOC()}
    </div>

    {#each groupedSymbols as group (group.anchor)}
      <SectionHeading id={group.anchor}>{group.heading}</SectionHeading>
      {#each group.symbols as item (item.anchor)}
        <ApiReferenceSymbol symbol={item.symbol} anchor={item.anchor} />
      {/each}
    {/each}
  {/if}
</ApiReferenceLayout>

<style>
  .module-header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    padding-bottom: var(--space-3);
    border-bottom: var(--border-width-thin) solid var(--color-border);
    margin-bottom: var(--space-4);
  }

  .module-header h1 {
    margin: 0;
  }

  .meta-sep {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-border-strong);
    user-select: none;
  }

  .meta-tokens {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text);
  }
</style>
