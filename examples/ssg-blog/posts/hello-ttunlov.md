Every route in this blog is authored as a Svelte 5 view backed by a Markdown file. No external JavaScript build tool is required.

## Two output modes

- SSG mode prerenders the feed and every `/posts/:slug` route into static HTML files.
- Hybrid MPA mode server-renders on demand and hydrates with a precompiled client bundle.

> CSS in this example is strictly for layout—spacing, grid columns, and alignment—with no visual theme.
