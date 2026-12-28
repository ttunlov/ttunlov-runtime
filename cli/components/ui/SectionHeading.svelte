<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    readonly id: string;
    readonly children: Snippet;
  }

  const { id, children }: Props = $props();
</script>

<h2 {id} class="section-heading">{@render children()}</h2>

<style>
  .section-heading {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-semibold);
    padding-bottom: var(--space-2);
    border-bottom: var(--border-width-thin) solid var(--color-border);
    margin: var(--space-10) 0 0;
  }
</style>
