<script module lang="ts">
  export interface NavigationLink {
    readonly label: string;
    readonly href: string;
    readonly isActive?: boolean | undefined;
  }

  export interface NavigationGroup {
    readonly title: string;
    readonly links: readonly NavigationLink[];
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    readonly title: string;
    readonly homeTitle: string;
    readonly homeHref: string;
    readonly isHomeActive?: boolean | undefined;
    readonly stylesheetHref: string;
    readonly rootPrefix: string;
    readonly searchPlaceholder?: string | undefined;
    readonly navigationGroups: readonly NavigationGroup[];
    readonly toc?: Snippet | undefined;
    readonly children: Snippet;
  }

  const {
    title,
    homeTitle,
    homeHref,
    isHomeActive = false,
    stylesheetHref,
    rootPrefix,
    searchPlaceholder = "Search symbols…",
    navigationGroups,
    toc,
    children,
  }: Props = $props();
</script>

<svelte:head>
  <title>{title}</title>
  <link rel="stylesheet" href={stylesheetHref} />
</svelte:head>

<div class="layout">
  <aside class="sidebar">
    <div class="sidebar-header">
      <h1>
        {#if isHomeActive === true}
          <span class="active" aria-current="page">{homeTitle}</span>
        {:else}
          <a href={homeHref}>{homeTitle}</a>
        {/if}
      </h1>
      <div class="search-box">
        <input
          id="search-input"
          class="search-input"
          type="search"
          placeholder={searchPlaceholder}
          data-root={rootPrefix}
        />
        <ul id="search-results" class="search-results"></ul>
      </div>
    </div>
    <nav class="sidebar-nav">
      {#each navigationGroups as group (group.title)}
        <h2 class="nav-group-title">{group.title}</h2>
        <ul class="nav-list">
          {#each group.links as link (link.href)}
            <li>
              {#if link.isActive === true}
                <span class="active" aria-current="page">{link.label}</span>
              {:else}
                <a href={link.href}>{link.label}</a>
              {/if}
            </li>
          {/each}
        </ul>
      {/each}
    </nav>
  </aside>
  <div id="sidebar-backdrop" class="sidebar-backdrop" aria-hidden="true"></div>
  <button
    id="nav-fab"
    class="nav-fab"
    type="button"
    aria-label="Toggle navigation"
    aria-expanded="false"
  >
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="square"
      stroke-linejoin="miter"
      aria-hidden="true"
    >
      <line x1="3" y1="6" x2="21" y2="6"></line>
      <line x1="3" y1="12" x2="21" y2="12"></line>
      <line x1="3" y1="18" x2="21" y2="18"></line>
    </svg>
  </button>
  <main class="content">
    {@render children()}
  </main>
  {#if toc !== undefined}
    <aside class="toc-sidebar">
      {@render toc()}
    </aside>
  {/if}
</div>

<style>
  .layout {
    display: flex;
    min-height: 100vh;
  }

  .sidebar {
    position: sticky;
    top: 0;
    height: 100vh;
    width: var(--sidebar-width);
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    align-self: flex-start;
    background: var(--color-sidebar);
    border-right: var(--border-width-thin) solid var(--color-border);
  }

  .sidebar-header {
    position: relative;
    z-index: var(--z-10);
    flex-shrink: 0;
    padding: var(--space-5) var(--space-4) var(--space-4);
    background: var(--color-sidebar);
    border-bottom: var(--border-width-thin) solid var(--color-border);
  }

  .sidebar-header h1 {
    font-size: var(--text-base);
    margin: 0 0 var(--space-3);
  }

  .sidebar-header h1 a {
    color: var(--color-accent);
    text-decoration: none;
  }

  .sidebar-header h1 a:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-thickness: var(--border-width-thin);
  }

  .sidebar-header h1 .active,
  .nav-list .active {
    color: var(--color-text);
    font-weight: var(--font-weight-bold);
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-thickness: var(--border-width-thin);
    cursor: default;
  }

  .sidebar-nav {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--space-2) var(--space-4) var(--space-5);
  }

  .nav-group-title {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    text-transform: uppercase;
    letter-spacing: var(--tracking-wide);
    color: var(--color-text-muted);
    margin: var(--space-5) 0 var(--space-1);
    padding: 0 0 var(--space-1);
  }

  .nav-list {
    list-style: none;
    padding: 0;
    margin: var(--space-1) 0 var(--space-2);
  }

  .nav-list a,
  .nav-list .active {
    display: block;
    padding: var(--space-1) 0;
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
    overflow-wrap: anywhere;
  }

  .nav-list a {
    color: var(--color-accent);
    text-decoration: none;
  }

  .nav-list a:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-thickness: var(--border-width-thin);
  }

  /* Search & Overlay Popover */
  .search-box {
    position: relative;
  }

  .search-input {
    width: 100%;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width-thin) solid var(--color-border-strong);
    border-radius: 0;
    background: var(--color-background);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
  }

  .search-input::placeholder {
    color: var(--color-text-muted);
  }

  .search-results {
    position: absolute;
    top: calc(100% + var(--space-2));
    left: 0;
    right: 0;
    z-index: var(--z-60);
    list-style: none;
    padding: 0;
    margin: 0;
    max-height: min(60vh, calc(var(--space-unit) * 104));
    overflow-y: auto;
    overscroll-behavior: contain;
    background: var(--color-overlay);
    border: var(--border-width-thin) solid var(--color-border-strong);
  }

  .search-results:empty {
    display: none;
  }

  .search-results :global(li + li) {
    border-top: var(--border-width-thin) solid var(--color-border);
  }

  .search-results :global(.search-result-link) {
    display: block;
    padding: var(--space-2) var(--space-3);
    text-decoration: none;
    color: var(--color-text);
  }

  .search-results :global(.search-result-link:hover .search-result-name) {
    text-decoration: underline;
    text-underline-offset: 2px;
    text-decoration-thickness: var(--border-width-thin);
  }

  .search-results :global(.search-result-top) {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .search-results :global(.search-result-name) {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    color: var(--color-accent);
    overflow-wrap: anywhere;
  }

  .search-results :global(.search-result-kind) {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
    line-height: var(--leading-normal);
    flex-shrink: 0;
  }

  .search-results :global(.search-result-module) {
    display: block;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
    margin-top: var(--space-half);
    overflow-wrap: anywhere;
  }

  /* Mobile Drawer Backdrop & FAB */
  .sidebar-backdrop {
    display: none;
    position: fixed;
    inset: 0;
    z-index: var(--z-30);
    background: var(--color-scrim);
    cursor: pointer;
  }

  .nav-fab {
    display: none;
    position: fixed;
    right: var(--space-4);
    bottom: var(--space-4);
    z-index: var(--z-50);
    width: var(--space-12);
    height: var(--space-12);
    padding: 0;
    border: var(--border-width-thin) solid var(--color-text);
    border-radius: 0;
    background: var(--color-text);
    color: var(--color-background);
    cursor: pointer;
    align-items: center;
    justify-content: center;
  }

  .nav-fab:hover {
    opacity: 0.9;
  }

  .nav-fab svg {
    width: calc(var(--space-unit) * 5.5);
    height: calc(var(--space-unit) * 5.5);
  }

  /* Main Content Column & Right TOC Sidebar */
  .content {
    flex: 1;
    min-width: 0;
    max-width: var(--content-max-width);
    padding: var(--space-8) var(--space-10);
  }

  .toc-sidebar {
    display: none;
    position: sticky;
    top: 0;
    height: 100vh;
    width: var(--toc-width);
    flex-shrink: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    align-self: flex-start;
    border-left: var(--border-width-thin) solid var(--color-border);
    padding: var(--space-5) var(--space-4);
    margin-left: auto;
  }

  .toc-sidebar :global(.toc) {
    background: transparent;
    border: none;
    padding: 0;
    margin: 0;
  }

  @media (min-width: 1280px) {
    .content :global(.toc-inline) {
      display: none;
    }

    .toc-sidebar {
      display: block;
    }
  }

  @media (max-width: 800px) {
    .layout {
      display: block;
    }

    .sidebar {
      position: fixed;
      top: 0;
      left: 0;
      bottom: 0;
      height: 100dvh;
      z-index: var(--z-40);
      width: min(var(--sidebar-width), 85vw);
      transform: translateX(-100%);
      visibility: hidden;
      pointer-events: none;
      transition:
        transform var(--duration-fast) linear,
        visibility 0s linear var(--duration-fast);
      border-right: var(--border-width-thin) solid var(--color-border-strong);
    }

    .sidebar:global(.nav-open) {
      transform: translateX(0);
      visibility: visible;
      pointer-events: auto;
      transition:
        transform var(--duration-fast) linear,
        visibility 0s linear 0s;
    }

    .sidebar-backdrop:global(.nav-open) {
      display: block;
    }

    .nav-fab {
      display: inline-flex;
    }

    .content {
      padding: var(--space-5) var(--space-5) var(--space-20);
    }
  }
</style>
