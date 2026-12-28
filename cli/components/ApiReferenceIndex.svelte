<script lang="ts">
  import type { ModuleSection } from "../shared/api-reference-layout.ts";
  import {
    firstParagraphSummary,
    moduleOutputRelativePath,
  } from "../shared/api-reference-layout.ts";
  import ApiReferenceLayout from "./ApiReferenceLayout.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SectionHeading from "./ui/SectionHeading.svelte";
  import type { TableOfContentsItem } from "./ui/TableOfContents.svelte";
  import TableOfContents from "./ui/TableOfContents.svelte";

  interface Props {
    readonly sections: readonly ModuleSection[];
  }

  const { sections }: Props = $props();

  const tocItems = $derived<readonly TableOfContentsItem[]>(
    sections.map((section) => ({
      label: section.title,
      href: `#${section.anchor}`,
    })),
  );
</script>

{#snippet indexTOC()}
  <TableOfContents items={tocItems} />
{/snippet}

<ApiReferenceLayout
  title="API Reference"
  rootPrefix="./"
  {sections}
  toc={sections.length > 0 ? indexTOC : undefined}
>
  <h1>API Reference</h1>
  {#if sections.length === 0}
    <p>No exported symbols were found.</p>
  {:else}
    <div class="toc-inline">
      {@render indexTOC()}
    </div>
    {#each sections as section (section.anchor)}
      <SectionHeading id={section.anchor}>{section.title}</SectionHeading>
      <ul class="module-list">
        {#each section.modules as moduleDoc (moduleDoc.path)}
          <li class="module-list-item">
            <div class="module-list-header">
              <a
                class="module-list-link"
                href={`./${moduleOutputRelativePath(moduleDoc.path, "html")}`}
              >
                {moduleDoc.path}
              </a>
              {#if moduleDoc.supports !== undefined && moduleDoc.supports.length > 0}
                <span class="meta-sep" aria-hidden="true">|</span>
                <span class="meta-tokens">{moduleDoc.supports.join(" · ")}</span>
              {/if}
            </div>
            <MarkdownProse
              content={firstParagraphSummary(moduleDoc.path, moduleDoc.summary)}
              className="module-list-summary"
            />
          </li>
        {/each}
      </ul>
    {/each}
  {/if}
</ApiReferenceLayout>

<style>
  .module-list {
    list-style: none;
    padding: 0;
    margin: 0 0 var(--space-6);
  }

  .module-list-item {
    padding: var(--space-4) 0;
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .module-list-header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    margin-bottom: var(--space-1);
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
    color: var(--color-text);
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
