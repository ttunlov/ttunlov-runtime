set shell := ["bash", "-euo", "pipefail", "-c"]

# Toolchain & host
llvm_version := "19.1.7"
export TTUNLOV_VERSION := `if [[ -n "${TTUNLOV_VERSION:-}" ]]; then printf '%s' "${TTUNLOV_VERSION}"; elif tag=$(git describe --tags --exact-match --match 'v*' 2>/dev/null); then printf '%s' "${tag#v}"; else git rev-parse --short HEAD; fi`
toolchain_root := justfile_directory() + "/toolchain/dist/llvm"
export CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUSTFLAGS := if env("CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUSTFLAGS", "") != "" { env("CARGO_TARGET_X86_64_UNKNOWN_LINUX_GNU_RUSTFLAGS") } else if path_exists(toolchain_root + "/bin/ld.lld") == "true" { "-C link-arg=-B" + toolchain_root + "/bin -C link-arg=-fuse-ld=lld" } else if `command -v ld.lld >/dev/null 2>&1 && echo yes || echo no` == "yes" { "-C link-arg=-fuse-ld=lld" } else { "" }
clang_binary := toolchain_root + "/bin/clang"
shermes_binary := justfile_directory() + "/native/hermes-bridge/dist/bin/shermes"
toolchain_manifest := "crates/ttunlov_bootstrap_cli/Cargo.toml"
rust_nightly_toolchain := env("TTUNLOV_RUST_NIGHTLY", "nightly")
host_triple := env("TTUNLOV_HOST_TRIPLE", "x86_64-unknown-linux-gnu")
default_platform := "linux"
default_architecture := "x86-64"

# Stage binaries & output paths
stage0_debug_binary := "target/debug/ttunlov-bootstrap"
stage0_release_binary := "target/release/ttunlov-bootstrap"
stage1_binary := "target/stage1/ttunlov"
stage2_root := "target/stage2"
stage2_binary := stage2_root + "/bin/ttunlov"
host_template_debug_archive := "target/debug/libttunlov_host_template.a"
host_template_release_archive := "target/" + host_triple + "/release/libttunlov_host_template.a"
toolchain_bridge_debug_archive := "target/debug/libttunlov_toolchain_bridge.a"
toolchain_bridge_release_archive := "target/release/libttunlov_toolchain_bridge.a"
default_template_directory := justfile_directory() + "/templates/" + default_platform + "/" + default_architecture
ttunlov_binary := if path_exists(stage2_binary) == "true" { justfile_directory() + "/" + stage2_binary } else { "ttunlov" }
ttunlov_test_template_args := if path_exists(stage2_binary) == "true" { "--template-directory " + default_template_directory } else { "" }
release_directory := "dist/release"

# Compiler flags
section_rustflags := "-C llvm-args=-function-sections -C llvm-args=-data-sections --remap-path-prefix=" + justfile_directory() + "=/ttunlov --remap-path-prefix=" + env("HOME") + "/.cargo=/cargo"
host_template_rustflags := section_rustflags + " -C force-unwind-tables=no"
section_cflags := "-ffunction-sections -fdata-sections"

# Source globs & documentation inputs
c_cpp_sources := "native/hermes-bridge/include/*.h native/hermes-bridge/src/*.cpp templates/include/*.h templates/include/linux/*.h"
shell_sources := "native/hermes-bridge/*.sh templates/*.sh toolchain/*.sh toolchain/*.env"
web_sources := ".agents .github .oxfmtrc.json .vscode docs README.md"
shared_stdlib_directories := "stdlib/app stdlib/archive stdlib/async stdlib/bytes stdlib/cli stdlib/compression stdlib/concurrency stdlib/crypto stdlib/encoding stdlib/identifiers stdlib/io stdlib/math stdlib/net stdlib/platform stdlib/random stdlib/richtext stdlib/rpc stdlib/runtime stdlib/serialize stdlib/shared stdlib/test stdlib/text stdlib/toolchain stdlib/webapp"
api_reference_directories := "stdlib/ambient stdlib/svelte " + shared_stdlib_directories
stdlib_check_paths := "stdlib/internal/boot_helpers.d.ts stdlib/js stdlib/svelte/reactivity.ts stdlib/web " + shared_stdlib_directories

