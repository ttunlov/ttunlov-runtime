---
trigger: glob
globs: "docs/architecture/**/*.md, docs/milestones/**/*.md, docs/adr/**/*.md, docs/decisions/**/*.md, doc/arch/**/*.md"
description: >-
  Enforces Michael Nygard's five-section ADR template, monotonic numbering,
  prose voice, historical immutability, and decision-log synchronization.
---

# ADR Writing Convention

Author and maintain Architecture Decision Records in GitHub Flavored Markdown under the repo's ADR directory (`docs/architecture/`, or `doc/arch/adr-NNN.md` if none exists).

## Rules

- **Scope & length:** Record only architecturally significant choices affecting structure, non-functional characteristics, dependencies, interfaces, or construction techniques. Scope **1 cohesive decision per ADR**; target **1–2 pages (~250–600 words)**.
- **Numbering & index:** Match the directory's filename pattern (`001-<kebab-slug>.md`). Assign monotonic `max + 1`; **never** reuse, renumber, or delete numbers. Sync `index.md` / `README.md` in the same change. Never add unprompted ADR CLI configs (`.adr-dir`, etc.).
- **Prose voice & diagrams:** Write full-sentence paragraphs ("conversation with a future developer"); avoid telegraphic bullet fragments (use bullets only for complete sentences). Supported GitHub diagrams when genuinely helpful: `mermaid`, `geojson`, `topojson`, `stl`.
- **Exact five-section template (in exact order, no YAML frontmatter unless required):**
  1. `# ADR <N>: <Short Noun Phrase>` — unpadded integer + noun phrase naming the decision (never a question or imperative verb).
  2. `## Context` — 100% value-neutral prose describing forces in tension, viable alternatives, and constraints.
  3. `## Decision` — active-voice full sentences starting with `"We will ..."`, stating concrete boundaries, invariants, and exclusions.
  4. `## Status` — `Proposed`, `Accepted`, `Deprecated` (with brief retirement reason), or `Superseded by [ADR M](./<file>.md)`.
  5. `## Consequences` — full-sentence paragraphs covering positive, negative, and neutral trade-offs honestly.
- **Historical immutability:** Never rewrite `## Context`/`## Decision`/`## Consequences` of an `Accepted` ADR for substantive design reversals (minor typo/link fixes or brief cross-reference notes are fine). To reverse a decision, create `ADR M` referencing `[ADR N]` in `## Context`, and update `ADR N`'s `## Status` to `Superseded by [ADR M](./<file>.md)`.

## Verification

- Confirm exact 5-section template, active-voice `"We will ..."` decision, honest trade-offs, synchronized `index.md`, and valid relative links.
- Validate embedded `geojson`/`topojson`/code snippets via `oxfmt --stdin-filepath=...` (or `rustfmt` for Rust).
- `oxfmt --check <adr-paths...>` (must exit `0`).
