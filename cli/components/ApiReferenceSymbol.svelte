<script lang="ts">
  import type { ExtractedSymbol, SymbolParameter } from "ttunlov:toolchain/symbols";

  import {
    groupMembersByKind,
    highlightTypeScriptHTML,
    symbolKindSingularLabel,
  } from "../shared/api-reference-layout.ts";
  import Callout from "./ui/Callout.svelte";
  import CodeBlock from "./ui/CodeBlock.svelte";
  import DetailSection from "./ui/DetailSection.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SplitRowList from "./ui/SplitRowList.svelte";

  interface Props {
    readonly symbol: ExtractedSymbol;
    readonly anchor: string;
  }

  const { symbol, anchor }: Props = $props();

  const memberGroups = $derived(
    symbol.members !== undefined && symbol.members.length > 0
      ? groupMembersByKind(symbol.members)
      : [],
  );

  const kindLabel = $derived.by(() => {
    const parts: string[] = [];
    if (symbol.isDefaultExport === true) {
      parts.push("default");
    }
    if (symbol.isAbstract === true) {
      parts.push("abstract");
    }
    if (symbol.isAsync === true) {
      parts.push("async");
    }
    parts.push(symbolKindSingularLabel(symbol.kind));
    return parts.join(" ");
  });

  function parameterKey(parameter: SymbolParameter, index: number): string {
    return `${parameter.name}:${index}`;
  }
</script>

{#snippet parameterLeading(parameter: SymbolParameter)}
  <code class="language-ts">
    <strong>
      {parameter.isRest === true ? "..." : ""}{parameter.name}{parameter.isOptional === true
        ? "?"
        : ""}
    </strong>: {@html highlightTypeScriptHTML(parameter.typeAnnotation ?? "unknown")}
  </code>
{/snippet}

{#snippet parameterTrailing(parameter: SymbolParameter)}
  {#if parameter.description !== undefined && parameter.description.length > 0}
    <MarkdownProse content={parameter.description} />
  {/if}
{/snippet}

{#snippet markdownListItem(markdown: string)}
  <MarkdownProse content={markdown} />
{/snippet}

<section class="symbol" id={anchor}>
  <div class="symbol-header">
    <h3>
      <code class={symbol.deprecated !== undefined ? "symbol-deprecated" : undefined}>
        {symbol.name}
      </code>
    </h3>
    <span class="source-loc">{symbol.source.file}:{symbol.source.line}</span>
    <span class="meta-tokens">{kindLabel}</span>
    {#if symbol.docs.supports !== undefined && symbol.docs.supports.length > 0}
      <span class="meta-sep" aria-hidden="true">|</span>
      <span class="meta-tokens">{symbol.docs.supports.join(" · ")}</span>
    {/if}
  </div>

  {#if symbol.deprecated !== undefined}
    {#if symbol.deprecated.length > 0}
      <Callout label="Deprecated">
        <MarkdownProse content={symbol.deprecated} />
      </Callout>
    {:else}
      <Callout label="Deprecated" />
    {/if}
  {/if}

  {#if symbol.signature.length > 0}
    <CodeBlock code={symbol.signature} language="ts" />
  {/if}

  {#if symbol.docs.summary !== undefined && symbol.docs.summary.length > 0}
    <MarkdownProse content={symbol.docs.summary} />
  {/if}

  {#if symbol.parameters !== undefined && symbol.parameters.length > 0}
    <h4>Parameters</h4>
    <SplitRowList
      rows={symbol.parameters}
      getKey={parameterKey}
      leading={parameterLeading}
      trailing={parameterTrailing}
    />
  {/if}

  {#if symbol.docs.returns !== undefined && symbol.docs.returns.length > 0}
    <DetailSection title="Returns">
      <MarkdownProse content={symbol.docs.returns} />
    </DetailSection>
  {/if}

  {#if symbol.docs.throws !== undefined && symbol.docs.throws.length > 0}
    <DetailSection title="Throws" items={symbol.docs.throws} renderItem={markdownListItem} />
  {/if}

  {#if memberGroups.length > 0}
    <h4>Members</h4>
    {#each memberGroups as memberGroup, groupIndex (groupIndex)}
      <h5 class="member-group-title">{memberGroup.heading}</h5>
      <ul class="member-list">
        {#each memberGroup.members as member, memberIndex (memberIndex)}
          <li class="member-item">
            <div class="member-header">
              <code class="language-ts">{@html highlightTypeScriptHTML(member.signature)}</code>
              {#if member.docs.supports !== undefined && member.docs.supports.length > 0}
                <span class="meta-sep" aria-hidden="true">|</span>
                <span class="meta-tokens">{member.docs.supports.join(" · ")}</span>
              {/if}
            </div>
            {#if member.docs.summary !== undefined && member.docs.summary.length > 0}
              <MarkdownProse content={member.docs.summary} className="member-desc" />
            {/if}
          </li>
        {/each}
      </ul>
    {/each}
  {/if}

  {#each symbol.docs.examples ?? [] as example, exampleIndex (exampleIndex)}
    <h4>Example</h4>
    {#if example.includes("```")}
      <MarkdownProse content={example} />
    {:else}
      <CodeBlock code={example} language="ts" />
    {/if}
  {/each}

  {#if symbol.docs.see !== undefined && symbol.docs.see.length > 0}
    <DetailSection title="See Also" items={symbol.docs.see} renderItem={markdownListItem} />
  {/if}
</section>

<style>
  .symbol {
    border-top: var(--border-width-thin) solid var(--color-border);
    padding-top: var(--space-5);
    margin-top: var(--space-6);
    scroll-margin-top: var(--space-6);
  }

  :global(.section-heading) + .symbol {
    border-top: none;
    margin-top: var(--space-2);
    padding-top: var(--space-3);
  }

  .symbol-header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    margin-bottom: var(--space-2);
  }

  .symbol-header h3 {
    margin: 0;
  }

  .symbol-deprecated {
    text-decoration: line-through;
    opacity: 0.72;
  }

  .source-loc {
    color: var(--color-text-muted);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .meta-sep {
    color: var(--color-border-strong);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    user-select: none;
  }

  .meta-tokens {
    color: var(--color-text);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }

  .member-group-title {
    font-family: var(--font-sans);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-muted);
    margin: var(--space-4) 0 var(--space-2);
  }

  .member-list {
    list-style: none;
    padding: 0;
    margin: 0 0 var(--space-4);
    border-top: var(--border-width-thin) solid var(--color-border);
  }

  .member-item {
    padding: var(--space-3) 0;
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .member-header {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2);
    margin-bottom: var(--space-1);
  }

  .member-header code {
    font-size: var(--text-sm);
    overflow-wrap: anywhere;
  }

  .member-item :global(.member-desc) {
    color: var(--color-text-muted);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
  }

  .member-item :global(.member-desc p) {
    margin: 0 0 var(--space-2);
  }

  .member-item :global(.member-desc p:last-child) {
    margin-bottom: 0;
  }

  .member-item :global(.member-desc ul) {
    margin: var(--space-1) 0;
    padding-left: var(--space-5);
  }
</style>
