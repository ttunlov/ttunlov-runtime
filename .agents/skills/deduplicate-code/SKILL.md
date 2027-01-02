---
name: deduplicate-code
description: >-
  Performs a thorough, read-only audit of the ttunlov codebase to find, locate,
  and identify duplicate or similar code that can be deduplicated by extracting
  into a new or existing module or namespace—including proposing new public
  modules or API changes when consolidation warrants it. Use when asked to find
  duplication, deduplicate helpers, consolidate repeated patterns, or extract
  shared modules. Do not use for single-bug hotfixes, routine feature additions,
  or formatting-only tasks.
---

# Code Duplication Audit

Find, locate, and identify everywhere the requested scope contains duplicate or similar enough code that can be deduplicated by extracting it into a **new or existing module or namespace**—including proposing new public modules, shared `<namespace>/_internal/<topic>.ts` helpers, module-local helpers, or API evolutions when consolidation meaningfully reduces duplication.

Do **not** treat existing boundaries or public shapes as untouchable when two subsystems clearly repeat the same concept. Always distinguish genuine duplication from superficial lookalikes whose specs or runtime constraints intentionally differ.

## Mode & Authority

1. **Read-only survey mode by default.** Inspect, cross-check, verify, and report. Do not edit, create, format, or delete files unless the user explicitly approves specific numbered findings.
2. **Propose the right extraction home.** For every finding, recommend the cleanest destination:
   - Reuse an **existing** `ttunlov:*` stdlib module or `cli/shared/*` utility.
   - Extract into a **new public module or namespace** when the concept is general, reusable across multiple domains, and clean to expose.
   - Extract into a **namespace-scoped `_internal/<topic>.ts`** (for example `stdlib/<domain>/_internal/<topic>.ts` or `stdlib/test/_internal/<topic>.ts`) when the logic is shared only among sibling modules and does not warrant public API surface.
   - Extract into a **module-local helper** when duplication exists only inside a single file.
3. **Surface breaking or API-shaping proposals plainly.** When deduplication introduces a new public module, widens/changes an existing signature, or alters edge-case behavior, state that explicitly so the user can approve, adjust, or skip it.

## Tooling Discipline

- Prefer built-in file-read tools and focused, single-purpose CLI binaries (`fd`, `rg`, `ast-grep`, `wc`) with explicit, auditable flags. Always invoke `ast-grep` by full name (never `sg`).
- Run **one clear job per command** without `&&`/`;` chains, inline scripts (`python -c`, `node -e`, `bash -c`, `bash -lc`), temporary scripts, heredocs, command substitutions (`$(...)` or backticks), or shell backgrounding/`sleep` loops.
- Exclude `vendor/`, `reference-materials/`, `patches/`, generated build outputs (`target/`, `dist/`, `.ttunlov/`), and ambient declaration files (`*.d.ts`) from duplication scans unless checking public contracts.
- Never report trivial 1–2 line idioms or guesses from filenames—read every cited implementation before listing it.

## Workflow

Work through all four phases in order.

### Phase 1 — Map Scope & Existing Shared Primitives

1. Enumerate all authored source files in the requested scope (`stdlib/`, `cli/`, `crates/`, etc.) and separate **implementation files** from **test files (`*.test.ts`)**.
2. Inventory existing shared modules already available in the repository (`stdlib/bytes/*`, `stdlib/encoding/*`, `stdlib/math/*`, `stdlib/text/*`, `stdlib/async/*`, `stdlib/shared/*`, `stdlib/platform/*`, `stdlib/*/_internal/*`, `cli/shared/*`, `cli/testing/*`) so you immediately recognize hand-rolled reimplementations of existing primitives.
3. Build a **Coverage Checklist** of every directory or subsystem in scope. Every partition marked `Checked` must have its implementation files actually inspected.

### Phase 2 — Deep Deduplication Audit (Four Lenses)

Inspect every partition in scope through all four lenses:

#### Lens 1 — Reimplementations of Existing Stdlib or Shared Utilities

- Hand-rolled helpers that duplicate functions already exported by `ttunlov:*` modules or `cli/shared/*` (for example: binary/buffer concatenation, stream draining, text/encoding transforms, clamping/math, path normalization, slugifying, entity escaping, formatting, or listener/disposable management).
- Repeated boilerplate across `cli/commands/*.ts` or `cli/components/*.svelte` that belongs in `cli/shared/*`.

