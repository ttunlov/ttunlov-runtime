---
trigger: always_on
description: >-
  Enforces focused single-job CLI usage, modern tool selection (fd, rg,
  ast-grep, jq, yq), and bans command chaining, inline scripts, and auto-installs.
---

# CLI Usage & Tool Selection

Run one clear job per command using focused, non-interactive CLI utilities with explicit arguments.

## Tool Selection

| Task               | Tool                   | Usage                                                                                                                                                                                    |
| :----------------- | :--------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Find files/dirs    | `fd`                   | Prefer over `find`; respects `.gitignore` (`-t f`, `-e <ext>`, `-E <glob>`).                                                                                                             |
| Search text/regex  | `rg`                   | Prefer over `grep`; respects `.gitignore` (`-F` literals, `-n`, `-t <type>`, `-g <glob>`).                                                                                               |
| AST search/rewrite | `ast-grep`             | Always invoke as `ast-grep` (never `sg`, which is `/usr/bin/sg` on Linux). Metavars: `$VAR` (single node), `$$$` (0+ nodes), `$$VAR` (unnamed node). Dry-run first, then `--update-all`. |
| JSON               | `jq`                   | Use `-r` (raw) and `-e` (fail on `null`/`false`) instead of inline Python/Node.                                                                                                          |
| YAML/XML/TOML      | `yq`                   | Mike Farah `yq` v4: `-p toml`, `-p xml`, `-o json`.                                                                                                                                      |
| Binaries/symbols   | `nm`, `readelf`, `ldd` | `nm -g --defined-only`, `nm -u`, `readelf -Ws --wide`, `readelf --dyn-syms`, `ldd` (short pipe to `rg` allowed).                                                                         |
| Read/write files   | Built-in file tools    | Never use `cat`, `printf >`, or shell redirections; use `head`/`tail`/`wc` only to slice command output.                                                                                 |

## Rules

- **One job per invocation:** Never chain unrelated commands with `&&` or `;` (run `cargo fmt`, `cargo clippy`, `cargo test`, `podman run` separately). Short, readable pipes (e.g., `nm -u ... | rg ...`) are allowed.
- **Scope searches:** Narrow with explicit paths, `-e`/`-t`/`-g`, or `-l <lang>`. Exclude `vendor/`, `reference-materials/`, and `patches/` unless inspecting upstream read-only.
- **Check specific tools only:** Use `command -v <tool>` or `<tool> --version`; never run `for cmd in ...` tool-sweep loops.
- **No inline scripts or complex shell syntax:** Avoid `python -c`, `node -e`, `bash -c`, `bash -lc`, temp scripts, heredocs, `$(...)`/backticks, process substitution, and dense one-liners unless explicitly asked. Ask before creating custom multi-step scripts.
- **Containers:** Bake dependencies into a `Containerfile`/`Dockerfile` and invoke checked-in scripts (`podman run ... bash path/to/script.sh`); never pass inline `bash -lc 'apt-get ...'`.
- **No shell backgrounding or sleeps:** Never use `&`, `sleep`, or `kill -9` loops; use harness task management or bounded tests.
- **No fragile parsing or interactive TUIs:** Do not parse JSON/YAML/XML/TOML/ASTs with regex, `sed`, or `awk`. Never run `ast-grep --interactive`, `$EDITOR`, pagers, or interactive TUIs.
- **Never auto-install tools:** Do not run `apt-get`, `brew`, `cargo install`, `pip`, `npm`, or install scripts; fall back to built-in tools/coreutils or ask first.

## Verification

- Every command ran a single focused job without `&&`/`;` chains, inline scripts, shell backgrounding, or auto-installs.
- Built-in file tools replaced `cat`/redirections; `fd`/`rg` replaced `find`/`grep`; any `ast-grep --rewrite` was dry-run before `--update-all`.
