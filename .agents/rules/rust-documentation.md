---
trigger: glob
globs: "**/*.rs"
description: >-
  Enforces rustdoc voice, RFC 1574 sections (# Errors, # Panics, # Safety,
  # Examples), clippy::pedantic doc compliance, and SAFETY comments.
---

# Rust Documentation Conventions

Write concise rustdoc comments that pass `cargo clippy -- -W clippy::pedantic -D warnings` across all crate roots, modules, and public items.

## Rules

- **Prose voice & punctuation:**
  - Start with a single-line summary in third-person singular present tense (e.g., `"Parses a JSON Lines string into a JSON array."`). Avoid filler and obvious implementation narration.
  - Never use semicolons (`;`) or em-dashes (`—`) in `//!`/`///` prose; use periods, commas, colons, or parentheses.
  - Never reference milestones, architecture ADRs, standards bodies, or working groups in Rust code or doc comments.
  - Reserve `//` comments for _why_ (invariants, protocol constraints, trade-offs), never _what_.
- **Structure & backticks (`clippy::doc_markdown`):**
  - Add `//!` headers to every `lib.rs` and module file. Document all `pub` structs, enums, variants, fields, traits, type aliases, constants, macros, and functions with `///`.
  - Use intra-doc links (`[`InteropError`]`, `[`RpcRequest`]`) and backtick technical identifiers, camelCase/snake_case names, file paths, crate names, and CLI flags (`` `CommonMark` ``, `` `serde_json` ``, `` `ttunlov:app/dialogs` ``).
- **RFC 1574 section order:**
  1. Summary paragraph (required).
  2. `# Errors` (`clippy::missing_errors_doc`): required on public `Result` fns; state concrete error type and conditions without repeating them in the summary.
  3. `# Panics` (`clippy::missing_panics_doc`): required on public fns that can panic.
  4. `# Safety` (`clippy::missing_safety_doc`): required on `pub unsafe fn` (including `extern "C"` FFI); list every caller invariant (validity, nullability, alignment, thread affinity, lifetime).
  5. `# Examples` (optional): self-contained ` ```rust ` (or ` ```no_run ` for OS/display/network I/O) compiling under `cargo test --doc`.
- **`// SAFETY:` comments:** Precede every `unsafe { ... }` block with a concrete `// SAFETY:` comment citing the exact invariant satisfied at that call site (never tautologies like `// SAFETY: This is safe`).

## Verification

- `cargo clippy -p <crate> --all-targets -- -W clippy::pedantic -D warnings` (zero doc lint warnings).
- `cargo test -p <crate> --doc` when `# Examples` changed.
- Zero `;` or `—` in `//!`/`///` prose.