# List all available recipes.
[private]
default:
    @just --list

# --- Build -------------------------------------------------------------------

# Build the Stage-0 pure-Rust bootstrapper binary (debug).
[group('build')]
build-bootstrap:
    cargo build --manifest-path {{ toolchain_manifest }} --bin ttunlov-bootstrap

# Build the Stage-0 pure-Rust bootstrapper binary (release).
[group('build')]
build-bootstrap-release:
    CFLAGS="{{ section_cflags }}" RUSTFLAGS="{{ section_rustflags }}" cargo build --manifest-path {{ toolchain_manifest }} --release --bin ttunlov-bootstrap

# Build the self-hosted TypeScript ttunlov CLI (Stage-0 -> Stage-1 -> Stage-2 debug).
[group('build')]
build-cli target_platform=default_platform target_architecture=default_architecture: build-bootstrap (_build-cli stage0_debug_binary target_platform target_architecture)

# Build the self-hosted TypeScript ttunlov CLI in stripped release mode (Stage-0 -> Stage-1 -> Stage-2 release).
[group('build')]
build-cli-release target_platform=default_platform target_architecture=default_architecture: build-bootstrap-release (_build-cli stage0_release_binary target_platform target_architecture "--release")

# Build Static Hermes (shermes, libhermes_lean.a) and libhermes_bridge.a in debug mode.
[group('build')]
build-hermes:
    bash native/hermes-bridge/build_hermes.sh

# Build Static Hermes (shermes, libhermes_lean.a) and libhermes_bridge.a in release mode.
[group('build')]
build-hermes-release:
    bash native/hermes-bridge/build_hermes.sh --release

# Rebuild only libhermes_bridge.a in debug mode without recompiling Static Hermes.
[group('build')]
build-hermes-bridge:
    bash native/hermes-bridge/build_hermes.sh --bridge-only

# Rebuild only libhermes_bridge.a in release mode without recompiling Static Hermes.
[group('build')]
build-hermes-bridge-release:
    bash native/hermes-bridge/build_hermes.sh --bridge-only --release

# Build libttunlov_host_template.a in debug mode for fast iteration.
[group('build')]
build-host-template:
    cargo build -p ttunlov_host_template

# Build libttunlov_host_template.a in release mode with per-item sections and nightly build-std immediate-abort.
[group('build')]
build-host-template-release:
    CFLAGS="{{ section_cflags }}" RUSTFLAGS="{{ host_template_rustflags }}" cargo +{{ rust_nightly_toolchain }} build --release --target {{ host_triple }} -Z build-std=std,panic_abort -Z panic-immediate-abort --config 'profile.release.panic="immediate-abort"' -p ttunlov_host_template

# Build and extract the bundled single-driver LLVM toolchain and static C++ runtimes in debug mode.
[group('build')]
build-llvm: _build-llvm

# Build and extract the bundled single-driver LLVM toolchain and static C++ runtimes in release mode.
[group('build')]
build-llvm-release: (_build-llvm "--release")

# Build all target-runtime crates in the root Cargo workspace (debug).
[group('build')]
build-runtime:
    cargo build --workspace

# Build all target-runtime crates in the root Cargo workspace (release).
[group('build')]
build-runtime-release:
    cargo build --workspace --release

# Build debug host runtime libraries and assemble an export template.
[group('build')]
build-template target_platform=default_platform target_architecture=default_architecture: build-host-template build-toolchain-bridge (_build-template target_platform target_architecture host_template_debug_archive toolchain_bridge_debug_archive)

