<script lang="ts">
  import { getRouteContext } from "ttunlov:webapp/svelte";

  import { API_REFERENCE_RPC } from "../shared/api-reference/rpc.ts";
  import ApiReferenceSymbol from "./ApiReferenceSymbol.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SectionHeading from "./ui/SectionHeading.svelte";
  import TableOfContents from "./ui/TableOfContents.svelte";

  const route = getRouteContext<"/:modulePath(.+).html">();
  const moduleSlug = $derived(route.parameters.modulePath);
  const modulePage = $derived(await API_REFERENCE_RPC.getModulePage(moduleSlug));
</script>

<svelte:head>
  <title>
    {modulePage !== undefined ? `${modulePage.path} — API Reference` : "Not Found — API Reference"}
  </title>
</svelte:head>

{#snippet moduleTOC()}
  {#if modulePage !== undefined}
    <TableOfContents items={modulePage.tocItems} />
  {/if}
{/snippet}

<main class="content">
  {#if modulePage === undefined}
    <h1>Module not found</h1>
    <p>No module documentation exists for <code>{moduleSlug}</code>.</p>
  {:else}
    <div class="module-header">
      <h1><code>{modulePage.path}</code></h1>
      {#if modulePage.supports !== undefined && modulePage.supports.length > 0}
        <span class="meta-sep" aria-hidden="true">|</span>
        <span class="meta-tokens">{modulePage.supports.join(" · ")}</span>
      {/if}
    </div>

    {#if modulePage.summaryHTML.length > 0}
      <MarkdownProse html={modulePage.summaryHTML} />
    {/if}

    {#if modulePage.symbolGroups.length === 0}
      <p><em>No exported symbols.</em></p>
    {:else}
      <div class="toc-inline">
        {@render moduleTOC()}
      </div>

      {#each modulePage.symbolGroups as group (group.anchor)}
        <SectionHeading id={group.anchor}>{group.heading}</SectionHeading>
        {#each group.symbols as symbol (symbol.anchor)}
          <ApiReferenceSymbol {symbol} />
        {/each}
      {/each}
    {/if}
  {/if}
</main>

{#if modulePage !== undefined && modulePage.symbolGroups.length > 0}
  <aside class="toc-sidebar">
    {@render moduleTOC()}
  </aside>
{/if}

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
