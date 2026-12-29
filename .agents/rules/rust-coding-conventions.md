---
trigger: glob
globs: "**/*.rs, **/Cargo.toml"
description: >-
  Enforces idiomatic Rust API design, naming, trait, type-safety, error, macro,
  and rustdoc conventions across Rust sources, Cargo manifests, and examples.
---

# Rust Coding Conventions

Follow Rust API Guidelines across `.rs` files, `Cargo.toml`, rustdoc examples, and fenced `rust`/`rs` Markdown snippets.

## Rules

- **Naming & conversion prefixes:**
  - `UpperCamelCase` for types/traits/variants/type params (treat acronyms as single words: `Uuid`, `Stdin`, `HttpServer`, `Utf8Error`); `snake_case` for crates (no `-rs`/`-rust`), modules, fns, methods, vars, fields; `SCREAMING_SNAKE_CASE` for `const`/`static`; short lowercase lifetimes (`'a`, `'de`, `'src`).
  - Conversion prefixes: `as_*` (free `O(1)`, no alloc, `borrowed -> borrowed` or `Copy -> Copy`), `to_*` (expensive/checked, `borrowed -> borrowed`/`owned` or `Copy -> owned`), `into_*` (consumes non-`Copy` `self`, `owned -> owned`).
  - Omit `get_` on accessors (`foo(&self)`, `foo_mut(&mut self)`); reserve `get`/`get_mut`/`get_unchecked` for indexed/keyed container lookup.
  - Collections expose `iter` -> `Iter<'_, T>`, `iter_mut` -> `IterMut<'_, T>`, `into_iter` -> `IntoIter<T>`, plus `IntoIterator` for `C`, `&C`, `&mut C`. Name iterators after their method (`keys` -> `Keys`).
  - Cargo features omit `use-`/`with-`/`enable-`/`no-` prefixes (`std`, `serde`, `tls`). Keep verb-object and error-noun word order uniform across siblings (`JoinPathsError`, `ParseIntError`).
- **Standard traits & errors:**
  - Eagerly implement applicable standard traits (`Copy`, `Clone`, `Eq`, `PartialEq`, `Ord`, `PartialOrd`, `Hash`, `Debug`, `Display`, `Default` paired with `T::new()`).
  - Implement `From` (never manual `Into`), `TryFrom` (never manual `TryInto`), `AsRef`/`AsMut`, and `Borrow`/`BorrowMut` (only when `Eq`/`Ord`/`Hash` match). Implement `FromIterator` and `Extend` on collections.
  - Implement `Serialize`/`Deserialize` behind optional `serde` feature where applicable. Keep public types `Send + Sync` where sound (add compile-time assertions for raw pointers/FFI).
  - Public errors must implement `std::error::Error + Send + Sync + 'static` (never `()`, `String`, `&'static str`), format `Display` lowercase without trailing punctuation, and expose `Error::source`.
  - Implement `UpperHex`, `LowerHex`, `Octal`, `Binary` on custom integer/bit types. Accept generic `Read`/`Write` by value (`<R: Read>(reader: R)`), never `&mut R`.
- **Predictability & method design:**
  - Use `Deref`/`DerefMut` strictly for smart pointers (never inheritance emulation); expose smart-pointer ops as associated functions (`Wrapper::into_raw(ptr)`).
  - Put `from_*`/`as_*`/`to_*`/`into_*` on the more specific type (`str::from_utf8`, not `[u8]`).
  - Prefer inherent methods over free functions when a receiver exists; expose constructors as `T::new`/`T::with_capacity`; return outputs by value instead of `&mut Out` (except caller-reused buffers like `read_to_end`). Implement `std::ops` only for standard algebraic/indexing semantics.
- **Flexibility & type safety:**
  - Surface useful intermediate lookup/validation results. Borrow slices (`&str`, `&[T]`, `&Path`) when ownership is unneeded (never `&String`, `&Vec<T>`, `&PathBuf`); take owned values when storing them.
  - Use standard generic bounds (`impl AsRef<Path>`, `impl IntoIterator<Item = T>`) where inference stays clear. Keep traits `dyn`-compatible when useful (`where Self: Sized` on generic helpers).
  - Wrap IDs/units/validated values in newtypes (`pub struct WindowId(u64);`). Replace opaque `bool`s/positional `Option`s with enums; use bitflag wrappers for combinable flags. Prefer non-consuming `FooBuilder` (`&mut self -> &mut Self`) unless move-only fields require consuming `self -> Self`.
- **Dependability & encapsulation:**
  - Validate statically via types first, then `Result`; add `unsafe fn *_unchecked` only with measured justification.
  - `Drop::drop` must **never panic**; expose explicit `close(self) -> Result<(), E>` for fallible/blocking teardown.
  - Implement non-empty `Debug` on all public types (redact secrets). Keep struct/newtype fields private or `pub(crate)`; mark extensible public enums/configs `#[non_exhaustive]`; hide chained iterator types behind wrappers or `impl Trait`; seal non-extensible traits (`private::Sealed`); place trait bounds on `impl` blocks rather than type definitions.
- **Declarative macros:** Mirror native Rust grammar; forward `$(#[$attr:meta])*` and `$vis:vis` (private by default); work at module and block scope; accept arbitrary `$t:ty`; bound recursion cleanly.
- **Docs, metadata & `.unwrap()` ban:**
  - Write `//!` crate/module overviews, `///` public item docs with intra-doc links (`[`Type::method`]`), `# Errors`, `# Panics`, `# Safety`, `# Examples` (using `?` in hidden `fn main() -> Result<...>`, never `.unwrap()`/`try!`), and `// SAFETY:` before every `unsafe { ... }`. Hide internal plumbing with `pub(crate)` or `#[doc(hidden)]`.
  - Populate `[package]` metadata (`description`, `license = "MIT OR Apache-2.0"`, `repository`, `keywords`, `categories`, `edition`) in published manifests; never expose pre-`1.0` dependency types in `1.x` public APIs.
  - Never call `.unwrap()` in non-test code; use `?`, explicit matching, or `.expect("invariant reason")` strictly for proven invariants.
  - Never add lint or formatting suppression directives (`#[allow(...)]`, `#[expect(...)]`, `#[rustfmt::skip]`) without explicit user approval; fix the underlying code instead.
  - Never add unprompted `rustfmt.toml` or `clippy.toml`.

## Verification

- `cargo check --workspace --all-targets --all-features`
- `cargo clippy --workspace --all-targets --all-features -- -W clippy::pedantic -D warnings`
- `cargo fmt --all -- --check` (and `rustfmt --edition 2024 --check < snippet.rs > /dev/null` for Markdown blocks)
- `cargo test --workspace --doc`
