# Bundled Single-Driver LLVM Toolchain (`toolchain/`)

This directory contains the reproducible build, packaging, and runtime extraction
scripts for `ttunlov`'s bundled single-driver LLVM Clang + `lld` toolchain
([Architecture ADR 3](../docs/architecture/003-bundled-llvm-driver-and-zero-sdk-export-templates.md)).

## Contents

- `llvm-manifest.env` — Pinned LLVM version (`19.1.7`), source URL/SHA-256, and target list (`X86;AArch64;ARM`).
- `common.sh` — Shared shell helpers (manifest loader, usage printer, host OS/arch and CPU job detection, tool checks, and fail-fast SHA-256 verification/generation).
- `Dockerfile.builder` — Minimal Ubuntu 24.04 builder image with the packages required to compile LLVM and runtimes in a container.
- `build_llvm_driver.sh` — Builds the single-driver `llvm` binary (`-DLLVM_TOOL_LLVM_DRIVER_BUILD=ON`) with `clang` and `lld` flavors (`ld.lld`, `lld-link`, `ld64.lld`) plus Clang builtin headers (`lib/clang/<major>/include/`) and packages them into a zstd-compressed `.tar.zst` archive.
- `build_host_runtimes.sh` — Builds section-split static runtime archives (`libc++.a`, `libc++abi.a`, `libunwind.a`, `libclang_rt.builtins.a`) from the same pinned LLVM release for export templates.
- `extract_toolchain.sh` — Atomically extracts a `.tar.zst` toolchain archive into `~/.ttunlov/toolchain/<llvm-version>/` with SHA-256 verification.

## Usage

```bash
# Build and package the single-driver LLVM toolchain from source:
./toolchain/build_llvm_driver.sh --download

# Extract to ~/.ttunlov/toolchain/<llvm-version>/:
./toolchain/extract_toolchain.sh toolchain/dist/ttunlov-llvm-19.1.7-linux-x86-64.tar.zst
```
