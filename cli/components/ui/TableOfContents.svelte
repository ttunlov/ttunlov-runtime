<script module lang="ts">
  export interface TableOfContentsItem {
    readonly label: string;
    readonly href: string;
    readonly isCode?: boolean | undefined;
    readonly children?: readonly TableOfContentsItem[] | undefined;
  }
</script>

<script lang="ts">
  interface Props {
    readonly title?: string | undefined;
    readonly items: readonly TableOfContentsItem[];
  }

  const { title = "Table of Contents", items }: Props = $props();
</script>

<nav class="toc" aria-label={title}>
  <h2>{title}</h2>
  <ul>
    {#each items as item (item.href)}
      <li>
        <a href={item.href}>
          {#if item.isCode === true}
            <code>{item.label}</code>
          {:else}
            {item.label}
          {/if}
        </a>
        {#if item.children !== undefined && item.children.length > 0}
          <ul>
            {#each item.children as child (child.href)}
              <li>
                <a href={child.href}>
                  {#if child.isCode === true}
                    <code>{child.label}</code>
                  {:else}
                    {child.label}
                  {/if}
                </a>
              </li>
            {/each}
          </ul>
        {/if}
      </li>
    {/each}
  </ul>
</nav>

<style>
  .toc {
    background: var(--color-background);
    border: var(--border-width-thin) solid var(--color-border);
    padding: var(--space-4) var(--space-5);
    margin: var(--space-4) 0 var(--space-6);
  }

  .toc h2 {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
    letter-spacing: var(--tracking-wide);
    color: var(--color-text-muted);
    margin: 0 0 var(--space-2);
    padding-bottom: var(--space-1);
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .toc ul {
    list-style: none;
    margin: var(--space-1) 0;
    padding-left: var(--space-3);
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
  }

  .toc > ul {
    margin: 0;
    padding-left: 0;
  }

  .toc a {
    display: block;
    padding: var(--space-half) 0;
    color: var(--color-accent);
    text-decoration: none;
    overflow-wrap: anywhere;
  }

  .toc a:hover {
    text-decoration: underline;
    text-underline-offset: 2px;
    text-decoration-thickness: var(--border-width-thin);
  }

  .toc code {
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }
</style>
