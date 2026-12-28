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
    padding: var(--space-half) 0;
    margin: var(--space-2) 0;
    font-size: var(--text-sm);
    font-style: italic;
    color: var(--color-text-muted);
  }

  .deprecated strong {
    font-style: normal;
    color: var(--color-text);
  }

  .deprecated :global(p) {
    display: inline;
    margin: 0;
  }
</style>
