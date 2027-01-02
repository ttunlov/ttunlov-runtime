<script lang="ts">
  import type {
    RenderedSymbol,
    RenderedSymbolParameter,
    RenderedSymbolTypeParameter,
  } from "../shared/api-reference/types.ts";
  import Callout from "./ui/Callout.svelte";
  import CodeBlock from "./ui/CodeBlock.svelte";
  import DetailSection from "./ui/DetailSection.svelte";
  import MarkdownProse from "./ui/MarkdownProse.svelte";
  import SplitRowList from "./ui/SplitRowList.svelte";
  import StatusChips from "./ui/StatusChips.svelte";

  interface Props {
    readonly symbol: RenderedSymbol;
  }

  const { symbol }: Props = $props();

  function parameterKey(parameter: RenderedSymbolParameter, index: number): string {
    return `${parameter.name}:${String(index)}`;
  }

  function typeParameterKey(typeParameter: RenderedSymbolTypeParameter, index: number): string {
    return `${typeParameter.name}:${String(index)}`;
  }
</script>

{#snippet typeParameterLeading(typeParameter: RenderedSymbolTypeParameter)}
  <code class="language-ts">
    <strong>{typeParameter.name}</strong>
  </code>
{/snippet}

{#snippet typeParameterTrailing(typeParameter: RenderedSymbolTypeParameter)}
  {#if typeParameter.descriptionHTML.length > 0}
    <MarkdownProse html={typeParameter.descriptionHTML} />
  {/if}
{/snippet}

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
    <div class="symbol-top">
      <h3>
        <code class={symbol.isDeprecated ? "symbol-deprecated" : undefined}>
          {symbol.name}
        </code>
      </h3>
      <StatusChips
        isDeprecated={symbol.isDeprecated}
        releaseStage={symbol.releaseStage}
        since={symbol.since}
      />
    </div>
    <div class="symbol-sub">
      <span class="source-location">{symbol.sourceLocation}</span>
      {#if symbol.supports !== undefined && symbol.supports.length > 0}
        <span class="symbol-supports">supports: {symbol.supports.join(" · ")}</span>
      {/if}
    </div>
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

  {#if symbol.remarksHTML.length > 0}
    <DetailSection title="Remarks">
      <MarkdownProse html={symbol.remarksHTML} />
    </DetailSection>
  {/if}

  {#if symbol.defaultHTML.length > 0}
    <div class="symbol-default">
      <strong>Default:</strong>
      <MarkdownProse html={symbol.defaultHTML} />
    </div>
  {/if}

  {#if symbol.typeParameters.length > 0}
    <h4>Type Parameters</h4>
    <SplitRowList
      rows={symbol.typeParameters}
      getKey={typeParameterKey}
      leading={typeParameterLeading}
      trailing={typeParameterTrailing}
    />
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
              <code class={member.isDeprecated ? "language-ts symbol-deprecated" : "language-ts"}>
                {@html member.signatureHTML}
              </code>
              {#if member.isDeprecated || member.isBindable || (member.supports !== undefined && member.supports.length > 0)}
                <div class="member-header-meta">
                  {#if member.isDeprecated}
                    <StatusChips isDeprecated={true} />
                  {/if}
                  {#if member.isBindable}
                    <span class="member-badge">bindable</span>
                  {/if}
                  {#if member.supports !== undefined && member.supports.length > 0}
                    <span class="member-supports">supports: {member.supports.join(" · ")}</span>
                  {/if}
                </div>
              {/if}
            </div>
            {#if member.isDeprecated}
              {#if member.deprecatedHTML.length > 0}
                <Callout label="Deprecated">
                  <MarkdownProse html={member.deprecatedHTML} />
                </Callout>
              {:else}
                <Callout label="Deprecated" />
              {/if}
            {/if}
            {#if member.summaryHTML.length > 0}
              <MarkdownProse html={member.summaryHTML} className="member-desc" />
            {/if}
            {#if member.defaultHTML.length > 0 || member.returnsHTML.length > 0 || member.throwsHTML.length > 0}
              <div class="member-meta">
                {#if member.defaultHTML.length > 0}
                  <div class="member-meta-row">
                    <strong>Default:</strong>
                    <MarkdownProse html={member.defaultHTML} />
                  </div>
                {/if}
                {#if member.returnsHTML.length > 0}
                  <div class="member-meta-row">
                    <strong>Returns:</strong>
                    <MarkdownProse html={member.returnsHTML} />
                  </div>
                {/if}
                {#each member.throwsHTML as throwsEntry, throwsIndex (throwsIndex)}
                  <div class="member-meta-row">
                    <strong>Throws:</strong>
                    <MarkdownProse html={throwsEntry} />
                  </div>
                {/each}
              </div>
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
    padding-top: var(--space-6);
    margin-top: var(--space-8);
    scroll-margin-top: var(--space-6);
  }

  :global(.section-heading) + .symbol {
    border-top: none;
    margin-top: var(--space-2);
    padding-top: var(--space-4);
  }

  .symbol-header {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    row-gap: var(--space-1);
    justify-items: start;
    margin-bottom: var(--space-3);
  }

  .symbol-top,
  .symbol-sub {
    display: contents;
  }

  .symbol-top h3 {
    order: 1;
    margin: 0;
  }

  .symbol-deprecated {
    text-decoration: line-through;
    opacity: 0.72;
  }

  .source-location {
    order: 2;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
    overflow-wrap: anywhere;
  }

  .symbol-header :global(.status-chips) {
    order: 3;
    margin-top: var(--space-1);
  }

  .symbol-supports {
    order: 4;
    margin-left: 0;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
  }

  .symbol-default {
    font-size: var(--text-sm);
    color: var(--color-text-muted);
    margin: 0 0 var(--space-3);
  }

  .symbol-default strong {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .symbol-default :global(p) {
    display: inline;
    margin: 0;
  }

  .member-header-meta {
    margin-left: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .member-badge {
    display: inline-block;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: var(--leading-tight);
    padding: var(--space-half) var(--space-2);
    border: var(--border-width-thin) solid var(--color-border);
    color: var(--color-text-muted);
    background: var(--color-surface);
  }

  .member-supports {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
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
    margin: 0 0 var(--space-5);
    border-top: var(--border-width-thin) solid var(--color-border);
  }

  .member-item {
    padding: var(--space-3) 0;
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .member-item:last-child {
    border-bottom: none;
  }

  .member-header {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1);
    margin-bottom: var(--space-1);
  }

  .member-header:last-child {
    margin-bottom: 0;
  }

  @container content (min-width: 44rem) {
    .symbol-header {
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: var(--space-4);
      row-gap: var(--space-1);
      align-items: center;
    }

    .symbol-top h3 {
      grid-column: 1;
      grid-row: 1;
      order: 0;
    }

    .symbol-header :global(.status-chips) {
      grid-column: 2;
      grid-row: 1;
      justify-self: end;
      order: 0;
      margin-top: 0;
    }

    .source-location {
      grid-column: 1;
      grid-row: 2;
      align-self: baseline;
      order: 0;
    }

    .symbol-supports {
      grid-column: 2;
      grid-row: 2;
      justify-self: end;
      align-self: baseline;
      order: 0;
    }

    .member-header {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--space-2);
    }

    .member-header-meta {
      margin-left: auto;
    }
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

  .member-meta {
    margin-top: var(--space-2);
    padding-left: var(--space-3);
    border-left: var(--border-width-thin) solid var(--color-border);
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    font-size: var(--text-sm);
    color: var(--color-text-muted);
  }

  .member-meta-row strong {
    color: var(--color-text);
    font-weight: var(--font-weight-semibold);
  }

  .member-meta-row :global(p) {
    display: inline;
    margin: 0;
  }
</style>
