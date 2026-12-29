# ADR 5: Immutable Git-Submodule Vendoring, Reference Materials, and Build-Time Patching

## Context

`ttunlov` integrates several large upstream codebases that are not consumed as standard crates.io libraries, including Static Hermes (`facebook/hermes`), the Svelte 5 runtime (`sveltejs/svelte`), and the Rust Svelte 5 compiler (`baseballyama/rsvelte`), alongside non-incorporated specifications, TC39 proposals, and reference RFC documents. Managing upstream code through ad-hoc clone scripts or partially reimplementing upstream components in first-party directories blurs the boundary between `ttunlov` and upstream code, invites accidental in-place edits or drift, and complicates reproducible version upgrades.

Two hosting models were weighed for in-tree external dependencies: custom fetch scripts with manifest files versus native Git submodules. Because Git forbids adding SHA-1 submodules inside a SHA-256 superproject, adopting native submodules requires keeping the superproject on SHA-1. Meanwhile, `native/hermes-bridge` wraps only a single C++ translation unit (`src/hermes_bridge.cpp`), making a separate bridge-level CMake build redundant when upstream Hermes is already built via CMake.

## Decision

We will isolate all incorporated external source dependencies under `vendor/` as strictly read-only, commit- or tag-pinned Git submodules inside a SHA-1 repository (`vendor/hermes`, `vendor/svelte`, `vendor/rsvelte`), synchronized exclusively through `just sync-vendor`. Non-incorporated specification repositories, TC39 proposals, papers, and SHA-256-verified non-Git RFC/reference documents live separately under `reference-materials/` (such as `reference-materials/msgpack`, `reference-materials/webref`, `reference-materials/proposal-*`, `reference-materials/cbor/`, `reference-materials/random/`, `reference-materials/hash/`, `reference-materials/identifiers/`, `reference-materials/encoding/`), synchronized exclusively through `just sync-reference-materials`. The root `.gitignore` ignores both `/vendor/` and `/reference-materials/` so untracked specification fetches stay out of `git status` while tracked submodules remain pinned in `.gitmodules`.

We will enforce a strict separation between immutable upstream trees, minimal patches, and first-party glue:

1. **Read-Only `vendor/` Submodules:** No build script, tool, formatter, linter, or developer workflow may modify files inside `vendor/`. `git -C vendor/<dep> status --porcelain` must remain empty at all times, and `vendor/*` crates are never added to the root `[workspace].members`.
2. **Exclusive `patches/<dep>/` Directory:** When an upstream modification is strictly unavoidable (such as `patches/hermes/hide-hermes-internal.patch`, `patches/hermes/avoid-libcxx-iostream.patch`, or `patches/svelte/000{1,2,3}-*.patch`), the change is stored exclusively as minimal, lexically sorted unified `.patch` files under `patches/<dep>/`.
3. **Build-Time-Only Patch Application:** Patches are applied strictly to gitignored temporary scratch copies during builds—`native/hermes-bridge/.build/hermes-src/` (guarded by a deterministic SHA-256 stamp over the pinned commit and sorted patch files) for Hermes, and Cargo's `OUT_DIR/svelte-src/` (under `target/`) for Svelte ([ADR 36](./036-vendored-rsvelte-compiler-svelte-5-runtime-and-multi-window-scoping.md))—using `GIT_CEILING_DIRECTORIES` so `git apply` never walks into the superproject `.git`. Patched upstream trees are never committed to the repository.
4. **Direct Bridge Compilation:** `native/hermes-bridge` compiles its single C++ shim (`src/hermes_bridge.cpp`) directly via `${CXX_BIN}` and `ar rcs` inside `native/hermes-bridge/build_hermes.sh` without a bridge-level `CMakeLists.txt`, reserving CMake strictly for upstream `vendor/hermes`.

## Status

Accepted

## Consequences

Upstream dependencies are pinned natively by Git, inspected cleanly in-tree, and upgraded mechanically by advancing a submodule pointer and re-verifying the small diff set in `patches/<dep>/`. Keeping patched trees strictly inside gitignored build outputs prevents accidental commits of modified upstream code and makes `git status` an immediate guardrail against vendor mutations.

On the negative side, contributors must run `just sync-vendor` after cloning, the superproject must remain on SHA-1 to interoperate with SHA-1 upstream submodules, and build scripts must copy or stage vendored trees into scratch directories whenever patches are applied.
