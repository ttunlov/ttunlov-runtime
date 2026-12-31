<script lang="ts">
  interface Props {
    readonly html: string;
    readonly className?: string | undefined;
  }

  const { html, className }: Props = $props();
</script>

{#if className !== undefined}
  <div class={className}>{@html html}</div>
{:else if html.length > 0}
  {@html html}
{/if}
