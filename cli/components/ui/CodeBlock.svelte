<script lang="ts">
  import { highlightCodeHTML } from "../../shared/api-reference/highlighting.ts";

  interface Props {
    readonly code: string;
    readonly language?: string | undefined;
  }

  const { code, language = "ts" }: Props = $props();

  const highlightedHTML = $derived(highlightCodeHTML(language, code));
</script>

<pre><code class={language.length > 0 ? `language-${language}` : undefined}>{@html highlightedHTML}</code></pre>
