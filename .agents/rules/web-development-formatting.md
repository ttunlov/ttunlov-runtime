---
trigger: glob
globs: "**/*.ts, **/*.tsx, **/*.mts, **/*.cts, **/*.js, **/*.jsx, **/*.mjs, **/*.cjs, **/*.json, **/*.jsonc, **/*.json5, **/*.css, **/*.scss, **/*.less, **/*.pcss, **/*.postcss, **/*.html, **/*.htm, **/*.xhtml, **/*.md, **/*.markdown, **/*.mdx, **/*.yml, **/*.yaml, **/*.toml, **/*.graphql, **/*.gql, **/*.graphqls, **/*.vue, **/*.svelte, **/*.astro, **/*.hbs"
description: >-
  Enforces default oxfmt formatting across TS/JS, JSON, CSS, HTML, Markdown,
  YAML, TOML, GraphQL, and component templates.
---

# Web Development Formatting

Match default `oxfmt` formatting across web sources, configs, stylesheets, templates, and Markdown (including embedded fenced `ts`/`tsx`/`js`/`jsx`/`json`/`css`/`scss`/`html`/`yaml`/`toml`/`graphql` blocks).

## Rules

- **Width, indentation & whitespace:** Max **100 characters**; **2 spaces** (never tabs); **LF** (`\n`) endings; strip trailing whitespace; **1** trailing newline.
- **Semicolons, quotes & keys:** Always terminate statements with `;`. Use **double quotes** (`"..."`) for strings and HTML/JSX attrs (single quotes only when avoiding escapes). Quote object keys only when required (`as-needed`).
- **Commas, braces & wrapping:** Trailing commas (`all`) on every multi-line list; omit on single-line lists. Put **1 space** inside non-empty `{ ... }` (objects, destructuring, imports/exports) and **0 spaces** inside `{}`, `[...]`, `(...)`. Keep object literals single-line if <=100 chars and no newline after `{`; preserve multi-line if a newline follows `{`.
- **Arrows & operators:** Always parenthesize arrow params (`(item) => item.id`). Place binary/logical operators at the **end** of broken lines; lead ternary continuations with `?` and `:`.
- **HTML, JSX/TSX & templates:** Keep attributes on one line if the opening tag fits in 100 chars; otherwise 1 attribute per 2-space-indented line with closing `>`/`/>` on its own line aligned with `<`. Respect CSS `display` whitespace sensitivity. Indent `.svelte` `<script>`/`<style>` interiors by **2 spaces**; do not indent top-level `.vue` `<script>`/`<style>`.
- **Markdown:** Preserve existing prose line breaks (never hard-wrap prose). Pad/align GFM table columns with spaces; use `-` for bullets. Format embedded fenced code blocks and tagged `css`/`html`/`gql`/`graphql` template literals by Rules above.
- **Config files:** Never create `.oxfmtrc.json` or `.prettierrc` unless explicitly requested.

## Verification

- Check: `oxfmt --check <paths...>` (must exit `0`).
- Fix: `oxfmt <paths...>`.
- Markdown code blocks (`oxfmt` silently skips syntax-invalid fenced blocks): `oxfmt --stdin-filepath=snippet.ts < snippet.ts > /dev/null` (similarly `.css`/`.html`).
- `.svelte` interiors (if unchanged): format `<script lang="ts">`/`<style>` via `oxfmt --stdin-filepath=component.{ts,css}`, indent 2 spaces inside tags, and re-run `oxfmt <paths...>`.
