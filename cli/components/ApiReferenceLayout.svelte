<script lang="ts">
  import type { Snippet } from "svelte";
  import { getRouteContext } from "ttunlov:webapp/svelte";

  import { API_REFERENCE_RPC } from "../shared/api-reference/rpc.ts";
  import DocsShell from "./ui/DocsShell.svelte";

  interface Props {
    readonly children: Snippet;
  }

  // Browser-safe copy of grouping.ts's `rootRelativePrefix` (grouping.ts imports native-only `ttunlov:toolchain/symbols`).
  function computeRootRelativePrefix(relativeOutputPath: string): string {
    const depth = relativeOutputPath.split("/").length - 1;
    return depth <= 0 ? "./" : "../".repeat(depth);
  }

  function extractModulePath(parameters: unknown): string | undefined {
    const record = parameters as Readonly<Record<string, string | undefined>>;
    const rawModulePath = record["modulePath"];
    return typeof rawModulePath === "string" && rawModulePath.length > 0
      ? rawModulePath
      : undefined;
  }

  const { children }: Props = $props();
  const route = getRouteContext();
  const sections = await API_REFERENCE_RPC.getNavigation();

  // Compute the stylesheet href once at layout mount so cross-depth client-side
  // navigation never mutates `<link rel="stylesheet">` before `history.pushState`.
  const initialModulePath = extractModulePath(route.parameters);
  const initialRelativePath =
    initialModulePath === undefined || initialModulePath === "index"
      ? "index.html"
      : `${initialModulePath}.html`;
  const stylesheetHref = `${computeRootRelativePrefix(initialRelativePath)}assets/highlight.css`;

  const currentModulePath = $derived(extractModulePath(route.parameters));
  const isHomeActive = $derived(currentModulePath === undefined || currentModulePath === "index");
  const currentRelativePath = $derived(isHomeActive ? "index.html" : `${currentModulePath}.html`);
  const rootPrefix = $derived(computeRootRelativePrefix(currentRelativePath));
  const navigationGroups = $derived(
    sections.map((section) => ({
      links: section.links.map((link) => ({
        href: `${rootPrefix}${link.href}`,
        isActive: currentRelativePath === link.href,
        label: link.label,
      })),
      subgroups: section.subgroups?.map((subgroup) => ({
        links: subgroup.links.map((link) => ({
          href: `${rootPrefix}${link.href}`,
          isActive: currentRelativePath === link.href,
          label: link.label,
        })),
        title: subgroup.title,
      })),
      title: section.title,
    })),
  );
</script>

<DocsShell
  homeTitle="API Reference"
  homeHref={rootPrefix}
  {isHomeActive}
  {stylesheetHref}
  {navigationGroups}
  loadSearchIndex={() => API_REFERENCE_RPC.getSearchIndex()}
>
  {@render children()}
</DocsShell>

