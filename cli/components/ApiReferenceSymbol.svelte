<script lang="ts">
  import type {
    RenderedSymbol,
    RenderedSymbolParameter,
  } from "../shared/api-reference/types.ts";
  import Callout from "./ui/Callout.svelte";
  import CodeBlock from "./ui/CodeBlock.svelte";
  import DetailSection from "./ui/DetailSection.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SplitRowList from "./ui/SplitRowList.svelte";

  interface Props {
    readonly symbol: RenderedSymbol;
  }

  const { symbol }: Props = $props();

  function parameterKey(parameter: RenderedSymbolParameter, index: number): string {
    return `${parameter.name}:${String(index)}`;
  }
</script>

{#snippet parameterLeading(parameter: RenderedSymbolParameter)}
  <code class="language-ts">
    <strong>
      {parameter.isRest === true ? "..." : ""}{parameter.name}{parameter.isOptional === true
        ? "?"
        : ""}
    </strong>: {@html parameter.typeHTML}
  </code>
{/snippet}

{#snippet parameterTrailing(parameter: RenderedSymbolParameter)}
  {#if parameter.descriptionHTML.length > 0}
    <MarkdownProse html={parameter.descriptionHTML} />
  {/if}
{/snippet}

{#snippet markdownListItem(html: string)}
  <MarkdownProse {html} />
{/snippet}

<section class="symbol" id={symbol.anchor}>
  <div class="symbol-header">
    <h3>
      <code class={symbol.isDeprecated ? "symbol-deprecated" : undefined}>
        {symbol.name}
      </code>
    </h3>
    <span class="source-loc">{symbol.sourceLocation}</span>
    <span class="meta-tokens">{symbol.kindLabel}</span>
    {#if symbol.supports !== undefined && symbol.supports.length > 0}
      <span class="meta-sep" aria-hidden="true">|</span>
      <span class="meta-tokens">{symbol.supports.join(" · ")}</span>
    {/if}
  </div>

  {#if symbol.isDeprecated}
    {#if symbol.deprecatedHTML.length > 0}
      <Callout label="Deprecated">
        <MarkdownProse html={symbol.deprecatedHTML} />
      </Callout>
    {:else}
      <Callout label="Deprecated" />
    {/if}
  {/if}

  {#if symbol.signatureHTML.length > 0}
    <CodeBlock highlightedHTML={symbol.signatureHTML} language="ts" />
  {/if}

  {#if symbol.summaryHTML.length > 0}
    <MarkdownProse html={symbol.summaryHTML} />
  {/if}

  {#if symbol.parameters.length > 0}
    <h4>Parameters</h4>
    <SplitRowList
      rows={symbol.parameters}
      getKey={parameterKey}
      leading={parameterLeading}
      trailing={parameterTrailing}
    />
  {/if}

  {#if symbol.returnsHTML.length > 0}
    <DetailSection title="Returns">
      <MarkdownProse html={symbol.returnsHTML} />
    </DetailSection>
  {/if}

  {#if symbol.throwsHTML.length > 0}
    <DetailSection title="Throws" items={symbol.throwsHTML} renderItem={markdownListItem} />
  {/if}

  {#if symbol.memberGroups.length > 0}
    <h4>Members</h4>
    {#each symbol.memberGroups as memberGroup, groupIndex (groupIndex)}
      <h5 class="member-group-title">{memberGroup.heading}</h5>
      <ul class="member-list">
        {#each memberGroup.members as member, memberIndex (memberIndex)}
          <li class="member-item">
            <div class="member-header">
              <code class="language-ts">{@html member.signatureHTML}</code>
              {#if member.supports !== undefined && member.supports.length > 0}
                <span class="meta-sep" aria-hidden="true">|</span>
                <span class="meta-tokens">{member.supports.join(" · ")}</span>
              {/if}
            </div>
            {#if member.summaryHTML.length > 0}
              <MarkdownProse html={member.summaryHTML} className="member-desc" />
            {/if}
          </li>
        {/each}
      </ul>
    {/each}
  {/if}

  {#each symbol.examples as example, exampleIndex (exampleIndex)}
    <h4>Example</h4>
    {#if example.kind === "markdown"}
      <MarkdownProse html={example.html} />
    {:else}
      <CodeBlock highlightedHTML={example.highlightedHTML} language={example.language} />
    {/if}
  {/each}

  {#if symbol.seeHTML.length > 0}
    <DetailSection title="See Also" items={symbol.seeHTML} renderItem={markdownListItem} />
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