# Build release host runtime libraries and assemble a production export template.
[group('build')]
build-template-release target_platform=default_platform target_architecture=default_architecture: build-host-template-release build-toolchain-bridge-release (_build-template target_platform target_architecture host_template_release_archive toolchain_bridge_release_archive)

# Build libttunlov_toolchain_bridge.a in debug mode for fast iteration.
[group('build')]
build-toolchain-bridge:
    cargo build --manifest-path {{ toolchain_manifest }} -p ttunlov_toolchain_bridge

# Build libttunlov_toolchain_bridge.a in release mode with per-item sections for lld --gc-sections.
[group('build')]
build-toolchain-bridge-release:
    CFLAGS="{{ section_cflags }}" RUSTFLAGS="{{ section_rustflags }}" cargo build --manifest-path {{ toolchain_manifest }} --release -p ttunlov_toolchain_bridge

# Initialize and update reference-material git submodules and fetch SHA-256-verified specs and papers.
[group('build')]
sync-reference-materials:
    #!/usr/bin/env bash
    set -euo pipefail
    git submodule update --init --recursive -- reference-materials
    checksums=""
    while read -r sha256 path url; do
        if [[ -z "${sha256}" ]]; then
            continue
        fi
        mkdir -p "$(dirname "${path}")"
        if [[ ! -f "${path}" ]]; then
            curl -fsSL "${url}" -o "${path}"
        fi
        checksums+="${sha256}  ${path}"$'\n'
    done <<'EOF'
    f1164a5b31a39350ad46abe29b83575eb933ca6c45366989c118b6b1058a214a reference-materials/serialize/cbor/rfc8949.txt https://www.rfc-editor.org/rfc/rfc8949.txt
    4462966836b60f42ebae9b5f1d2a479c328e16f0380a3434311a083bccbce30e reference-materials/serialize/cbor/rfc8742.txt https://www.rfc-editor.org/rfc/rfc8742.txt
    26d0f7d0ee9d2e7dedc382cff6ad1dfe74d25f28fb66b20157a3bbd78baf4fe8 reference-materials/serialize/cbor/rfc8746.txt https://www.rfc-editor.org/rfc/rfc8746.txt
    bb3a62834af19f6d5d15e5a7faca922e2eab58541050f5bddf9cf477af3b7850 reference-materials/serialize/cbor/rfc8943.txt https://www.rfc-editor.org/rfc/rfc8943.txt
    25bef70fbf7a07ff45c2fe4cb7c6ce954eac687413d8610603268b4e4415324c reference-materials/random/rfc8439.txt https://www.rfc-editor.org/rfc/rfc8439.txt
    d0303e56083f42c4edaa426b945b16b427ae5329b4201246a53766ca2fcc0b5c reference-materials/random/xorshift128plus-1404.0390v3.html https://arxiv.org/html/1404.0390v3
    955a724f8325273c5569ff9cc76e539d8995a30ff4d45c9c47daa4baf0afe162 reference-materials/random/mt.pdf https://www.math.sci.hiroshima-u.ac.jp/m-mat/MT/ARTICLES/mt.pdf
    9e446d09e048cadd63d0a39eaa2bdcbd4c8938dfb1848320d33d4c81df59bcf7 reference-materials/random/mt19937ar.c https://www.math.sci.hiroshima-u.ac.jp/m-mat/MT/MT2002/CODES/mt19937ar.c
    01a1d7cce4e1ded2d44415fe9190eaa992b21621b929646678b49ddadc19468a reference-materials/random/xoshiro-1805.01407.pdf https://arxiv.org/pdf/1805.01407
    c60fa97279fea9da87b0ffa047eccb6f85d66102ce559aaed8bb5a7217809919 reference-materials/random/xoshiro256plusplus.c https://prng.di.unimi.it/xoshiro256plusplus.c
    15b989d8f2b62d98de72aadef92d862733bb8f530fc870dc296cad3d6e28c885 reference-materials/random/xorshift128plus.c https://prng.di.unimi.it/xorshift128plus.c
    06fcc215cb79dac8dbc920a58ab8975953bc045f29243140b1c47dc9a34ea311 reference-materials/random/mt19937-64.c https://raw.githubusercontent.com/mattgallagher/CwlUtils/refs/heads/master/Sources/ReferenceRandomGenerators/mt19937-64.c
    654280755b604667419f24d72047e3729655481d2569694125930070f87187f7 reference-materials/random/chacha-20080128.pdf https://cr.yp.to/chacha/chacha-20080128.pdf
    4cc36c4dd85fdc1e4b1a5eece764d20bbd81454ee41d5f6d6ca7e62812a3c213 reference-materials/hash/rfc9923.txt https://www.rfc-editor.org/rfc/rfc9923.txt
    041870106b8701d9fa9261dcbc1679a6b7ab18cb179b37b69d7232431eac8042 reference-materials/identifiers/rfc9562.txt https://www.rfc-editor.org/rfc/rfc9562.txt
    84e14418f795d503be5f34bf23ce4ebaa119e9ec7c9f667d8caeb111385b178f reference-materials/encoding/rfc4648.txt https://www.rfc-editor.org/rfc/rfc4648.txt
    1480a949dd9efcab08df6d6e7c02d5a07b7d1a5f14d559fa2d3419c3d24d9971 reference-materials/encoding/draft-crockford-davis-base32-for-humans-01.txt https://www.ietf.org/archive/id/draft-crockford-davis-base32-for-humans-01.txt
    61a5378f4255c720beb2a4b4a63b29540147c140f36988bf086291989b4cd2d7 reference-materials/serialize/rfc8259.txt https://www.rfc-editor.org/rfc/rfc8259.txt
    5b6ff0f426064e3e2c519866355d3e47423fd67de116fb9d8a2ad34191996a11 reference-materials/archives/tar/gnu-tar-standard.html https://www.gnu.org/software/tar/manual/html_node/Standard.html
    398b008eab3110cd482eee2e62797adaf915405e488b1f36bc73fc2a29591efb reference-materials/archives/tar/posix-pax.html https://pubs.opengroup.org/onlinepubs/9799919799/utilities/pax.html
    e0a56119732c4ba34c78e4d18b002e37f6d614f5361be8739ec8f69cb84e158b reference-materials/archives/tar/gnu-tar.txt https://www.gnu.org/software/tar/manual/tar.txt
    EOF
    printf '%s' "${checksums}" | sha256sum -c -

