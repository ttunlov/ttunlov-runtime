---
trigger: glob
globs: "**/*.html, **/*.htm, **/*.xhtml, **/*.svelte, **/*.vue, **/*.astro, **/*.hbs, **/*.tsx, **/*.jsx"
description: >-
  Enforces semantic, accessible Light DOM HTML conventions tailored to Dioxus
  Blitz (blitz-dom, html5ever, accesskit) across markup, templates, and docs.
---

# HTML Coding Conventions

Target Dioxus Blitz (`blitz-dom` + `html5ever` + `stylo` + `taffy` + `parley` + `accesskit`) with semantic, accessible Light DOM across HTML files, component templates, DOM builders, and fenced `html`/`svelte`/`tsx`/`jsx` Markdown blocks.

## Blitz Unsupported Features

| Unsupported HTML / DOM Feature                                                      | Blitz Limitation                              | Replacement                                                                                                                 |
| :---------------------------------------------------------------------------------- | :-------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------- |
| `<script>`, `javascript:` URLs, `on*` attrs (`onclick`)                             | Never executes inline scripts/string handlers | Framework bindings or programmatic `addEventListener()`.                                                                    |
| Custom Elements (`customElements.define`, `ElementInternals`, `:defined`, `:state`) | Absent in Blitz                               | Host framework components wrapping native HTML or `<template>` cloning.                                                     |
| Shadow DOM (`attachShadow`, `shadowrootmode`, `<slot>`, `::part`)                   | Absent in Blitz                               | Light DOM + framework slots/children, `@layer`/scoped CSS, custom props, `adoptedStyleSheets`.                              |
| Top-layer overlays (`<dialog>.showModal()`, `closedby`, `[popover]`, `::backdrop`)  | Absent in Blitz                               | Native host dialogs/menus, or Light DOM modals (`role="dialog"`, `aria-modal="true"`, focus trap/return, `inert` backdrop). |
| `<details>`/`<summary>` (`name` accordions, `::details-content`)                    | Minimal/unimplemented                         | `<button type="button" aria-expanded="..." aria-controls="...">` toggling `hidden`.                                         |
| `<video>`, `<audio>`, `<track>`, `<iframe>`, scripted `<canvas>`, `<datalist>`      | Absent in Blitz                               | `<img>`/inline `<svg>`, explicit listbox/select, or host GPU/media surfaces.                                                |
| Preload hints (`preload`, `fetchpriority`, `loading="lazy"`, `<picture>`/`srcset`)  | No browser preload scanner                    | Explicit `width`/`height` + CSS `aspect-ratio` on `<img>`; host-managed loading.                                            |

## Rules

- **Document root & structure:** Full documents start with `<!DOCTYPE html>`, `<html lang="en">` (plus local `lang` when differing), and `<meta charset="utf-8">`. Max **1 `<h1>`** per view (except active modal title); descend sequentially (`<h1>` -> `<h2>` -> `<h3>`). Use semantic landmarks (`<header>`, `<nav>`, `<main>`, `<aside>`, `<footer>`, `<section>`, `<article>`, `<search>`; max 1 top-level `<header>`, `<main>`, `<footer>`). Use `<ul>`/`<ol>`/`<dl>` for lists/definitions; keep DOM nesting lean.
- **Controls & booleans:** Use `<button>` for actions (always with explicit `type="button"|"submit"|"reset"`) and `<a href="...">` strictly for navigation—never click handlers on `<div>`/`<span>`/`<a href="#">`. Prefer native controls over `<div>` widgets (set `font: inherit; color: inherit;` when wrapping). Every interactive control requires an accessible name (visible label, `<label for>`, `aria-labelledby`, or `aria-label`). Write bare boolean attrs (`disabled`, `required`, `checked`, `readonly`, `hidden`, `inert`—omit when false).
- **Content & code blocks:** Use `<blockquote cite>` only for quotes, `<cite>` only for work titles (not authors), `<figure>`/`<figcaption>` only for captioned standalone units, `<code>` for inline code, and `<pre><code>` for code blocks. Scrollable `<pre>` blocks require `tabindex="0"`, `role="region"`, and `aria-labelledby`/`aria-label`.
- **Images & SVGs:** Always set explicit `width` and `height` on `<img>` (paired with `display: block`/`aspect-ratio`). Decorative `<img>` needs `alt=""`; decorative `<svg>` needs `aria-hidden="true" focusable="false"`. Informative `<img>` needs concise `alt`; informative standalone `<svg>` needs `role="img"` + `aria-label`/`aria-labelledby` (icon-only buttons put `aria-label` on `<button>` and `aria-hidden="true"` on `<svg>`).
- **Forms & validation:** Bind every control to `<label for>` (or wrap in `<label>`); group related controls in `<fieldset>`/`<legend>`; use `form="id"` if outside `<form>`. Pair semantic `type`, `inputmode`, and `autocomplete` (never `autocomplete="off"` on credentials/contacts/addresses). Custom form widgets dispatch `input` on live edits and `change` on commit, expose ARIA role/state on the focused element, and keep `id` references in the same Light DOM tree. Set `aria-invalid="false"|"true"` and include error `id` in `aria-describedby` **only while the error is visible**.
- **Disclosures, modals & focus:** Wrap accordion sets in `<section aria-label|aria-labelledby>`; place disclosure `<button>` _inside_ headings (`<h2><button ...>`), never nesting links/buttons inside triggers. Never use `title` for tooltips (use `aria-describedby` tooltip). Modals require `role="dialog"|"alertdialog"`, `aria-modal="true"`, `aria-labelledby`, visible Close button, `Escape` dismissal, and `inert` on background containers. Never use positive `tabindex`; use `0` for custom sequential controls and `-1` for programmatic `.focus()`. Never set `aria-hidden="true"`, `role="none"`, or `role="presentation"` on focusable elements or their ancestors. Move `.focus()` deterministically when opening modals or hiding/removing focused controls.
- **Templates & DOM updates:** Clone `<template>` fragments instead of per-item `innerHTML`; update live nodes in place so focus isn't lost; share styles via `document.adoptedStyleSheets`. Use `style="--var: ..."` only for dynamic data (never static styles or `on*` attrs). Never convey state by color alone; use one `aria-live="polite"` region for async status. Never add unprompted HTML build tools/polyfills.

## Verification

- Confirm zero unsupported Blitz HTML constructs, missing `<button type>`, missing `alt`/accessible names, positive `tabindex`, or `aria-hidden="true"` on focusable subtrees.
- `oxfmt --check <all-modified-paths...>` (and `oxfmt --stdin-filepath=snippet.html < snippet.html > /dev/null` for Markdown `html` blocks).
