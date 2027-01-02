<script lang="ts">
  import type { ReleaseStage } from "ttunlov:toolchain/symbols";

  interface Props {
    readonly isDeprecated?: boolean | undefined;
    readonly releaseStage?: ReleaseStage | undefined;
    readonly since?: string | undefined;
  }

  const { isDeprecated = false, releaseStage, since }: Props = $props();

  const visibleReleaseStage = $derived(
    releaseStage !== undefined && releaseStage !== "public" ? releaseStage : undefined,
  );
  const hasAnyChip = $derived(
    visibleReleaseStage !== undefined ||
      isDeprecated === true ||
      (since !== undefined && since.length > 0),
  );
</script>

{#if hasAnyChip}
  <div class="status-chips">
    {#if isDeprecated === true}
      <span class="status-chip status-chip-deprecated">deprecated</span>
    {/if}
    {#if visibleReleaseStage === "experimental"}
      <span class="status-chip status-chip-experimental">experimental</span>
    {:else if visibleReleaseStage === "alpha"}
      <span class="status-chip status-chip-alpha">alpha</span>
    {:else if visibleReleaseStage === "beta"}
      <span class="status-chip status-chip-beta">beta</span>
    {/if}
    {#if since !== undefined && since.length > 0}
      <span class="status-chip status-chip-muted">since {since}</span>
    {/if}
  </div>
{/if}

<style>
  .status-chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1);
  }

  .status-chip {
    display: inline-block;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    line-height: var(--leading-tight);
    padding: var(--space-half) var(--space-2);
    border: var(--border-width-thin) solid var(--color-border);
    background: var(--color-surface);
    color: var(--color-text);
  }

  .status-chip-muted {
    color: var(--color-text-muted);
    background: transparent;
  }

  .status-chip-experimental {
    color: var(--color-experimental-text);
    background: var(--color-experimental-background);
    border-color: var(--color-experimental-border);
  }

  .status-chip-alpha {
    color: var(--color-alpha-text);
    background: var(--color-alpha-background);
    border-color: var(--color-alpha-border);
  }

  .status-chip-beta {
    color: var(--color-beta-text);
    background: var(--color-beta-background);
    border-color: var(--color-beta-border);
  }

  .status-chip-deprecated {
    color: var(--color-danger-text);
    background: var(--color-danger-background);
    border-color: var(--color-danger-border);
  }
</style>
