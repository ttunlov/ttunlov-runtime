---
trigger: glob
globs: "**/*.rs"
description: >-
  Enforces default rustfmt formatting across Rust source files, rustdoc blocks,
  and embedded Markdown Rust snippets.
---

# Rust Formatting

Match default `rustfmt` formatting across all `.rs` files (crates, tests, examples, benchmarks, macros, `build.rs`), `///`/`//!` doc blocks, and fenced `rust`/`rs` Markdown snippets.

## Rules

- **Width, whitespace & indentation:** Max **100 characters**; max **1** consecutive blank line; strip trailing whitespace; preserve line endings (**LF** on Linux/macOS); **1** trailing newline. Indent **4 spaces** (never tabs) using **block indentation** (not visual alignment to `(`/`[`).
- **Braces & control flow:** Attach `{` on the same line, **except** place `{` on its own line at item indent immediately after a `where` clause. Keep `} else {` / `} else if cond {` on one line. Collapse empty bodies (`struct Empty {}`, `fn noop() {}`); expand non-empty function bodies across lines. Keep single-line `if`/`else` and `let ... else` only when total width is **<= 50 chars**.
- **Signatures, `where` & `extern`:** Keep params on one line if the signature fits in 100 chars; otherwise tall layout (1 param per 4-space-indented line with trailing comma, `)` and `-> Ret {` on closing line). Put `where` on a new line at base indent, each predicate indented 4 spaces with trailing comma. Always specify ABI on `extern` (`extern "C" fn`, `extern "C" { ... }`).
- **Commas, semicolons, `match` & spacing:** Trailing commas on all multi-line lists; omit on single-line lists (except 1-tuples `(x,)`). Omit trailing comma on block-bodied `match` arms (`P => { ... }`), include on single-expression arms (`P => v,`), and never lead the first pattern with `|`. Keep `;` on `return`/`break`/`continue`. Spacing: `field: Type`, `0..10`/`0..=10` (0 spaces around range), `Point { x: 1, y: 2 }` (1 space inside braces), `[1, 2]` (0 spaces inside brackets), no redundant parens.
- **Operators & width thresholds (at 100-char max):** Put binary/logical operators at the **start** of 4-space-indented continuation lines.
  - Call arguments / method chains: wrap at **> 60 chars**.
  - Array literals: wrap at **> 60 chars** (pack multiple per line only if every element is **<= 10 chars**; else 1 per line).
  - Struct literals: single-line only if `{ ... }` body is **<= 18 chars**; else 1 field per line with trailing comma.
  - Enum struct variants: single-line only if `{ ... }` body is **<= 35 chars**.
  - Function-like attributes (`#[attr(...)]`): wrap at **> 70 chars**.
- **Imports, attributes & comments:** Version-sort `use`, `extern crate`, and `mod` within blank-line groups (`self` first, `u8` before `u16` on Rust 2024). Merge adjacent `#[derive(...)]` attributes. Do not hard-wrap comments or string literals.
- **Config files:** Never create `rustfmt.toml` or `.rustfmt.toml` unless explicitly requested.

## Verification

- Check: `cargo fmt --all -- --check` (or `rustfmt --edition 2024 --check <paths...>` for standalone files; must exit `0`).
- Fix: `cargo fmt --all` (or `rustfmt --edition 2024 <paths...>`).
- Markdown / rustdoc snippets: `rustfmt --edition 2024 --check < snippet.rs > /dev/null`.