# Initialize and update pinned incorporated vendor git submodules (hermes, rsvelte, svelte).
[group('build')]
sync-vendor: sync-vendor-hermes sync-vendor-rsvelte sync-vendor-svelte

# Initialize and update the pinned vendor/hermes git submodule.
[group('build')]
sync-vendor-hermes:
    git submodule update --init --recursive -- vendor/hermes

# Initialize and update the pinned vendor/rsvelte git submodule.
[group('build')]
sync-vendor-rsvelte:
    git submodule update --init --recursive -- vendor/rsvelte

# Initialize and update the pinned vendor/svelte git submodule.
[group('build')]
sync-vendor-svelte:
    git submodule update --init --recursive -- vendor/svelte

# --- Check -------------------------------------------------------------------

# Run formatting, pedantic lint, and type checks across Rust and TypeScript.
[group('check')]
check: check-format lint typecheck

# Verify formatting across C/C++, justfile, Rust, shell, TypeScript, and web/docs sources.
[group('check')]
check-format: check-format-cpp check-format-justfile check-format-rust check-format-shell check-format-typescript check-format-web

# Verify formatting of C/C++ sources without editing files.
[group('check')]
check-format-cpp:
    clang-format --dry-run --Werror --style=LLVM {{ c_cpp_sources }}

# Verify formatting of the justfile without editing it.
[group('check')]
check-format-justfile:
    just --fmt --check --unstable

# Verify Rust formatting across both Cargo workspaces without editing files.
[group('check')]
check-format-rust: check-format-rust-runtime check-format-rust-toolchain

