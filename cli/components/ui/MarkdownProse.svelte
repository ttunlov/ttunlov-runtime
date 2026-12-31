<script lang="ts">
  import { renderMarkdownToHTML } from "../../shared/api-reference/highlighting.ts";

  interface Props {
    readonly content: string;
    readonly className?: string | undefined;
  }

  const { content, className }: Props = $props();

  const renderedHTML = $derived(content.length > 0 ? renderMarkdownToHTML(content) : "");
</script>

{#if className !== undefined}
  <div class={className}>{@html renderedHTML}</div>
{:else if renderedHTML.length > 0}
  {@html renderedHTML}
{/if}
