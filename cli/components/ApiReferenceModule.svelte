<script lang="ts">
  import { NotFoundError } from "ttunlov:net/http";
  import { getRequestContext } from "ttunlov:webapp/request";

  import { getApiReferenceContext } from "../shared/api-reference/context.ts";
  import {
    buildModuleTableOfContents,
    groupSymbolsByKind,
    rootRelativePrefix,
    stripRedundantModulePrefix,
    symbolAnchors,
  } from "../shared/api-reference/grouping.ts";
  import ApiReferenceLayout from "./ApiReferenceLayout.svelte";
  import ApiReferenceSymbol from "./ApiReferenceSymbol.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SectionHeading from "./ui/SectionHeading.svelte";
  import TableOfContents from "./ui/TableOfContents.svelte";

  const { url } = getRequestContext();
  const { modulesByPathname } = getApiReferenceContext();
  const moduleDoc = modulesByPathname.get(url.pathname);
  if (moduleDoc === undefined) {
    throw new NotFoundError(`Module documentation not found for ${url.pathname}`);
  }
  const rootPrefix = rootRelativePrefix(url.pathname.slice(1));

  const anchors = $derived(symbolAnchors(moduleDoc.symbols));
  const groupedSymbols = $derived(groupSymbolsByKind(moduleDoc.symbols, anchors));
  const summaryMarkdown = $derived(
    moduleDoc.summary !== undefined && moduleDoc.summary.length > 0
      ? stripRedundantModulePrefix(moduleDoc.path, moduleDoc.summary)
      : "",
  );
  const tocItems = $derived(buildModuleTableOfContents(groupedSymbols));
</script>

{#snippet moduleTOC()}
  <TableOfContents items={tocItems} />
{/snippet}

<ApiReferenceLayout
  title={`${moduleDoc.path} — API Reference`}
  {rootPrefix}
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