# Verify Rust formatting of the runtime Cargo workspace without editing files.
[group('check')]
check-format-rust-runtime:
    cargo fmt --all -- --check

# Verify Rust formatting of the toolchain Cargo workspace without editing files.
[group('check')]
check-format-rust-toolchain:
    cargo fmt --manifest-path {{ toolchain_manifest }} --all -- --check

# Verify formatting of shell scripts without editing files.
[group('check')]
check-format-shell:
    shfmt -d {{ shell_sources }}

# Verify formatting across CLI and stdlib TypeScript sources without editing files.
[group('check')]
check-format-typescript: check-format-typescript-cli check-format-typescript-stdlib

# Verify formatting of CLI TypeScript sources without editing files.
[group('check')]
check-format-typescript-cli:
    {{ ttunlov_binary }} format cli/

# Verify formatting of stdlib TypeScript sources without editing files.
[group('check')]
check-format-typescript-stdlib:
    {{ ttunlov_binary }} format stdlib/

# Verify formatting of web, Markdown, JSON, and YAML files without editing files.
[group('check')]
check-format-web:
    {{ ttunlov_binary }} format {{ web_sources }}

# Format C/C++, justfile, Rust, shell, TypeScript, and web/docs sources across the repository.
[group('check')]
format: format-cpp format-justfile format-rust format-shell format-typescript format-web

# Format C/C++ sources in place.
[group('check')]
format-cpp:
    clang-format -i --style=LLVM {{ c_cpp_sources }}

# Format the justfile in place.
[group('check')]
format-justfile:
    just --fmt --unstable

# Format Rust sources across both Cargo workspaces in place.
[group('check')]
format-rust: format-rust-runtime format-rust-toolchain

# Format Rust sources in the runtime Cargo workspace in place.
[group('check')]
format-rust-runtime:
    cargo fmt --all

# Format Rust sources in the toolchain Cargo workspace in place.
[group('check')]
format-rust-toolchain:
    cargo fmt --manifest-path {{ toolchain_manifest }} --all

# Format shell scripts in place.
[group('check')]
format-shell:
    shfmt -w {{ shell_sources }}

# Format CLI and stdlib TypeScript sources in place.
[group('check')]
format-typescript: format-typescript-cli format-typescript-stdlib

# Format CLI TypeScript sources in place.
[group('check')]
format-typescript-cli:
    {{ ttunlov_binary }} format --write cli/

# Format stdlib TypeScript sources in place.
[group('check')]
format-typescript-stdlib:
    {{ ttunlov_binary }} format --write stdlib/

# Format web, Markdown, JSON, and YAML files in place.
[group('check')]
format-web:
    {{ ttunlov_binary }} format --write {{ web_sources }}

# Run linters across Rust workspaces and TypeScript sources.
[group('check')]
lint: lint-rust lint-typescript

# Run pedantic clippy with warnings denied across both Cargo workspaces.
[group('check')]
lint-rust: lint-rust-runtime lint-rust-toolchain

# Run pedantic clippy with warnings denied on the runtime Cargo workspace.
[group('check')]
lint-rust-runtime:
    cargo clippy --workspace --all-targets --all-features -- -W clippy::pedantic -D warnings

# Run pedantic clippy with warnings denied on the toolchain Cargo workspace.
[group('check')]
lint-rust-toolchain:
    cargo clippy --manifest-path {{ toolchain_manifest }} --workspace --all-targets --all-features -- -W clippy::pedantic -D warnings

# Lint CLI and stdlib TypeScript sources.
[group('check')]
lint-typescript: lint-typescript-cli lint-typescript-stdlib

# Lint CLI TypeScript sources via the ttunlov CLI.
[group('check')]
lint-typescript-cli:
    {{ ttunlov_binary }} lint cli/

# Lint stdlib TypeScript sources via the ttunlov CLI.
[group('check')]
lint-typescript-stdlib:
    {{ ttunlov_binary }} lint stdlib/