<style>
  :global(:root) {
    color-scheme: light dark;

    /* Color Palette (Quiet Reference: Flat Surfaces, Crisp 1px Borders, Zero Shadows) */
    --color-background: #ffffff;
    --color-sidebar: #f8f9fa;
    --color-overlay: #ffffff;
    --color-surface: #f6f8fa;
    --color-text: #1f2328;
    --color-text-muted: #59636e;
    --color-border: #d0d7de;
    --color-border-strong: #9aa4b0;
    --color-accent: #0969da;
    --color-scrim: rgba(31, 35, 40, 0.42);
    --color-experimental-text: #8250df;
    --color-experimental-background: #fbefff;
    --color-experimental-border: #c297ff;
    --color-alpha-text: #bc4c00;
    --color-alpha-background: #fff1e5;
    --color-alpha-border: #f0883e;
    --color-beta-text: #0969da;
    --color-beta-background: #ddf4ff;
    --color-beta-border: #54aeff;
    --color-danger-text: #cf222e;
    --color-danger-background: #ffebe9;
    --color-danger-border: #ff8182;

    /* Modular Type Scale (ratio 1.18 from 1rem base) */
    --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    --font-mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace;
    --type-scale: 1.18;
    --text-base: 1rem;
    --text-sm: calc(var(--text-base) / var(--type-scale));
    --text-xs: calc(var(--text-sm) / var(--type-scale));
    --text-lg: calc(var(--text-base) * var(--type-scale));
    --text-xl: calc(var(--text-lg) * var(--type-scale));
    --text-2xl: calc(var(--text-xl) * var(--type-scale));
    --text-code-ratio: 0.875em;
    --font-weight-semibold: 600;
    --font-weight-bold: 700;
    --leading-tight: 1.25;
    --leading-normal: 1.45;
    --leading-relaxed: 1.6;
    --tracking-tight: -0.015em;
    --tracking-wide: 0.06em;

    /* Spacing Scale (0.25rem / 4px base unit) */
    --space-unit: 0.25rem;
    --space-half: calc(var(--space-unit) * 0.5);
    --space-1: calc(var(--space-unit) * 1);
    --space-2: calc(var(--space-unit) * 2);
    --space-3: calc(var(--space-unit) * 3);
    --space-4: calc(var(--space-unit) * 4);
    --space-5: calc(var(--space-unit) * 5);
    --space-6: calc(var(--space-unit) * 6);
    --space-8: calc(var(--space-unit) * 8);
    --space-10: calc(var(--space-unit) * 10);
    --space-12: calc(var(--space-unit) * 12);
    --space-20: calc(var(--space-unit) * 20);

    /* Uniform 1px Border Width */
    --border-width-thin: 1px;

    /* Layout Dimensions & Motion */
    --sidebar-width: calc(var(--space-unit) * 70);
    --toc-width: calc(var(--space-unit) * 60);
    --content-max-width: calc(var(--space-unit) * 240);
    --duration-fast: 120ms;

    /* Z-Index Scale */
    --z-10: 10;
    --z-30: 30;
    --z-40: 40;
    --z-50: 50;
    --z-60: 60;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root) {
      --color-background: #0d1117;
      --color-sidebar: #11161d;
      --color-overlay: #1c222b;
      --color-surface: #161b22;
      --color-text: #e6edf3;
      --color-text-muted: #9198a1;
      --color-border: #3d4654;
      --color-border-strong: #586475;
      --color-accent: #58a6ff;
      --color-scrim: rgba(0, 0, 0, 0.58);
      --color-experimental-text: #d2a8ff;
      --color-experimental-background: rgba(163, 113, 247, 0.15);
      --color-experimental-border: rgba(163, 113, 247, 0.45);
      --color-alpha-text: #ffa657;
      --color-alpha-background: rgba(240, 136, 62, 0.15);
      --color-alpha-border: rgba(240, 136, 62, 0.45);
      --color-beta-text: #58a6ff;
      --color-beta-background: rgba(56, 139, 253, 0.15);
      --color-beta-border: rgba(56, 139, 253, 0.45);
      --color-danger-text: #f85149;
      --color-danger-background: rgba(248, 81, 73, 0.14);
      --color-danger-border: rgba(248, 81, 73, 0.45);
    }
  }

  :global(*),
  :global(*::before),
  :global(*::after) {
    box-sizing: border-box;
  }

  :global(body) {
    margin: 0;
    font-family: var(--font-sans);
    font-size: var(--text-base);
    line-height: var(--leading-relaxed);
    background: var(--color-background);
    color: var(--color-text);
  }

  :global(:focus-visible) {
    outline: var(--border-width-thin) solid var(--color-accent);
    outline-offset: var(--space-half);
  }

  /* Typography */
  :global(h1),
  :global(h2),
  :global(h3),
  :global(h4),
  :global(h5) {
    font-family: var(--font-sans);
    color: var(--color-text);
    line-height: var(--leading-tight);
    scroll-margin-top: var(--space-6);
  }
  :global(h1) {
    font-size: var(--text-2xl);
    font-weight: var(--font-weight-bold);
    letter-spacing: var(--tracking-tight);
    margin: 0 0 var(--space-4);
  }
  :global(h2) {
    font-size: var(--text-xl);
    font-weight: var(--font-weight-semibold);
    letter-spacing: var(--tracking-tight);
    margin: var(--space-8) 0 var(--space-3);
  }
  :global(h3) {
    font-size: var(--text-lg);
    font-weight: var(--font-weight-bold);
    margin: var(--space-6) 0 var(--space-2);
  }
  :global(h4) {
    font-size: var(--text-sm);
    font-weight: var(--font-weight-bold);
    color: var(--color-text);
    margin: var(--space-5) 0 var(--space-2);
  }
  :global(h5) {
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    color: var(--color-text-muted);
    margin: var(--space-4) 0 var(--space-2);
  }
  :global(p) {
    margin: 0 0 var(--space-3);
  }
  :global(a) {
    color: var(--color-accent);
    text-decoration: none;
  }
  :global(a:hover) {
    text-decoration: underline;
    text-underline-offset: 0.2em;
    text-decoration-thickness: var(--border-width-thin);
  }

  :global(code) {
    font-family: var(--font-mono);
    font-size: var(--text-code-ratio);
  }
  :global(h1 code),
  :global(h2 code),
  :global(h3 code) {
    font-size: inherit;
  }
  :global(:where(p, li:not(.toc li), td, th, .deprecated) > code),
  :global(:where(p, li:not(.toc li), td, th, .deprecated) a > code) {
    background: var(--color-surface);
    border: var(--border-width-thin) solid var(--color-border);
    padding: 0 var(--space-1);
    overflow-wrap: anywhere;
  }
  :global(pre) {
    background: var(--color-surface);
    border: var(--border-width-thin) solid var(--color-border);
    padding: var(--space-3) var(--space-4);
    margin: var(--space-3) 0 var(--space-4);
    overflow-x: auto;
    line-height: var(--leading-normal);
  }
  :global(pre code) {
    font-size: var(--text-sm);
  }

  /* Tables */
  :global(.table-wrap) {
    overflow-x: auto;
    max-width: 100%;
    margin: var(--space-3) 0 var(--space-5);
  }
  :global(table) {
    width: 100%;
    border-collapse: collapse;
    margin: 0;
    font-size: var(--text-sm);
    border: var(--border-width-thin) solid var(--color-border);
  }
  :global(th),
  :global(td) {
    border: var(--border-width-thin) solid var(--color-border);
    padding: var(--space-2) var(--space-3);
    text-align: left;
    vertical-align: top;
  }
  :global(th) {
    font-size: var(--text-xs);
    font-weight: var(--font-weight-semibold);
    background: var(--color-surface);
    color: var(--color-text);
  }
</style>
