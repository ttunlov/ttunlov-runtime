<script module lang="ts">
  export interface NavigationLink {
    readonly label: string;
    readonly href: string;
    readonly isActive?: boolean | undefined;
  }

  export interface NavigationSubgroup {
    readonly title: string;
    readonly links: readonly NavigationLink[];
  }

  export interface NavigationGroup {
    readonly title?: string | undefined;
    readonly links: readonly NavigationLink[];
    readonly subgroups?: readonly NavigationSubgroup[] | undefined;
  }

  export interface DocsSearchEntry {
    readonly href: string;
    readonly kind: string;
    readonly module: string;
    readonly name: string;
  }
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { onMount } from "svelte";

  interface Props {
    readonly homeTitle: string;
    readonly homeHref: string;
    readonly isHomeActive?: boolean | undefined;
    readonly stylesheetHref: string;
    readonly searchPlaceholder?: string | undefined;
    readonly navigationGroups: readonly NavigationGroup[];
    readonly loadSearchIndex: () => PromiseLike<readonly DocsSearchEntry[]>;
    readonly children: Snippet;
  }

  interface ScrollableSidebarElement {
    readonly clientHeight: number;
    scrollTop: number;
    getBoundingClientRect(): { readonly height: number; readonly top: number };
    querySelector(selector: string): {
      getBoundingClientRect(): { readonly height: number; readonly top: number };
    } | null;
  }

  interface ContainerElement {
    contains(target: unknown): boolean;
  }

  const MAX_SEARCH_RESULTS = 20;

  const {
    homeTitle,
    homeHref,
    isHomeActive = false,
    stylesheetHref,
    searchPlaceholder = "Search symbols…",
    navigationGroups,
    loadSearchIndex,
    children,
  }: Props = $props();

  let searchQuery = $state("");
  let isSearchOpen = $state(false);
  let searchIndex = $state<readonly DocsSearchEntry[] | undefined>(undefined);
  let isLoadingSearchIndex = false;
  let isDrawerOpen = $state(false);
  let openSubgroups = $state<Record<string, boolean>>({});
  let lastAutoOpenedSubgroup = "";
  let searchBoxElement = $state<HTMLElement | undefined>(undefined);
  let sidebarNavElement = $state<HTMLElement | undefined>(undefined);

  function findActiveSubgroupTitle(groups: readonly NavigationGroup[]): string | undefined {
    for (const group of groups) {
      if (group.subgroups === undefined) {
        continue;
      }
      for (const subgroup of group.subgroups) {
        if (subgroup.links.some((link) => link.isActive === true)) {
          return subgroup.title;
        }
      }
    }
    return undefined;
  }

  function isSubgroupOpen(subgroup: NavigationSubgroup): boolean {
    const trackedState = openSubgroups[subgroup.title];
    if (trackedState !== undefined) {
      return trackedState;
    }
    return subgroup.links.some((link) => link.isActive === true);
  }

  function handleSubgroupToggle(subgroupTitle: string, event: Event): void {
    const detailsElement = event.currentTarget as { readonly open?: boolean } | null;
    if (detailsElement !== null && typeof detailsElement.open === "boolean") {
      openSubgroups[subgroupTitle] = detailsElement.open;
    }
  }

  $effect(() => {
    const activeTitle = findActiveSubgroupTitle(navigationGroups);
    const normalizedTitle = activeTitle ?? "";
    if (normalizedTitle !== lastAutoOpenedSubgroup) {
      lastAutoOpenedSubgroup = normalizedTitle;
      if (activeTitle !== undefined) {
        openSubgroups[activeTitle] = true;
      }
    }
  });

  const searchMatches = $derived.by(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    if (!isSearchOpen || normalizedQuery.length === 0 || searchIndex === undefined) {
      return [];
    }
    return searchIndex
      .filter(
        (entry) =>
          entry.name.toLowerCase().includes(normalizedQuery) ||
          entry.module.toLowerCase().includes(normalizedQuery),
      )
      .slice(0, MAX_SEARCH_RESULTS);
  });

  function resolveSearchHref(href: string): string {
    if (href.startsWith("/") || href.startsWith("#") || /^[a-z][a-z0-9+.-]*:/iu.test(href)) {
      return href;
    }
    const normalizedPrefix = homeHref.endsWith("/") ? homeHref : `${homeHref}/`;
    return `${normalizedPrefix}${href}`;
  }

  async function ensureSearchIndex(): Promise<void> {
    if (searchIndex !== undefined || isLoadingSearchIndex) {
      return;
    }
    isLoadingSearchIndex = true;
    try {
      searchIndex = await loadSearchIndex();
    } catch {
      // Ignore transient load failures; next focus/input retries.
    } finally {
      isLoadingSearchIndex = false;
    }
  }

  function handleSearchFocus(): void {
    void ensureSearchIndex();
    isSearchOpen = searchQuery.trim().length > 0;
  }

  function handleSearchInput(): void {
    void ensureSearchIndex();
    isSearchOpen = searchQuery.trim().length > 0;
  }

  function closeOverlays(): void {
    isSearchOpen = false;
    isDrawerOpen = false;
  }

  function handleWindowKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      closeOverlays();
    }
  }

  function handleWindowClick(event: MouseEvent): void {
    if (
      isSearchOpen &&
      searchBoxElement !== undefined &&
      event.target !== null &&
      !(searchBoxElement as unknown as ContainerElement).contains(event.target)
    ) {
      isSearchOpen = false;
    }
  }

  // Center the active sidebar entry once on initial fresh page load; subsequent
  // client navigations keep the mounted sidebar scroll position intact.
  onMount(() => {
    const sidebarNav = sidebarNavElement as unknown as ScrollableSidebarElement | undefined;
    if (sidebarNav === undefined) {
      return;
    }
    const activeSidebarLink = sidebarNav.querySelector(".active");
    if (activeSidebarLink === null) {
      return;
    }
    const navRect = sidebarNav.getBoundingClientRect();
    const linkRect = activeSidebarLink.getBoundingClientRect();
    const targetScrollTop =
      sidebarNav.scrollTop +
      (linkRect.top - navRect.top) -
      (sidebarNav.clientHeight - linkRect.height) / 2;
    sidebarNav.scrollTop = Math.max(0, targetScrollTop);
  });