# Type-check Rust workspaces and TypeScript sources.
[group('check')]
typecheck: typecheck-rust typecheck-typescript

# Type-check both Rust Cargo workspaces across all targets and features.
[group('check')]
typecheck-rust: typecheck-rust-runtime typecheck-rust-toolchain

# Type-check the runtime Cargo workspace across all targets and features.
[group('check')]
typecheck-rust-runtime:
    cargo check --workspace --all-targets --all-features

# Type-check the toolchain Cargo workspace across all targets and features.
[group('check')]
typecheck-rust-toolchain:
    cargo check --manifest-path {{ toolchain_manifest }} --workspace --all-targets --all-features

# Type-check CLI and stdlib TypeScript sources.
[group('check')]
typecheck-typescript: typecheck-typescript-cli typecheck-typescript-stdlib

# Type-check CLI TypeScript sources via the ttunlov CLI.
[group('check')]
typecheck-typescript-cli:
    {{ ttunlov_binary }} check cli/

# Type-check all stdlib TypeScript sources via the ttunlov CLI.
[group('check')]
typecheck-typescript-stdlib:
    {{ ttunlov_binary }} check {{ stdlib_check_paths }}

# --- Clean -------------------------------------------------------------------

# Clean caches, Cargo target directories, and staged release outputs (keeps prebuilt toolchains).
[group('clean')]
clean: clean-caches clean-release clean-rust clean-template

# Remove incremental .ttunlov/ build caches across the workspace and examples.
[group('clean')]
clean-caches:
    fd --hidden --no-ignore -t d '^\.ttunlov$' . -x rm -rf {}

# Remove staged release artifacts under dist/.
[group('clean')]
clean-release:
    rm -rf dist

# Remove Cargo target artifacts for the workspace.
[group('clean')]
clean-rust:
    cargo clean

# Remove an assembled export template directory under templates/.
[group('clean')]
clean-template target_platform=default_platform target_architecture=default_architecture:
    rm -rf "templates/{{ target_platform }}/{{ target_architecture }}"

# --- Docs --------------------------------------------------------------------

# Generate the stdlib API reference (html, markdown, or json) into dist/api-reference.
[group('docs')]
generate-api-reference output_format="html" output_path="":
    {{ ttunlov_binary }} api-reference \
        --output-format "{{ output_format }}" \
        {{ if output_format == "json" { "--output-file" } else { "--output-directory" } }} \
        "{{ if output_path != "" { output_path } else if output_format == "json" { "dist/api-reference.json" } else { "dist/api-reference" } }}" \
        {{ api_reference_directories }}

# --- Release -----------------------------------------------------------------

# Archive the ttunlov CLI, shermes, and bundled LLVM driver into dist/release/ with a SHA-256 checksum.
[group('release')]
package-cli target_platform=default_platform target_architecture=default_architecture cli_root=stage2_root: (_archive-with-sha256 (release_directory + "/ttunlov-cli-" + target_platform + "-" + target_architecture + ".tar.zst") cli_root "bin lib")

# Archive built debug Static Hermes and C++ bridge into dist/hermes/ with a SHA-256 checksum.
[group('release')]
package-hermes target_platform=default_platform target_architecture=default_architecture: (_archive-with-sha256 ("dist/hermes/ttunlov-hermes-" + target_platform + "-" + target_architecture + "-debug.tar.zst") "native/hermes-bridge" "dist")

# Archive built release Static Hermes and C++ bridge into dist/hermes/ with a SHA-256 checksum.
[group('release')]
package-hermes-release target_platform=default_platform target_architecture=default_architecture: (_archive-with-sha256 ("dist/hermes/ttunlov-hermes-" + target_platform + "-" + target_architecture + "-release.tar.zst") "native/hermes-bridge" "dist")

