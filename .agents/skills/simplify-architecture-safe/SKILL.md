---
name: simplify-architecture-safe
description: >-
  Performs a thorough, read-only audit of the ttunlov Rust, C++/JSI,
  TypeScript, Svelte 5, and Blitz UI codebase to simplify, consolidate,
  refactor, or rewrite internal implementation details while strictly preserving
  all existing developer-facing features, CLI behavior, and public API
  contracts. Use when asked to safely clean up, simplify, or streamline
  internals without breaking user-facing behavior. Do not use for single-bug
  hotfixes, routine feature additions, or formatting-only tasks.
---

# Safe Internal Simplify & Refactor Audit

Find everywhere the requested scope carries unnecessary **internal** complexity, duplication, dead weight, leaky abstractions, or tangled plumbing—and propose simpler internal replacements through **internal rearchitecturing**, **rewriting**, **consolidating**, **refactoring**, or **deleting dead internals** while **strictly preserving all developer-facing features and public contracts**.

Treat all documented and observable developer-facing surfaces as **non-breaking invariants**, while treating private implementation details across Rust crates, C++ JSI glue, build scripts, and internal `stdlib/` helpers as completely open to aggressive simplification.

## Mode, Non-Breaking Contract & Hard Boundaries

1. **Read-only survey mode by default.** Inspect, trace, run read-only checks, verify, and report. Do not edit, format, delete, or generate source files, and do not mutate lockfiles (`Cargo.lock`) unless the user explicitly instructs you to execute specific findings.
2. **Zero breaking changes to developer-facing features.** Every proposal must preserve 100% of observable developer-facing behavior:
   - **CLI & Toolchain UX:** `ttunlov compile`, `ttunlov run`, `ttunlov bundle`, and `ttunlov symbolicate` subcommands, flags, target-resolution defaults, exit codes, and source-mapped `.ts`/`.svelte.ts`/`.svelte` diagnostics.
   - **Project & Module Contracts:** `ttunlov.toml` schema and `<PROJECT-ID>` derivation, `importmap.json` and browser-aligned local ESM resolution, and the locked `tsrs` strict TypeScript and Svelte 5 compiler profile.
   - **Public Runtime & UI APIs:** All `ttunlov:*` module exports, signatures, options, `Disposable` / `AsyncDisposable` lifecycles, and dedicated `Error` subclasses; all supported Web, ECMAScript, `Temporal`, and `Intl` globals (`DOMException` contracts); all `svelte` / `svelte/*` subpaths and runes; and Blitz `Window` / `Document` DOM, CSS, event, and Web Animations behavior.
   - **Artifacts & Persistent Stores:** Shipped executable/package formats (`.exe`, ELF, Mach-O, `.app`, `.apk`, `.aab`, `.ipa`) and on-disk user data compatibility (`localStorage`, `CacheStorage`).
3. **Internal boundaries are fair game.** Private `__native` bindings, `__boot(__native, entryId)` bootstrap internals, `ttunlov_app_config_t` generation (provided `shermes`/`Clang`/`lld` dead-stripping still works identically), `.ttunlov/cache/` keys, internal crate/module splits, C++ `native/hermes-bridge` helpers, and private `stdlib/` implementation code may be freely merged, rewritten, or deleted as long as developer-facing behavior does not change.
4. **Preserve security and platform invariants.** Reject or explicitly gate any internal simplification that weakens Blitz's zero-script / `blob:`-only UI sandbox, zero-GTK Linux linkage, single-thread `HermesRuntime` affinity, W^X / zero-JIT compliance, or link-time dead-code stripping of unused capability crates.

## Tooling Discipline

- Prefer built-in file-read tools and focused, single-purpose CLI binaries (`fd`, `rg`, `ast-grep`, `jq`, `yq`, `nm`, `readelf`, `ldd`, `head`, `tail`, `wc`, `sort`, `uniq`) with explicit, auditable flags. Always invoke `ast-grep` by full name (never `sg`, which maps to `/usr/bin/sg` on Linux).
- Run **one clear job per command** without `&&`/`;` chains, inline scripts (`python -c`, `node -e`, `bash -c`, `bash -lc`), temporary `.sh`/`.py`/`.ts` scripts, heredocs, command substitutions (`$(...)` or backticks), process substitutions, or shell backgrounding/`sleep` loops.
- Never auto-install missing tools or packages. If an optional CLI tool is absent, fall back to built-in file tools or standard coreutils and note the gap.
- Treat compiler, linter, and text-search hits as **leads, not proof**. Confirm real callers across `crates/ttunlov_*`, C++ `native/hermes-bridge`, macros, `build.rs`, `app_config.c` initializers, and `stdlib/` TS/Svelte/CSS consumers before reporting anything as dead or redundant.

