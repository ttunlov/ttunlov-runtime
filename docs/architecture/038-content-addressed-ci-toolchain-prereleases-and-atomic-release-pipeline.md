# ADR 38: Content-Addressed CI Toolchain Prereleases and Atomic Release Pipeline

## Context

Building `ttunlov` from a clean CI runner requires two heavy native compilation stages before any Rust or TypeScript code can be linked: compiling the bundled single-driver LLVM toolchain and static C++ host runtimes (`toolchain/`, 60–120 minutes and ~35 GB peak disk on standard 4-vCPU runners), and compiling Static Hermes plus `libhermes_bridge.a` against that exact LLVM and `libc++` ABI (`native/hermes-bridge/`, 15–30 minutes). Rebuilding either stage on every release tag makes releases slow and fragile, while storing multi-hundred-megabyte prebuilt toolchains in GitHub Actions caches or workflow artifacts hits free-organization storage caps and 7–90 day expiration limits.

At the same time, publishing release binaries directly from parallel matrix build jobs risks race conditions on `gh release create`, exposes half-populated releases to end users if one platform fails, and grants unnecessary `contents: write` permissions to build steps.

## Decision

We will store prebuilt LLVM and Static Hermes toolchains as content-addressed GitHub Prereleases keyed by Git tree and submodule hashes, compose them sequentially via reusable workflows, and publish consumer-facing `v*` releases atomically from draft.

Three shared local composite actions under `.github/actions/` establish a single source of truth across all workflows:

1. **`.github/actions/resolve-toolchain`:** Computes `ttunlov-toolchain-llvm-<12-hex>` from `git ls-tree HEAD` over `toolchain/{llvm-manifest.env,common.sh,build_llvm_driver.sh,build_host_runtimes.sh}` (so documentation edits never trigger an LLVM rebuild, and shallow `fetch-depth: 1` checkouts remain deterministic). Computes `ttunlov-toolchain-hermes-<12-hex>` from `llvm_tag` combined with `HEAD:vendor/hermes`, `HEAD:patches/hermes`, and `HEAD:native/hermes-bridge` so any LLVM/`libc++` ABI change automatically invalidates Hermes. Queries `gh release view` per target in `targets_json` and emits `missing_matrix` containing only platforms whose required archives or `.sha256` sidecars are absent.
2. **`.github/actions/setup-toolchains`:** Downloads, verifies SHA-256 sidecars, and extracts the prebuilt LLVM driver (via `toolchain/extract_toolchain.sh`), static C++ host runtimes, and optional Static Hermes `dist/` archive.
3. **`.github/actions/publish-release`:** Creates or updates a GitHub Release in a single post-matrix job (`permissions: contents: write`), uploads all collected assets with `--clobber`, optionally generates a combined `SHA256SUMS.txt`, and supports atomic draft publication (`--draft` → upload → `--draft=false`).

The release pipeline under `.github/workflows/` runs in strict dependency order:

```mermaid
flowchart LR
  L["toolchain-llvm.yml (ttunlov-toolchain-llvm-HASH)"] --> H["toolchain-hermes.yml (ttunlov-toolchain-hermes-HASH)"]
  H --> B["release.yml: build (matrix, contents: read)"]
  B --> P["release.yml: publish (draft -> upload -> publish)"]
```

- **`toolchain-llvm.yml`** and **`toolchain-hermes.yml`** support both manual `workflow_dispatch` (with `force_rebuild`) and `workflow_call`, returning their resolved release tags. Both reclaim unused runner SDKs via `.github/actions/free-disk-space` before building. `toolchain-llvm.yml` passes `--release` to `build_llvm_driver.sh` and `build_host_runtimes.sh` and prunes `toolchain/.build/llvm-driver-release` and `toolchain/.build/llvm-runtimes-release` to stay within standard runner disk limits; `toolchain-hermes.yml` invokes `just build-hermes-release`.
- **`release.yml`** triggers on `push: tags: ["v*"]` (and `workflow_dispatch` with `dry_run: true` by default), runs `.github/actions/free-disk-space`, pins `TTUNLOV_RUST_NIGHTLY` (overriding `justfile`'s default `nightly` for `build-host-template-release`), invokes `just assemble-template-release`, `just build-cli-release` (including `build-bootstrap-release`), `just package-template`, and `just package-cli`, stages inter-job artifacts with `retention-days: 1`, and publishes `ttunlov-cli-*`, `ttunlov-template-*` (with bare-basename `.sha256` sidecars), and `SHA256SUMS.txt` atomically once all matrix builds succeed.

## Status

Accepted

## Consequences

Normal `v*` releases skip both LLVM and Static Hermes compilation in seconds and download verified prebuilt toolchains from non-expiring GitHub Prereleases without consuming Actions cache or long-term artifact quota. Historical `v*` tags remain reproducible because old `ttunlov-toolchain-llvm-<hash>` and `ttunlov-toolchain-hermes-<hash>` prereleases are never overwritten unless `force_rebuild` is explicitly requested, and end users never observe a partial release.

Because prebuilt toolchains live as GitHub Prereleases, each change to `toolchain/` or Hermes creates a new `toolchain-*` tag in the repository; keeping LLVM pinned minimizes tag churn and avoids multi-hour rebuilds. Adding future platform targets (`linux/arm64`, `macos/arm64`, `windows/x86-64`) requires appending target entries to `targets_json` and `release.yml`'s build matrix while preserving the existing resolution, setup, and race-free publish structure.
