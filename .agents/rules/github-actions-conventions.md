---
trigger: glob
globs: ".github/**/*.{yml,yaml}"
description: >-
  Enforces GitHub Actions workflow structure, content-addressed toolchain
  prereleases, least-privilege permissions, shared composite actions, and
  consistent bash/YAML conventions.
---

# GitHub Actions Conventions

Keep `.github/workflows/` and `.github/actions/` minimal, uniform, deterministic, and safe for free-organization storage limits.

## Rules

- **Workflow defaults & permissions:**
  - Set `permissions: contents: read` at the workflow root; grant `contents: write` only to dedicated post-matrix `publish` jobs (or `uses:` reusable workflow calls that publish). Never call `gh release create` inside a parallel matrix `build` job.
  - Set `defaults.run.shell: bash -euo pipefail {0}` at the top of every workflow instead of repeating `shell: bash` and `set -euo pipefail` in individual steps.
  - Keep inter-job workflow artifacts short-lived (`retention-days: 1`).
- **Prebuilt native toolchains via content-addressed prereleases:**
  - Store heavy native builds (LLVM, Static Hermes) as profile-suffixed GitHub Prereleases (`ttunlov-toolchain-llvm-<12-hex>-<debug|release>`, `ttunlov-toolchain-hermes-<12-hex>-<debug|release>`) rather than ephemeral Actions caches.
  - Compute tags via `just resolve-toolchain-tag` in `.github/actions/resolve-toolchain` using Git tree/gitlink hashes (`git ls-tree HEAD` / `git rev-parse HEAD:<path>`) so shallow `fetch-depth: 1` checkouts stay deterministic and doc edits do not trigger rebuilds. Pass typed scalar inputs (`platform`, `architecture`, `runner`) rather than JSON-encoded strings.
  - Reuse `.github/actions/free-disk-space`, `.github/actions/setup-rust-workspace`, `.github/actions/setup-toolchains`, `.github/actions/publish-release`, `.github/actions/setup-ttunlov`, `.github/actions/setup-ttunlov-template`, and `.github/actions/_shared/download_release_archive.sh` instead of duplicating cleanup, Rust toolchain/cache setup, or `gh release download`/`create`/`upload` blocks. Default `token` inputs to `${{ github.token }}` and pass `--repo "${GITHUB_REPOSITORY}"` on `gh release` calls so `publish` jobs avoid unnecessary repository checkouts.
  - Publish only CLI and export template archives in `v*` releases (never toolchain archives), and publish all GitHub Releases (including toolchain prereleases) as drafts first (`--draft` → upload all assets → `--draft=false`) so GitHub Immutable Releases never reject uploads.
- **`justfile` delegation & runner hygiene:**
  - Delegate multi-step build, packaging, check, lint, format, test, and tag-hashing logic to `justfile` recipes instead of embedding complex bash scripts in YAML.
  - Sync only the vendor submodules each workflow compiles (`just sync-vendor-rsvelte sync-vendor-svelte` in `ci.yml`/`release.yml`; `just sync-vendor-hermes` in `toolchain-hermes.yml`).
  - Keep CI builds on the default debug profile (`ci.yml` passes `profile: debug` to toolchain workflows and runs `build-template` / `build-cli` without `rust-src`) and explicitly opt into `profile: release` / `*-release` / `--release` in `release.yml`.
  - Single-source the pinned `TTUNLOV_RUST_NIGHTLY` toolchain inside `.github/actions/setup-rust-workspace` (never install a redundant `stable` toolchain), and never `apt-get install` packages already preinstalled on `ubuntu-24.04` runners (`cmake`, `ninja`, `pkg-config`, `zstd`, `llvm`, `lld`, `python3`, `xz-utils`, `binutils`).
- **YAML & inner bash consistency:**
  - Spell identifiers in full (`architecture`, `files_directory`, `generate_checksums`, `version` — never `arch`, `dir`, `sums`, `ver`).
  - Pass `matrix.*` and `inputs.*` into `run:` scripts via `env:` blocks rather than inline `${{ ... }}` interpolation.
  - Use multi-line `if`/`case` blocks; never end a `bash -euo pipefail` script with `[[ cond ]] && cmd` (a false condition exits `1`).
  - Write `description:` fields and step `name:` values in imperative sentence case without trailing periods; write release `notes:` as complete sentences with trailing periods.

## Verification

- `just check-format-web` exits `0`.
- `yq -e '.' <file>` exits `0` on every modified workflow and composite action.
