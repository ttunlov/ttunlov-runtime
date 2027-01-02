<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    readonly title: string;
    readonly items?: readonly string[] | undefined;
    readonly renderItem?: Snippet<[string, number]> | undefined;
    readonly children?: Snippet | undefined;
  }

  const { title, items, renderItem, children }: Props = $props();
</script>

<h4>{title}</h4>
{#if items !== undefined && renderItem !== undefined}
  <ul class="detail-list">
    {#each items as item, itemIndex (itemIndex)}
      <li class="detail-item">{@render renderItem(item, itemIndex)}</li>
    {/each}
  </ul>
{:else if children !== undefined}
  <div class="detail-body">{@render children()}</div>
{/if}

<style>
  .detail-body {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
    margin: var(--space-2) 0 var(--space-5);
    padding: var(--space-3) 0;
    border-top: var(--border-width-thin) solid var(--color-border);
  }

  .detail-body :global(p) {
    margin: 0 0 var(--space-2);
  }

  .detail-body :global(p:last-child) {
    margin-bottom: 0;
  }

  .detail-list {
    list-style: none;
    padding: 0;
    margin: var(--space-2) 0 var(--space-5);
    border-top: var(--border-width-thin) solid var(--color-border);
  }

  .detail-item {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
    padding: var(--space-3) 0;
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .detail-item:last-child {
    border-bottom: none;
  }

  .detail-item :global(p) {
    margin: 0 0 var(--space-2);
  }

  .detail-item :global(p:last-child) {
    margin-bottom: 0;
  }
</style>
