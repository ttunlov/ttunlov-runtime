<script lang="ts">
  import { API_REFERENCE_RPC } from "../shared/api-reference/rpc.ts";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SectionHeading from "./ui/SectionHeading.svelte";
  import TableOfContents from "./ui/TableOfContents.svelte";

  // Await getSearchIndex() in its own turn (not batched with getIndexPage()) so
  // exportMPAWebApp() emits a standalone `/__ttunlov_rpc/<hash>.json` payload
  // that DocsShell can lazy-fetch from any module page.
  const indexPage = await API_REFERENCE_RPC.getIndexPage();
  await API_REFERENCE_RPC.getSearchIndex();
</script>

<svelte:head>
  <title>API Reference</title>
</svelte:head>

{#snippet indexTOC()}
  <TableOfContents items={indexPage.tocItems} />
{/snippet}

<main class="content">
  <h1>API Reference</h1>
  {#if indexPage.sections.length === 0}
    <p>No exported symbols were found.</p>
  {:else}
    <div class="toc-inline">
      {@render indexTOC()}
    </div>
    {#each indexPage.sections as section (section.anchor)}
      <SectionHeading id={section.anchor}>{section.title}</SectionHeading>
      <ul class="module-list">
        {#each section.modules as moduleDoc (moduleDoc.path)}
          <li class="module-list-item">
            <div class="module-list-header">
              <a class="module-list-link" href={`./${moduleDoc.href}`}>
                {moduleDoc.path}
              </a>
              {#if moduleDoc.supports !== undefined && moduleDoc.supports.length > 0}
                <span class="meta-sep" aria-hidden="true">|</span>
                <span class="meta-tokens">{moduleDoc.supports.join(" · ")}</span>
              {/if}
            </div>
            {#if moduleDoc.summaryHTML.length > 0}
              <MarkdownProse html={moduleDoc.summaryHTML} className="module-list-summary" />
            {/if}
          </li>
        {/each}
      </ul>
    {/each}
  {/if}
</main>

{#if indexPage.sections.length > 0}
  <aside class="toc-sidebar">
    {@render indexTOC()}
  </aside>
{/if}

<style>
  .module-list {
    list-style: none;
    padding: 0;
    margin: 0 0 var(--space-6);
  }

  .module-list-item {
    padding: var(--space-3) 0;
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .module-list-item:last-child {
    border-bottom: none;
  }

  .module-list-header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    margin-bottom: var(--space-1);
  }

  .module-list-header:last-child {
    margin-bottom: 0;
  }

  .module-list-link {
    font-family: var(--font-mono);
    font-size: var(--text-base);
    font-weight: var(--font-weight-bold);
    color: var(--color-accent);
    text-decoration: none;
  }

  .module-list-link:hover {
    text-decoration: underline;
    text-underline-offset: 0.2em;
    text-decoration-thickness: var(--border-width-thin);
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
    color: var(--color-text-muted);
  }

  .module-list-item :global(.module-list-summary) {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
  }

  .module-list-item :global(.module-list-summary p) {
    margin: 0;
  }
</style>
