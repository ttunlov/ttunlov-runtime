<script lang="ts">
  interface Props {
    readonly highlightedHTML: string;
    readonly language?: string | undefined;
  }

  const { highlightedHTML, language = "ts" }: Props = $props();
</script>

<pre><code class={language.length > 0 ? `language-${language}` : undefined}>{@html highlightedHTML}</code></pre>