## Workflow

Work through all five phases in order. Do not stop after finding a handful of easy local cleanups.

### Phase 1 — Map the System, Lock Public Surfaces & Gate Scope

1. Read governing docs ([spec.md](file:///var/mnt/STUFFS/Workspace/ttunlov/spec.md), `docs/api-reference/`, `docs/architecture/`, `docs/milestones/`), root and crate `Cargo.toml` manifests, `rust-toolchain.toml`, `build.rs` files, `native/hermes-bridge/` build configs, and `stdlib/` public `.d.ts` declarations to distinguish **locked developer-facing contracts** from **private implementation internals**.
2. Separate **authored source** (`crates/ttunlov_*`, `native/hermes-bridge/src`, `stdlib/`, `toolchain/*.sh`, `templates/*.sh`) from **generated, vendored, prebuilt, and build-output files** (`target/`, `native/hermes-bridge/.build/`, `native/hermes-bridge/dist/`, `toolchain/.src/`, `toolchain/dist/`, `templates/<platform>/`, `.ttunlov/`, and cloned reference repos). Never propose hand-editing generated artifacts—audit the generator, schema, or build script that produces them.
3. Map end-to-end internal flow across the `ttunlov` stack:
   - **CLI & AOT Pipeline (`crates/ttunlov_cli`, `crates/ttunlov_svelte_compiler`):** Manifest/import-map validation, `svelte2tsx` + `tsrs`, `svelte/compiler`, `rolldown` + `oxc_transformer`, OXC free-global tracking, `shermes`, `app_config.c`, bundled Clang/`lld`, `--embed-directory` `VFSAR`, and target packagers.
   - **Host Runtime & JSI Bridge (`crates/ttunlov_host_runtime`, `native/hermes-bridge`):** `ttunlov_app_config_t`, main-thread headless `tokio` vs `winit` GUI dispatch, `HermesRuntime` affinity, `__boot(__native, entryId)`, zero-copy `ArrayBuffer` / `HostObject` bridging, active-handle refcounting, and source-map stack rewriting.
   - **Native Capability Crates (`crates/ttunlov_{js,web,net,io,runtime,ui}_*`):** Domain-scoped crates, `lld` `--gc-sections` / `-dead_strip` registration, and platform-abstraction traits vs OS backends.
   - **Embedded Standard Library & UI (`stdlib/`, `stdlib/svelte/*`):** Private `__native` TS wrappers, pure-TS `ttunlov:shared/assets` and `ttunlov:app/svelte` internals, Web/ECMAScript shims, multi-window Svelte `mount()` scoping internals, and internal Blitz HTML/CSS plumbing.
4. Build a **Coverage Checklist** listing every crate, native bridge, script, and `stdlib/` partition in scope.
5. **Scope & Depth Gate:** Every partition marked `Checked` must have its key entrypoints, types, and cross-boundary contracts actually read—no drive-by guessing from filenames. If the full repo is too large to inspect thoroughly in a single context window without skimming:
   - If the user named a subsystem, audit that subsystem and its direct Rust/C++/TS boundaries completely.
   - If the user asked for the whole repo and it exceeds deep single-pass capacity, audit Wave 1 (highest-traffic core + Rust<->JSI<->`stdlib/` boundary) thoroughly now, mark remaining partitions `Pending (Wave 2..N)` in the Coverage Table, and state the exact wave breakdown rather than faking full coverage.

### Phase 2 — Read-Only Mechanical Discovery

Run whichever checks below exist in the workspace as **separate single-command invocations** (always in read-only / `--locked` mode):

- **Rust workspace checks:**
  - `cargo check --workspace --all-targets --locked`
  - `cargo clippy --workspace --all-targets --all-features --locked -- -W clippy::pedantic -D warnings`
  - `cargo fmt --all -- --check`
  - `cargo tree --workspace --duplicates --locked` to spot duplicate crate versions, overlapping internal dependencies, and heavy feature trees that can be trimmed without altering public behavior.
  - Keep Cargo lint nuances in mind: `[dev-dependencies]` are not checked by Cargo's unused-dependency lint; single-target flags like `--bin` or `-p` skip other dependency tables; and crates kept solely for feature activation or `app_config.c` registration can look unused at first glance. Manually inspect `[dev-dependencies]`, `[features]`, and `ttunlov_register_*` symbols (`nm -g --defined-only`, `readelf -Ws --wide`, `ldd`).
  - For binary crates (`src/main.rs` / `src/bin/*`), spot-check unused `pub` items via `--bins` only—never pair binary-only dead-code lints with `--all-targets` on library crates.
- **TypeScript, Svelte & formatting checks:**
  - `deno lint --rules-tags=recommended` (when Deno lints `stdlib/` or TS fixtures)
  - `oxfmt --check` on target TypeScript, Svelte, CSS, HTML, JSON, TOML, and Markdown paths (without `--write` or mutating files)
- **Targeted code scans (`fd`, `rg`, `ast-grep`):**
  - Debt markers: `TODO`, `FIXME`, `HACK`, `WORKAROUND`, `TEMP`, `LEGACY`, `DEPRECATED`, `compat`, `shim`, `polyfill`
  - Lint/type/safety escape hatches: `#[allow(`, `#[expect(`, `unsafe`, `@ts-ignore`, `@ts-expect-error`, `deno-lint-ignore`, `!important`
  - Structural hotspots: oversized files/functions, duplicated internal error/config conversions, pass-through internal wrappers, and internal barrel modules (`index.ts` / `mod.ts`)

### Phase 3 — Deep Partition-by-Partition Audit (Non-Breaking Lenses)

Inspect every active partition in your Coverage Checklist through all five lenses, filtering out any change that alters developer-facing behavior:

#### Lens 1 — Internal Boundaries, Crate Topology & Concept Count

- **Internal crate sprawl vs `lld` dead-stripping:** Identify internal helper micro-crates that split tightly coupled private code across false boundaries (forcing extra trait glue, orphan-rule newtypes, or conversions) and can be merged **without** increasing linked binary size or breaking capability-level `lld` dead-stripping.
- **Pass-through internal indirection:** Private wrapper structs, traits, interfaces, or adapters that forward calls 1:1 without enforcing invariants, isolating OS backends, or hiding real complexity.
- **Premature internal generics and registries:** Private traits/interfaces with only one real implementation (outside planned Phase 8 OS-backend traits), unused type parameters, internal builders replaceable by plain structs + `Default`, or dynamic registries holding fixed compile-time tables.
- **Parallel internal plumbing:** Duplicated internal config readers, path/URL normalizers, cache hashers, diagnostic formatters, or subprocess runners across `crates/ttunlov_cli`, `ttunlov_host_runtime`, and `stdlib/` that can share one implementation behind existing public APIs.
- **Duplicated internal state:** The same runtime truth mirrored across multiple private structs, maps, or Rust/C++/TS tables with manual synchronization code.

#### Lens 2 — Rust Toolchain, Host Runtime, C++ JSI & Build Internals

- **Ownership and concurrency:** Reflexive `Arc<Mutex<...>>`, `Arc<RwLock<...>>`, `Rc<RefCell<...>>`, or `.clone()` chains replaceable by single ownership, borrowing, arenas, or lock-free MPSC channels while preserving identical external concurrency/ordering semantics; locks held across `.await`; unbounded internal channels or caches.
- **Internal error plumbing and panics:** Redundant internal error enums, lossy string conversions between internal Rust layers before mapping to the public `DOMException` or `ttunlov:*` `Error` subclass, and `.unwrap()` / `.expect()` calls replaceable with clean typed propagation.
- **Unsafe, FFI, and JSI C++ glue:** `unsafe` blocks, `cxx` / `extern "C"` boundaries, and `native/hermes-bridge` C++ helpers wider than necessary, missing clear safety invariants, or replaceable with safe Rust / JSI primitives without changing JS-observable behavior.
- **Macros, `build.rs`, and Cargo features:** Custom proc-macros or `build.rs` codegen replaceable with plain functions, traits, static tables, or small `macro_rules!` blocks; unused internal Cargo feature flags; heavy dependency features (`"full"`) trimmable to the exact subset used.

#### Lens 3 — Private Rust <-> Static Hermes JSI & `stdlib/` Plumbing

- **Split internal contracts:** Hand-maintained private `__native` binding signatures, handle IDs, or internal constants duplicated across Rust, C, and `stdlib/*.ts` that can be unified or generated from one internal definition without touching public `.d.ts` signatures.
- **Private bridge overhead:** Chatty multi-call `__native` sequences, unnecessary intermediate string/JSON serialization, or avoidable buffer copies inside `stdlib/` wrappers that can be collapsed into single zero-copy JSI calls while preserving exact public return values and error types.
- **Unified spec-compliant resolvers:** Duplicated browser-ESM, `importmap.json`, or static worker `new URL(..., import.meta.url)` resolution logic across `tsrs`, `crates/ttunlov_cli`, and `rolldown` that can be consolidated into one shared Rust resolver enforcing the exact same developer-facing rules.
- **Centralized invariant enforcement:** Duplicated path-traversal, `blob:` URL validation, or main-thread affinity checks scattered across private helpers that can be consolidated at a single internal host boundary while throwing the exact same public error class.
- **Dead private boundary surface:** Unused `__native` functions, unreferenced internal `ttunlov_register_*` helpers, or dead private `stdlib/` exports with zero external or internal callers.

#### Lens 4 — Internal Svelte 5, Blitz UI & Stylesheet Plumbing

- **Shared `compile` / `run` / `bundle` pipeline internals:** Duplicated AST walks, source-map collapsing helpers, or `.svelte` pre-pass plumbing across CLI subcommands that can share one internal pipeline without changing any CLI flag or emitted artifact contract.
- **Internal `stdlib/` & `stdlib/svelte/*` cleanup:** Redundant private helper layers, dead internal polyfills for built-ins Static Hermes already provides identically, or convoluted internal `WeakMap`/`WeakSet` window-scoping plumbing that can be simplified while preserving 100% of public Svelte 5 and `ttunlov:app/*` behavior.
- **Internal CSS/HTML templates:** Over-complicated internal fallback stylesheets (such as Linux Blitz-rendered menu/dialog fallback styles) using `!important` or high-specificity chains replaceable with clean `@layer`, `:where()`, `:is()`, and custom properties that render identically in Blitz.

#### Lens 5 — Internal Workarounds, Stalled Refactors & Brittle Private Tests

- **Internal workarounds masking fixable root causes:** Retry loops, defensive clones, or internal translation shims compensating for an internal lifecycle or ownership bug that can be fixed cleanly at the source without changing public behavior.
- **Stalled internal migrations:** Old and new internal data structures or helper modules coexisting behind the same public API with adapter glue between them.
- **Tests coupled to private internals:** Unit tests asserting private struct layouts or internal helper call counts (rather than public API/CLI behavior) that block safe internal refactoring—propose rewriting those tests against stable public contracts alongside the internal cleanup.
- **Complexity displacement filter:** Reject any proposal that merely shifts complexity between Rust, C++, and TypeScript without reducing total internal states, types, or maintenance cost.

### Phase 4 — Verification, Non-Breaking Proof & Evidence Filter

Before including any finding, verify all five points ("no evidence or any breaking risk -> not a safe finding"):

1. **Exact coordinates:** Cite concrete file paths and line ranges (`crates/foo/src/bar.rs:84-142`, `stdlib/shared/assets.ts:30-95`).
2. **Traced consumers:** List all callers, trait impls, `app_config.c` / `__native` registrations, TS/Svelte imports, configs, and tests checked—including dynamic references (`serde` tags, macro expansions, JSI property names, CLI dispatch).
3. **Developer-facing invariance check:** Verify explicitly against `docs/api-reference/`, `docs/architecture/`, and existing tests that **zero** public TypeScript signatures, runtime semantics, error types, CLI flags/outputs, or file formats change. (If you uncover a high-value simplification that _would_ alter developer-facing behavior, do **not** put it in Prioritized Findings—list it separately in Section 6 under `Out-of-Scope Breaking Candidates` for `/simplify-architecture`.)
4. **Net reduction test:** State concretely which internal **types, layers, states, copies, dependencies, or lines of glue** disappear.
5. **Honest uncertainty:** If dynamic consumers or skipped targets prevent full proof of safety, place the item in Section 6 as an `Unverified Lead` rather than a confirmed safe finding.

### Phase 5 — Report Structure

Present one structured, sequentially numbered report so the user can approve, reject, or discuss safe items by number:

1. **Executive Diagnosis** — 3–6 concise bullets summarizing the main sources of internal-only complexity, duplication, and dead weight that can be removed with zero developer-facing impact.
2. **Coverage Table** — Every crate/package/subsystem from Phase 1 with status (`Checked`, `Partial`, `Pending Wave N`, or `Skipped`) and brief scope notes.
3. **Prioritized Safe Findings** — Numbered continuously (`1`, `2`, `3`, ...) from highest leverage to lowest, grouped under:
   - **Group A: Internal Subsystem Consolidations & Rewrites** (merging duplicated internal pipelines/resolvers or replacing tangled private subsystems behind stable public APIs)
   - **Group B: Internal Root-Cause Fixes & Workaround Removal** (fixing internal ownership/lifecycle flaws so defensive internal shims disappear without changing external behavior)
   - **Group C: Private Rust <-> C++/JSI <-> `stdlib/` Plumbing Cuts** (collapsing chatty `__native` bindings, redundant serialization/copies, and duplicated internal contracts)
   - **Group D: Dead Internal Surface & Dependency Trimming** (unused private functions, dead `__native` bindings, redundant Cargo feature flags, and unused internal dependencies)
   - **Group E: Local Internal Refactors** (ownership/locking cleanup, narrower `unsafe` blocks, internal error-enum simplification, and private test decoupling)

   Include these fields for **every** numbered finding:
   - **Location:** exact `path:line-line` range(s)
   - **Action:** `Consolidate` | `Rewrite Internals` | `Delete Dead Internal` | `Refactor`
   - **Impact / Effort:** `High | Medium | Low` for each
   - **Supersedes:** finding number(s) eliminated if this item is done first (or `None`)
   - **Internal problem:** concrete diagnosis of what is redundant, over-engineered, or fragile internally today
   - **Consumers verified:** callers, bindings, configs, and tests checked
   - **Target internal design:** specific, simpler internal replacement (naming the private types, helpers, or modules to merge/remove)
   - **Public contract invariance:** explicit confirmation of which public API/CLI/sandbox/link-stripping invariants touch this code and why observable developer-facing behavior remains 100% unchanged
   - **Verification check:** smallest build/test/symbol command to prove behavioral equivalence once implemented

4. **Recommended Safe Execution Order** — A short dependency-ordered sequence showing which internal consolidations or dead-code cuts to land first so superseded local refactors are skipped.
5. **Justified Internal Complexity (Keep As-Is)** — Non-obvious internal complexity you inspected that genuinely earns its keep (`lld` dead-stripping crate splits, `blob:`-only Blitz sandbox guards, zero-copy JSI buffer borrowing, Phase 8 OS-backend traits, or spec edge cases), with a one-line reason each.
6. **Blind Spots, Unverified Leads & Out-of-Scope Breaking Candidates** — Unchecked waves, unconfirmed dynamic leads, and (briefly noted, never mixed into Section 3) any high-leverage simplifications noticed during the audit that would require a breaking developer-facing change via `/simplify-architecture`.

Stop after delivering the report and wait for the user to choose which numbered safe items (or next wave) to act on.

### Post-Execution Summary (When Approved Findings Are Executed)

Before editing any files for approved findings, record exact baseline line counts (`wc -l`) for all target files. After implementing the user-selected safe findings and running verification, always end your final response with a **Net Lines Added, Removed, and Changed Breakdown** table reporting:

- Per modified, created, and deleted file: **lines added (`+`)**, **lines removed (`-`)**, **lines changed**, and **net line delta** (for example `+42 / -118 / ~19 changed (net -76 lines)`).
- Category subtotals (for example, modified implementation files, newly created internal helpers, deleted dead internals, and modified/created tests) plus the **grand total** lines added, removed, changed, and net delta across all touched files.
- Use `git diff --numstat` (or `git diff --shortstat`) when files are tracked, or exact before/after `wc -l` counts when files are untracked.