</script>

<svelte:head>
  <link rel="stylesheet" href={stylesheetHref} />
</svelte:head>

<svelte:window onkeydown={handleWindowKeydown} onclick={handleWindowClick} />

{#snippet navLinkItem(link: NavigationLink)}
  <li>
    {#if link.isActive === true}
      <span class="active" aria-current="page">{link.label}</span>
    {:else}
      <a href={link.href} onclick={closeOverlays}>{link.label}</a>
    {/if}
  </li>
{/snippet}

<div class="layout">
  <aside class="sidebar" class:nav-open={isDrawerOpen}>
    <div class="sidebar-header">
      <h1>
        {#if isHomeActive === true}
          <span class="active" aria-current="page">{homeTitle}</span>
        {:else}
          <a href={homeHref} onclick={closeOverlays}>{homeTitle}</a>
        {/if}
      </h1>
      <div class="search-box" bind:this={searchBoxElement}>
        <input
          id="search-input"
          class="search-input"
          type="search"
          placeholder={searchPlaceholder}
          bind:value={searchQuery}
          onfocus={handleSearchFocus}
          oninput={handleSearchInput}
        />
        <ul id="search-results" class="search-results">
          {#each searchMatches as entry (`${entry.href}:${entry.name}`)}
            <li>
              <a
                class="search-result-link"
                href={resolveSearchHref(entry.href)}
                onclick={closeOverlays}
              >
                <div class="search-result-top">
                  <span class="search-result-name">{entry.name}</span>
                  <span class="search-result-kind">{entry.kind}</span>
                </div>
                <span class="search-result-module">{entry.module}</span>
              </a>
            </li>
          {/each}
        </ul>
      </div>
    </div>
    <nav class="sidebar-nav" bind:this={sidebarNavElement}>
      {#each navigationGroups as group, groupIndex (group.title ?? String(groupIndex))}
        {#if group.title !== undefined && group.title.length > 0}
          <h2 class="nav-group-title">{group.title}</h2>
        {/if}
        {#if group.links.length > 0}
          <ul class="nav-list">
            {#each group.links as link (link.href)}
              {@render navLinkItem(link)}
            {/each}
          </ul>
        {/if}
        {#if group.subgroups !== undefined}
          {#each group.subgroups as subgroup (subgroup.title)}
            <details
              class="nav-subgroup"
              open={isSubgroupOpen(subgroup)}
              ontoggle={(event: Event) => {
                handleSubgroupToggle(subgroup.title, event);
              }}
            >
              <summary class="nav-subgroup-title">{subgroup.title}</summary>
              <ul class="nav-list nav-sublist">
                {#each subgroup.links as link (link.href)}
                  {@render navLinkItem(link)}
                {/each}
              </ul>
            </details>
          {/each}
        {/if}
      {/each}
    </nav>
  </aside>
  <div
    id="sidebar-backdrop"
    class="sidebar-backdrop"
    class:nav-open={isDrawerOpen}
    aria-hidden="true"
    onclick={() => {
      isDrawerOpen = false;
    }}
  ></div>
  <button
    id="nav-fab"
    class="nav-fab"
    type="button"
    aria-label="Toggle navigation"
    aria-expanded={isDrawerOpen}
    onclick={() => {
      isDrawerOpen = !isDrawerOpen;
    }}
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
  {@render children()}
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
    color: var(--color-text);
    text-decoration: none;
  }

  .sidebar-header h1 a:hover {
    text-decoration: underline;
    text-underline-offset: 0.2em;
    text-decoration-thickness: var(--border-width-thin);
  }

  .sidebar-header h1 .active,
  .nav-list .active {
    color: var(--color-text);
    font-weight: var(--font-weight-bold);
    text-decoration: underline;
    text-underline-offset: 0.2em;
    text-decoration-thickness: var(--border-width-thin);
    cursor: default;
  }

  .sidebar-nav {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: var(--space-3) var(--space-4) var(--space-5);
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

  .nav-group-title:first-child {
    margin-top: var(--space-1);
  }

  .nav-list {
    list-style: none;
    padding: 0;
    margin: var(--space-1) 0 var(--space-2);
  }

  .nav-subgroup {
    margin: var(--space-1) 0;
  }

  .nav-subgroup-title {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-1) 0;
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text);
    line-height: var(--leading-normal);
    overflow-wrap: anywhere;
    cursor: pointer;
    list-style: none;
    user-select: none;
  }

  .nav-subgroup-title::-webkit-details-marker {
    display: none;
  }

  .nav-subgroup-title::before {
    content: "";
    display: inline-block;
    width: 0;
    height: 0;
    border-style: solid;
    border-width: var(--space-1) 0 var(--space-1) calc(var(--space-1) * 1.4);
    border-color: transparent transparent transparent var(--color-text-muted);
    transition: transform var(--duration-fast) ease;
    flex-shrink: 0;
  }

  .nav-subgroup[open] > .nav-subgroup-title::before {
    transform: rotate(90deg);
  }

  .nav-subgroup-title:hover {
    text-decoration: underline;
    text-underline-offset: 0.2em;
    text-decoration-thickness: var(--border-width-thin);
  }

  .nav-sublist {
    margin: var(--space-half) 0 var(--space-2) var(--space-1);
    padding-left: var(--space-3);
    border-left: var(--border-width-thin) solid var(--color-border);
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
    text-underline-offset: 0.2em;
    text-decoration-thickness: var(--border-width-thin);
  }

  /* Search & Overlay Popover */
  .search-box {
    position: relative;
  }

  .search-input {
    width: 100%;
    padding: var(--space-2) var(--space-3);
    border: var(--border-width-thin) solid var(--color-border);
    border-radius: 0;
    background: var(--color-background);
    color: var(--color-text);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    line-height: var(--leading-normal);
  }

  .search-input:hover,
  .search-input:focus {
    border-color: var(--color-border-strong);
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

  .search-results li + li {
    border-top: var(--border-width-thin) solid var(--color-border);
  }

  .search-result-link {
    display: block;
    padding: var(--space-2) var(--space-3);
    text-decoration: none;
    color: var(--color-text);
  }

  .search-result-link:hover,
  .search-result-link:focus-visible {
    background: var(--color-surface);
  }

  .search-result-link:hover .search-result-name {
    text-decoration: underline;
    text-underline-offset: 0.2em;
    text-decoration-thickness: var(--border-width-thin);
  }

  .search-result-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
  }

  .search-result-name {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
    font-weight: var(--font-weight-semibold);
    color: var(--color-accent);
    overflow-wrap: anywhere;
  }

  .search-result-kind {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--color-text-muted);
    line-height: var(--leading-normal);
    flex-shrink: 0;
  }

  .search-result-module {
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

  /* Main Content Column & Right TOC Sidebar (rendered by child view) */
  .layout :global(.content) {
    flex: 1;
    min-width: 0;
    max-width: var(--content-max-width);
    padding: var(--space-8) var(--space-10);
    container-type: inline-size;
    container-name: content;
  }

  .layout :global(.toc-sidebar) {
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

  .layout :global(.toc-sidebar .toc) {
    background: transparent;
    border: none;
    padding: 0;
    margin: 0;
  }

  @media (min-width: 1280px) {
    .layout :global(.content .toc-inline) {
      display: none;
    }

    .layout :global(.toc-sidebar) {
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

    .sidebar.nav-open {
      transform: translateX(0);
      visibility: visible;
      pointer-events: auto;
      transition:
        transform var(--duration-fast) linear,
        visibility 0s linear 0s;
    }

    .sidebar-backdrop.nav-open {
      display: block;
    }

    .nav-fab {
      display: inline-flex;
    }

    .layout :global(.content) {
      padding: var(--space-5) var(--space-5) var(--space-20);
    }
  }
</style>