#### Lens 2 — Cross-File Duplicate & Near-Duplicate Helpers

- Exact or structurally identical functions repeated across 2+ files (differing only by a parser callback, format name, error constructor, predicate, or target field).
- Sibling modules in the same namespace repeating identical setup, validation, framing, channel initialization, or decoding envelopes.
- Repeated type aliases or structural contracts declared independently across multiple sibling files.

#### Lens 3 — Intra-Module Duplication

- Substantive repeated blocks inside a single file (such as mirrored read/write validation, bounds checks, error-outcome builders, or duplicated branch bodies) that collapse cleanly into a module-local helper.

#### Lens 4 — Test Suite Duplication (`*.test.ts`)

- Copy-pasted test utilities (stream readers/collectors, deferred/delay helpers, binary/path locators, fixture builders) repeated across multiple `*.test.ts` files.
- Near-identical contract test suites repeated across sibling format or backend test files that can be parameterized into a shared contract runner while keeping format-specific edge cases local.
- Always keep test-only findings in a **separate section** from implementation findings.

### Phase 3 — Constraint & False-Duplicate Filter

Before including any finding, verify all five checks ("no verification, no finding"):

1. **Exact coordinates:** Cite concrete file paths, line ranges, and symbol names for every duplicate site.
2. **Spec-divergence check:** Confirm the duplicates actually share the same semantics. If two lookalikes implement intentionally different specs (such as different character sets, strict vs lenient error handling, or different escaping rules), either flag the divergence explicitly or reject merging them into a flag-heavy megafunction.
3. **Browser portability & capability isolation:** Pure-TypeScript stdlib modules must never gain native host-bridge or `__ttunlov_*` global dependencies through extraction. Keep native bridge helpers lazy (`/* #__PURE__ */`) or isolated from pure browser-portable helpers.
4. **Boot order & circularity check:** For early `stdlib/web/*` boot shims, verify that importing a `ttunlov:*` module will not create a circular dependency (for example, a Web global shim importing a module built on that same global) or trigger eager top-level evaluation of an uninstalled global or host channel.
5. **Conventions check:** Never propose `index.ts` barrel files or top-level `_*.ts` private files (`_internal.ts`, `_helpers.ts`)—use `<namespace>/_internal/<topic>.ts` for shared internal helpers, and ensure any exported signatures in `_internal/*` avoid leaking internal-only ambient types (so `isolatedDeclarations` and `exactOptionalPropertyTypes` pass cleanly).

### Phase 4 — Report Structure

Present one structured, sequentially numbered report so the user can approve, reject, or discuss items individually:

1. **Implementation Findings** — Ranked from highest to lowest net impact (`1`, `2`, `3`, ...), each with:
   - **Title:** concise name of the duplication
   - **Locations:** exact `path:line-line` ranges and symbol names
   - **Duplication summary:** what is duplicated and any subtle behavioral differences to preserve
   - **Proposed target:** exact existing module/function, `<namespace>/_internal/<topic>.ts`, module-local helper, or proposed new public module/namespace
   - **API / contract impact:** `None (internal)` or explicit description of any new public module/signature/behavior change
   - **Estimated net LOC saved**
2. **Test Suite Findings (`*.test.ts`)** — Numbered separately (`T1`, `T2`, `T3`, ...) with the same fields.
3. **Excluded / Non-Actionable Lookalikes** — Brief list of notable near-duplicates inspected and intentionally kept separate (spec divergence, circular boot dependency, or tree-shaking isolation) with a one-line reason each.

Stop after delivering the report and wait for the user to approve which items to execute.

### Post-Execution Summary (When Approved Findings Are Executed)

Before editing any files for approved findings, record exact baseline line counts (`wc -l`) for all target files. After implementing, registering any new modules in the compiler/docs config, formatting, linting, rebuilding, and running the affected test suites, always end your final response with a **Net Lines Added, Removed, and Changed Breakdown** table reporting:

- Per modified, created, and deleted file: **lines added (`+`)**, **lines removed (`-`)**, **lines changed**, and **net line delta** (for example `+42 / -118 / ~19 changed (net -76 lines)`).
- Category subtotals for modified implementation files, modified test files, newly created `_internal/*` modules, and newly created public modules/tests.
- Both the **deduplication-only net delta** and the **grand total** lines added, removed, changed, and net delta across all touched files.
- Use `git diff --numstat` (or `git diff --shortstat`) when files are tracked, or exact before/after `wc -l` counts when files are untracked.
