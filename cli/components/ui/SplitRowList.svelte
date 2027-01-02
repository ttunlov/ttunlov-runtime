<script lang="ts" generics="RowType">
  import type { Snippet } from "svelte";

  interface Props {
    readonly rows: readonly RowType[];
    readonly getKey: (row: RowType, index: number) => string;
    readonly leading: Snippet<[RowType]>;
    readonly trailing: Snippet<[RowType]>;
  }

  const { rows, getKey, leading, trailing }: Props = $props();
</script>

<ul class="param-list">
  {#each rows as row, rowIndex (getKey(row, rowIndex))}
    <li class="param-item">
      <span class="param-sig">{@render leading(row)}</span>
      <div class="param-desc">{@render trailing(row)}</div>
    </li>
  {/each}
</ul>

<style>
  .param-list {
    list-style: none;
    padding: 0;
    margin: var(--space-2) 0 var(--space-5);
    border-top: var(--border-width-thin) solid var(--color-border);
  }

  .param-item {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-3) 0;
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .param-item:last-child {
    border-bottom: none;
  }

  .param-sig {
    font-size: var(--text-sm);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .param-desc {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
    min-width: 0;
  }

  .param-desc :global(p) {
    margin: 0 0 var(--space-2);
  }

  .param-desc :global(p:last-child) {
    margin-bottom: 0;
  }

  @media (min-width: 640px) {
    .param-item {
      flex-direction: row;
      align-items: baseline;
      justify-content: space-between;
      gap: var(--space-5);
    }

    .param-sig {
      max-width: 55%;
    }

    .param-desc {
      flex: 1 1 18rem;
      margin-left: auto;
      text-align: right;
    }
  }
</style>
