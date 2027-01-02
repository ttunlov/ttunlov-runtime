<script lang="ts">
  import { getRouteContext } from "ttunlov:webapp/svelte";

  import { API_REFERENCE_RPC } from "../shared/api-reference/rpc.ts";
  import ApiReferenceSymbol from "./ApiReferenceSymbol.svelte";
  import Callout from "./ui/Callout.svelte";
  import CodeBlock from "./ui/CodeBlock.svelte";
  import DetailSection from "./ui/DetailSection.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SectionHeading from "./ui/SectionHeading.svelte";
  import StatusChips from "./ui/StatusChips.svelte";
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

{#snippet markdownListItem(html: string)}
  <MarkdownProse {html} />
{/snippet}

<main class="content">
  {#if modulePage === undefined}
    <h1>Module not found</h1>
    <p>No module documentation exists for <code>{moduleSlug}</code>.</p>
  {:else}
    <header class="module-header">
      <div class="module-top">
        <h1>
          <code class={modulePage.isDeprecated ? "module-deprecated" : undefined}>
            {modulePage.path}
          </code>
        </h1>
        <StatusChips
          isDeprecated={modulePage.isDeprecated}
          releaseStage={modulePage.releaseStage}
          since={modulePage.since}
        />
      </div>
      {#if modulePage.sourceFile !== undefined || (modulePage.supports !== undefined && modulePage.supports.length > 0)}
        <div class="module-sub">
          {#if modulePage.sourceFile !== undefined}
            <span class="module-source">{modulePage.sourceFile}</span>
          {/if}
          {#if modulePage.supports !== undefined && modulePage.supports.length > 0}
            <span class="module-supports">supports: {modulePage.supports.join(" · ")}</span>
          {/if}
        </div>
      {/if}
    </header>

    {#if modulePage.isDeprecated}
      {#if modulePage.deprecatedHTML.length > 0}
        <Callout label="Deprecated">
          <MarkdownProse html={modulePage.deprecatedHTML} />
        </Callout>
      {:else}
        <Callout label="Deprecated" />
      {/if}
    {/if}

    {#if modulePage.summaryHTML.length > 0}
      <MarkdownProse html={modulePage.summaryHTML} />
    {/if}

    {#if modulePage.remarksHTML.length > 0}
      <DetailSection title="Remarks">
        <MarkdownProse html={modulePage.remarksHTML} />
      </DetailSection>
    {/if}

    {#each modulePage.examples as example, exampleIndex (exampleIndex)}
      <h4>Example</h4>
      {#if example.kind === "markdown"}
        <MarkdownProse html={example.html} />
      {:else}
        <CodeBlock highlightedHTML={example.highlightedHTML} language={example.language} />
      {/if}
    {/each}

    {#if modulePage.seeHTML.length > 0}
      <DetailSection title="See Also" items={modulePage.seeHTML} renderItem={markdownListItem} />
    {/if}

    {#if modulePage.symbolGroups.length === 0}
      <p class="empty-state"><em>No exported symbols.</em></p>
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
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: var(--space-1);
    justify-items: start;
    padding-bottom: var(--space-4);
    border-bottom: var(--border-width-thin) solid var(--color-border);
    margin-bottom: var(--space-5);
  }

  .empty-state {
    color: var(--color-text-muted);
    margin-top: var(--space-4);
  }

  .module-top,
  .module-sub {
    display: contents;
  }

  .module-top h1 {
    order: 1;
    margin: 0;
  }

  .module-deprecated {
    text-decoration: line-through;
    opacity: 0.72;
  }

  .module-source {
    order: 2;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }

  .module-header :global(.status-chips) {
    order: 3;
    margin-top: var(--space-1);
  }

  .module-supports {
    order: 4;
    margin-left: 0;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
  }

  @container content (min-width: 44rem) {
    .module-header {
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: var(--space-4);
      row-gap: var(--space-1);
      align-items: center;
    }

    .module-top h1 {
      grid-column: 1;
      grid-row: 1;
      order: 0;
    }

    .module-header :global(.status-chips) {
      grid-column: 2;
      grid-row: 1;
      justify-self: end;
      order: 0;
      margin-top: 0;
    }

    .module-source {
      grid-column: 1;
      grid-row: 2;
      align-self: baseline;
      order: 0;
    }

    .module-supports {
      grid-column: 2;
      grid-row: 2;
      justify-self: end;
      align-self: baseline;
      order: 0;
    }
  }
</style>
