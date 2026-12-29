---
trigger: glob
globs: "**/*.rs, **/Cargo.toml"
description: >-
  Enforces cargo clippy pedantic static-analysis lints across Rust workspace
  targets, Cargo manifests, and embedded Rust examples.
---

# Rust Linting

Write Rust code that passes `cargo clippy -- -W clippy::pedantic -D warnings` on the first pass across all `.rs` targets, `Cargo.toml`, rustdoc examples, and Markdown Rust snippets.

## Rules

- **Signatures, ownership & attributes:**
  - Add `#[must_use]` on pure public functions, getters, constructors, and builder methods returning `Self`.
  - Use `Self` inside `impl` blocks instead of repeating the concrete type name.
  - Pass small `Copy` types (`u32`, `f64`, `bool`, small enums/newtypes) by value; pass large `Copy` types and non-consumed owned types (`String`, `Vec<T>`) by shared reference (`&T`, `&str`, `&[T]`).
  - Accept `Option<&T>` (never `&Option<T>`). Parameterize public functions/`impl`s over `S: BuildHasher` for `HashMap`/`HashSet`.
  - Omit `async` without `.await`. Prefer `#[inline]` over `#[inline(always)]` unless profiling proves it. Replace `bool` parameter/field clusters with enums; split oversized functions.
- **Documentation & `Debug`:**
  - Backtick `snake_case`, `UpperCamelCase`, module paths (`foo::Bar`), and keywords in `///`/`//!`.
  - Add `# Errors` on public `Result` fns, `# Panics` on panicking public fns, `# Safety` on `unsafe fn`/`unsafe trait`.
  - Include all fields in manual `fmt::Debug` (or finish with `.finish_non_exhaustive()`).
- **Casts, pointers & literals:**
  - Prefer `From`/`Into` (lossless) and `TryFrom`/`TryInto` (fallible/narrowing) over `as` casts.
  - Use `ptr.cast::<U>()` / `.cast_const()` / `.cast_mut()` and `&raw const place` / `&raw mut place` instead of `as *const`/`as *mut`.
  - Group long numeric literals with underscores (`1_000_000`, `0xff00_ff00`). Compare floats via `(a - b).abs()` against a tolerance or `EPSILON`, never `==`/`!=`.
- **Control flow & patterns:**
  - Use `let Some(v) = x else { return ...; };` for diverging fallbacks, `if let ... else` over 2-arm `match`, `if cond` over `match cond { true => ..., false => ... }`.
  - Prefer positive `if cond { a() } else { b() }`; omit `else` after diverging `if` (`return`/`break`/`continue`/`panic!`).
  - Merge identical `match` arms with `|` and nest `|` inside patterns (`Some(1 | 2)`). Match `()` and remaining single enum variants explicitly instead of `_`.
  - Terminate trailing unit expressions with `;`. Put inner `use`/`const`/`type`/`struct`/`fn` at the top of blocks.
- **Iterators, strings & structs:**
  - Use `for x in &coll` / `&mut coll` over `.iter()`/`.iter_mut()`; implement `IntoIterator` for `&C`/`&mut C` alongside `.iter()`/`.iter_mut()`.
  - Pass function paths (`iter.map(str::trim)`) instead of redundant closures. Prefer `.map_or`/`.map_or_else`, `.copied()` on `Copy`, `.filter_map()` over `.flat_map()` on `Option`.
  - Inline bindings in format strings (`format!("{host}:{port}")`). Use `String::new()`, `write!(buf, "...")` (`std::fmt::Write`) over `push_str(&format!(...))`, and `target.clone_from(&source)`.
  - Use `TypeName::default()` over `Default::default()`; initialize struct literal fields in declaration order.
- **Imports, naming & suppressions:**
  - Avoid glob imports (`use ...::*;`) except `use super::*;` in `#[cfg(test)]`; qualify enum variants. Avoid repetitive prefixes (`mod window { struct Config }`, not `WindowConfig`).
  - Never add lint or formatting suppression directives (`#[allow(...)]`, `#[expect(...)]`, `#[rustfmt::skip]`) without explicit user approval; fix the underlying code instead. When explicitly approved, scope suppressions to the smallest item with `#[expect(clippy::<lint>, reason = "...")]` and never suppress correctness lints or add crate/module-wide blanket allows.
  - Do not edit `Cargo.toml` to add `[lints.clippy]` unless explicitly requested.

## Verification

- Lint: `cargo clippy --workspace --all-targets --all-features -- -W clippy::pedantic -D warnings` (must exit `0`).
- Doctests (when docs changed): `cargo test --workspace --doc`.
- Format after fixes: `cargo fmt --all`.
