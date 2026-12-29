---
trigger: always_on
description: >-
  Enforces strict read-only immutability of vendor/ and reference-materials/,
  build-time-only patching via patches/<dep>/, and exclusion from tooling.
---

# Vendor Immutability & Build-Time Patch Policy

Treat `vendor/` (incorporated upstream Git submodules: `vendor/hermes`, `vendor/svelte`, `vendor/rsvelte`) and `reference-materials/` (non-incorporated specs, TC39 proposals, papers, reference implementations) as strictly **read-only**.

## Rules

- **Never modify `vendor/` or `reference-materials/`:** Do not create, edit, delete, format, lint, or patch files in place. `git -C vendor/<dep> status --porcelain` must stay empty at all times.
- **Sync via `just` only:** Use `just sync-vendor` (or targeted `just sync-vendor-hermes`, `just sync-vendor-rsvelte`, `just sync-vendor-svelte`) and `just sync-reference-materials`. Never write custom clone/download scripts.
- **Integrate vendored upstream:** Never hand-reimplement a vendored library/runtime/compiler in `crates/` or `stdlib/`. Never add `vendor/*` to root `[workspace].members`.
- **Patches live only in `patches/<dep>/`:** Prefer first-party adapters/bridges outside `vendor/` (`native/`, `crates/`, `stdlib/`). Only add/edit minimal, lexically ordered unified diffs in `patches/<dep>/` when unavoidable, and get user sign-off before introducing a new patch.
- **Apply patches only to gitignored scratch copies:** Build scripts (`native/hermes-bridge/build_hermes.sh`, `crates/ttunlov_compiler/build.rs`) must copy upstream (excluding `.git`) into a gitignored build dir (`native/hermes-bridge/.build/`, Cargo `OUT_DIR`) and apply `patches/<dep>/*.patch` with `GIT_CEILING_DIRECTORIES` set. Never commit patched vendor output trees.
- **Isolate conflicting Rust dependency trees:** Put conflicting vendored Rust crates (e.g., `vendor/rsvelte`) in a standalone `staticlib` bridge crate with its own `[workspace]`, `Cargo.lock`, and target dir (`target/rsvelte-bridge/`).
- **Exclude from tooling & sweeps:** Never run formatters (`oxfmt`, `cargo fmt`, `clang-format`, `shfmt`), linters (`oxlint`, `cargo clippy`), `ast-grep --update-all`, or `ttunlov api-reference` on `vendor/`, `reference-materials/`, or `patches/`. Scope searches to first-party dirs (`crates/`, `stdlib/`, `native/`, `examples/`, `docs/`) unless inspecting upstream read-only.

## Verification

- `git -C vendor/hermes status --porcelain`, `git -C vendor/svelte status --porcelain`, and `git -C vendor/rsvelte status --porcelain` are all empty.
- New/edited `patches/<dep>/*.patch` apply cleanly in a scratch copy (delete temp dirs in `/tmp`).
- `git status --short` shows zero patched vendor files.
