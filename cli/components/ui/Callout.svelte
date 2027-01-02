<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    readonly label: string;
    readonly tone?: "warning" | undefined;
    readonly children?: Snippet | undefined;
  }

  const { label, tone = "warning", children }: Props = $props();
</script>

<div class={tone === "warning" ? "deprecated" : "deprecated"}>
  <strong>{label}</strong>{#if children !== undefined}: {@render children()}{/if}
</div>

<style>
  .deprecated {
    padding: var(--space-2) var(--space-3);
    margin: var(--space-3) 0;
    border: var(--border-width-thin) solid var(--color-danger-border);
    background: var(--color-danger-background);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
    color: var(--color-text);
  }

  .deprecated strong {
    font-weight: var(--font-weight-semibold);
    color: var(--color-danger-text);
  }

  .deprecated :global(p) {
    display: inline;
    margin: 0;
  }
</style>