# Archive debug static C++ host runtimes into toolchain/dist/ with a SHA-256 checksum.
[group('release')]
package-llvm-runtimes target_platform=default_platform target_architecture=default_architecture: (_archive-with-sha256 ("toolchain/dist/ttunlov-llvm-runtimes-" + llvm_version + "-" + target_platform + "-" + target_architecture + "-debug.tar.zst") "toolchain/dist" "runtimes")

# Archive release static C++ host runtimes into toolchain/dist/ with a SHA-256 checksum.
[group('release')]
package-llvm-runtimes-release target_platform=default_platform target_architecture=default_architecture: (_archive-with-sha256 ("toolchain/dist/ttunlov-llvm-runtimes-" + llvm_version + "-" + target_platform + "-" + target_architecture + "-release.tar.zst") "toolchain/dist" "runtimes")

# Package a release distribution (CLI, shermes, export template, and checksums).
[group('release')]
package-release target_platform=default_platform target_architecture=default_architecture: check (build-template-release target_platform target_architecture) (build-cli-release target_platform target_architecture) (package-template target_platform target_architecture) (package-cli target_platform target_architecture)

# Archive an assembled export template into dist/release/ with a SHA-256 checksum.
[group('release')]
package-template target_platform=default_platform target_architecture=default_architecture: (_archive-with-sha256 (release_directory + "/ttunlov-template-" + target_platform + "-" + target_architecture + ".tar.zst") ("templates/" + target_platform) target_architecture)

# Compute the content-addressed GitHub prerelease tag for the LLVM or Static Hermes toolchain.
[group('release')]
resolve-toolchain-tag kind profile="debug":
    #!/usr/bin/env bash
    set -euo pipefail
    case "{{ profile }}" in
        debug|release) ;;
        *)
            echo "error: unsupported toolchain profile '{{ profile }}' (expected 'debug' or 'release')" >&2
            exit 1
            ;;
    esac
    llvm_hash="$(
        git ls-tree HEAD -- \
            toolchain/llvm-manifest.env toolchain/common.sh \
            toolchain/build_llvm_driver.sh toolchain/build_host_runtimes.sh \
            | sha256sum | cut -c1-12
    )"
    llvm_tag="ttunlov-toolchain-llvm-${llvm_hash}-{{ profile }}"
    case "{{ kind }}" in
        llvm)
            printf '%s\n' "${llvm_tag}"
            ;;
        hermes)
            hermes_hash="$(
                printf '%s\n%s\n%s\n%s\n' \
                    "${llvm_tag}" \
                    "$(git rev-parse HEAD:vendor/hermes)" \
                    "$(git rev-parse HEAD:patches/hermes)" \
                    "$(git rev-parse HEAD:native/hermes-bridge)" \
                    | sha256sum | cut -c1-12
            )"
            printf 'ttunlov-toolchain-hermes-%s-%s\n' "${hermes_hash}" "{{ profile }}"
            ;;
        *)
            echo "error: unsupported toolchain kind '{{ kind }}' (expected 'llvm' or 'hermes')" >&2
            exit 1
            ;;
    esac

# --- Test --------------------------------------------------------------------

# Run all Rust and TypeScript test suites.
[group('test')]
test: test-rust test-typescript

# Run all Rust unit, integration, and native E2E test suites.
[group('test')]
test-rust: test-rust-unit test-rust-integration test-rust-e2e

# Run native binary capability-stripping and bootstrap smoke tests in Rust.
[group('test')]
test-rust-e2e:
    cargo test --manifest-path {{ toolchain_manifest }} --all-features --test e2e

# Run crate-level integration tests (hermes-lean, Intl, Svelte compiler) and doc tests.
[group('test')]
test-rust-integration:
    cargo test --workspace --exclude ttunlov_host_template --tests
    cargo test --workspace --exclude ttunlov_host_template --doc
    cargo test --manifest-path {{ toolchain_manifest }} -p ttunlov_svelte_compiler --all-features --tests

