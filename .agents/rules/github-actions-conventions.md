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
  - Store heavy native builds (LLVM, Static Hermes) as GitHub Prereleases (`ttunlov-toolchain-llvm-<12-hex>`, `ttunlov-toolchain-hermes-<12-hex>`) rather than ephemeral Actions caches.
  - Compute tags in `.github/actions/resolve-toolchain` using Git tree/gitlink hashes (`git ls-tree HEAD` / `git rev-parse HEAD:<path>`) so shallow `fetch-depth: 1` checkouts stay deterministic and doc edits do not trigger rebuilds.
  - Reuse `.github/actions/setup-toolchains` and `.github/actions/publish-release` instead of duplicating `gh release download`/`create`/`upload` blocks.
  - Publish all GitHub Releases (including toolchain prereleases) as drafts first (`--draft` → upload all assets → `--draft=false`) so GitHub Immutable Releases never reject uploads.
- **YAML & inner bash consistency:**
  - Spell identifiers in full (`architecture`, `files_directory`, `generate_checksums`, `version` — never `arch`, `dir`, `sums`, `ver`).
  - Pass `matrix.*` and `inputs.*` into `run:` scripts via `env:` blocks rather than inline `${{ ... }}` interpolation.
  - Use multi-line `if`/`case` blocks; never end a `bash -euo pipefail` script with `[[ cond ]] && cmd` (a false condition exits `1`).
  - Write `description:` fields and step `name:` values in imperative sentence case without trailing periods; write release `notes:` as complete sentences with trailing periods.

## Verification

- `oxfmt --check --disable-nested-config .github/` exits `0`.
- `yq -e '.' <file>` exits `0` on every modified workflow and composite action.
