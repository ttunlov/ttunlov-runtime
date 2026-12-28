---
trigger: glob
globs: "**/*.css, **/*.scss, **/*.less, **/*.pcss, **/*.postcss, **/*.svelte, **/*.vue, **/*.astro, **/*.html, **/*.htm, **/*.xhtml"
description: >-
  Enforces modern CSS conventions tailored to Dioxus Blitz (stylo, taffy,
  parley, vello) across stylesheets, component styles, and Markdown examples.
---

# CSS Coding Conventions

Target Dioxus Blitz (`stylo` + `taffy` + `parley` + `vello`) with plain native CSS across stylesheets, `<style>` blocks, `CSSStyleSheet.replaceSync()`, and fenced `css` Markdown blocks.

## Blitz Unsupported Features

Never emit multi-browser `@supports` progressive-enhancement forks, duplicate fallbacks, `CSS.supports()` polyfills, or these unimplemented features:

| Unsupported Feature                                                               | Blitz Limitation                         | Replacement                                                                                                                |
| :-------------------------------------------------------------------------------- | :--------------------------------------- | :------------------------------------------------------------------------------------------------------------------------- |
| `subgrid`                                                                         | Unimplemented in `taffy` (Grid Level 1)  | Share tracks via custom properties or flatten into parent grid.                                                            |
| `@container`, `container-type`, `cq*` units                                       | Unimplemented in `taffy` / Blitz         | Intrinsic Grid/Flex (`auto-fit`, `minmax()`, `flex: 1 1 <basis>`) + `@media`; inherited custom props + `:where([data-*])`. |
| Multi-column (`columns`, `column-count`), Masonry                                 | Unimplemented in `taffy`                 | `display: grid` (`repeat(auto-fill, minmax(...))`; `dense` only on non-interactive items).                                 |
| Anchor positioning (`anchor-name`, `anchor()`), top-layer                         | Absent in Blitz                          | `position: fixed`/`absolute` with logical insets, or native host menus/dialogs.                                            |
| `@function --foo()`, `sibling-index()`, `sibling-count()`                         | Unshipped in `stylo`                     | Custom properties (`var()`) + 1-based `--sibling-index`/`--sibling-count` from templates with `calc()`/`sin()`/`cos()`.    |
| `interpolate-size`, `calc-size()`                                                 | Unimplemented in `stylo`                 | Animate measured pixel heights via Web Animations or transitions; use `min-content`/`max-content`/`fit-content`.           |
| `overflow-clip-margin`, `flex-wrap: balance`, `corner-shape`, `@supports at-rule` | Unimplemented in `vello`/`taffy`/`stylo` | Explicit padding or `overflow: visible` for shadow bleed, `flex-wrap: wrap`, standard `border-radius`.                     |

## Rules

- **Values & logical properties:** Prefer `currentColor`, `inherit`, `initial`, `unset`, `revert`, `revert-layer`, and `em`/`rem` over redundant custom properties. Default to logical properties (`inline-size`, `block-size`, `margin-inline`, `padding-block`, `inset-inline-start`, `border-inline-start`); use physical (`width`, `top`, `left`) only when geometry must not flip in RTL. Put palette colors, spacing, radii, and type scales in `:root` custom properties (inline trivial resets like `margin: 0` only).
- **Cascade, specificity & nesting:** Manage precedence with `@layer reset, base, theme, components, utilities;` and `:where()` (0 specificity)—never BEM (`block__elem--mod`) or universal `*` resets. Deduplicate selectors with `:is()`/`:where()` (never put pseudo-elements inside them). Use native `&` nesting sparingly for pseudo-states and local `@media`.
- **Selectors & `:has()`:** Exclude states upfront with `:not()` (`.button:hover:not(:disabled)`). Use `:nth-child(<An+B> of <selector>)` for filtered positional matching. Use `:has()` for child-state, content-presence, and invalid field-group styling (pair invalid state with visible error text referenced by `aria-describedby` only while invalid). Anchor `:has()` to the narrowest component container (never `body:has(...)` or `:root:has(...)`); never nest `:has()` or include pseudo-elements.
- **Tokens & theming:** Scale `:root` tokens to scope (1 flat tier for small apps; max 4 tiers: literal -> semantic -> UI surface -> component). Use inherited custom properties on containers for density/palette shifts and `:where([data-*])` for structural variations. Resolve `prefers-color-scheme: dark` and `[data-theme="dark"|"light"]` once onto `:root` tokens rather than duplicating component rules.
- **Layout (`taffy`):** Choose `flex` (1D content-first) -> `grid` (2D layout-first) -> `block`/inline (`parley` prose) -> `fixed`/`absolute` overlays. Prefer `min-content`/`max-content`/`fit-content`/`fr`/`minmax()`/`place-*`. Set `aspect-ratio` and `display: block` on `<img>`/`<svg>`.
  - _Flexbox:_ Use `flex: <grow> <shrink> <basis>` (never pair `flex-basis` with `width`/`inline-size`), `flex-wrap: wrap`, `gap`, `align-items: safe center`, `margin-inline-start: auto` (never `justify-self`), and `min-inline-size: 0` on text/code items. Never visually reorder focusable elements with `order` or `*-reverse`.
  - _Grid:_ Use `grid-template-areas` for named regions and `repeat(auto-fit|auto-fill, minmax(..., 1fr))` on containers with definite `inline-size`. Never apply `grid-auto-flow: dense` to interactive elements.
- **Responsive & fluid type:** Use `inline-size: 100%` (never `100vw`). Use `clamp(<min-rem>, <base-rem> + <vw-rate>, <max-rem>)` with **`<max-rem> <= 2.5 * <min-rem>`** (never bare `vw` `font-size`). Prefer intrinsic Grid/Flex over `@media` breakpoints.
- **Overflow & clipping:** Use `overflow-y: auto` (never `overflow: scroll`) + `overscroll-behavior: contain` on nested scroll panes. Use `overflow: clip` for pure visual clipping (never on `scrollTo()` targets). Multi-line clamp: `-webkit-line-clamp` + `display: -webkit-box` + `-webkit-box-orient: vertical` + `line-clamp` + `overflow: clip`. Keep `overflow: visible` or padding on shadowed wrappers.
- **Transforms & motion:** Use individual `translate`/`rotate`/`scale` (order: `translate -> rotate -> scale -> transform`) and declare base identity values (`scale: 1`, `translate: 0px 0px`, `rotate: 0deg`) on animated/hover elements to avoid stacking-context shifts. Pair collapsed states (`block-size: 0`/`opacity: 0`) with `visibility: hidden` (or `hidden`/DOM removal) and synced `aria-expanded`. Gate non-essential motion under `@media (prefers-reduced-motion: reduce)`.
- **Config files:** Never add unprompted CSS preprocessors, PostCSS configs, or bundler plugins.

## Verification

- Confirm zero unsupported Blitz CSS constructs remain.
- `oxfmt --check <all-modified-paths...>` (and `oxfmt --stdin-filepath=snippet.css < snippet.css > /dev/null` for Markdown/component `<style>` blocks).