# Run fast Rust unit tests across both workspaces (including strict stdlib tsrs check).
[group('test')]
test-rust-unit:
    cargo test --workspace --exclude ttunlov_host_template --lib
    cargo test --manifest-path {{ toolchain_manifest }} --workspace --all-features --lib

# Run colocated TypeScript stdlib and CLI test suites via the self-hosted ttunlov CLI.
[group('test')]
test-typescript: test-typescript-stdlib test-typescript-cli

# Run colocated TypeScript CLI test suites via the self-hosted ttunlov CLI.
[group('test')]
test-typescript-cli:
    {{ ttunlov_binary }} test {{ ttunlov_test_template_args }} cli/

# Run colocated TypeScript stdlib test suites via the self-hosted ttunlov CLI.
[group('test')]
test-typescript-stdlib:
    {{ ttunlov_binary }} test {{ ttunlov_test_template_args }} stdlib/

# --- Private -----------------------------------------------------------------

[private]
_archive-with-sha256 archive_path source_directory entries:
    mkdir -p "$(dirname "{{ archive_path }}")"
    tar --zstd -cf "{{ archive_path }}" -C "{{ source_directory }}" {{ entries }}
    (cd "$(dirname "{{ archive_path }}")" && sha256sum "$(basename "{{ archive_path }}")" > "$(basename "{{ archive_path }}").sha256")

[private]
_build-cli bootstrap_binary target_platform target_architecture *flags="":
    {{ bootstrap_binary }} cli/mod.ts {{ stage1_binary }}
    mkdir -p "{{ stage2_root }}/bin" "{{ stage2_root }}/lib"
    if [[ ! -f "{{ stage2_root }}/bin/shermes" || "{{ shermes_binary }}" -nt "{{ stage2_root }}/bin/shermes" ]]; then cp "{{ shermes_binary }}" "{{ stage2_root }}/bin/shermes"; fi
    if [[ ! -f "{{ stage2_root }}/bin/llvm" || "{{ toolchain_root }}/bin/llvm" -nt "{{ stage2_root }}/bin/llvm" ]]; then cp -a "{{ toolchain_root }}/bin/." "{{ stage2_root }}/bin/"; fi
    if [[ ! -d "{{ stage2_root }}/lib/clang" || "{{ toolchain_root }}/lib/clang" -nt "{{ stage2_root }}/lib/clang" ]]; then rm -rf "{{ stage2_root }}/lib/clang" && cp -a "{{ toolchain_root }}/lib/clang" "{{ stage2_root }}/lib/clang"; fi
    if [[ -n "${TTUNLOV_TEMPLATES_MANIFEST:-}" ]]; then cp "${TTUNLOV_TEMPLATES_MANIFEST}" "{{ stage2_root }}/lib/templates.json"; else rm -f "{{ stage2_root }}/lib/templates.json"; fi
    {{ stage1_binary }} compile cli/mod.ts --toolchain-directory "{{ justfile_directory() }}/{{ stage2_root }}" --template-directory "{{ justfile_directory() }}/templates/{{ target_platform }}/{{ target_architecture }}" {{ flags }}

[private]
_build-llvm *flags="":
    bash toolchain/build_llvm_driver.sh --download
    bash toolchain/build_host_runtimes.sh {{ flags }}
    bash toolchain/extract_toolchain.sh --force

[private]
_build-template target_platform target_architecture host_runtime_archive toolchain_bridge_archive:
    bash templates/assemble_host_template.sh \
        --platform "{{ target_platform }}" \
        --arch "{{ target_architecture }}" \
        --host-runtime "{{ host_runtime_archive }}" \
        --toolchain-bridge "{{ toolchain_bridge_archive }}" \
        --hermes-bridge native/hermes-bridge/dist/lib/libhermes_bridge.a \
        --hermes-lean native/hermes-bridge/dist/lib/libhermes_lean.a \
        --shermes-include native/hermes-bridge/dist/include \
        --runtimes-dir toolchain/dist/runtimes \
        --cc "{{ clang_binary }}"
