---
trigger: glob
globs: "**/*.c, **/*.h, **/*.cc, **/*.cpp, **/*.cxx, **/*.c++, **/*.hh, **/*.hpp, **/*.hxx, **/*.h++, **/*.ipp, **/*.tpp, **/*.inl"
description: >-
  Enforces clang-format LLVM-style formatting for C and C++ sources, headers,
  and embedded documentation snippets.
---

# C / C++ Formatting

Match `clang-format` built-in `LLVM` style across C/C++ sources, headers, and fenced `c`/`cpp`/`cxx` Markdown snippets.

## Rules

- **Width, whitespace & line endings:** Max **80 columns** (reflow long `//` and `/* */` prose comments too); max **1** consecutive blank line; strip trailing whitespace; **LF** (`\n`) endings; **1** trailing newline.
- **Indentation:** **2 spaces** (never tabs); **4 spaces** for wrapped continuations. Do not indent `namespace` contents. Outdent `public:`/`protected:`/`private:` by 2 spaces (flush with `class`/`struct`, members indented 2 spaces). Keep `case`/`default` flush with `switch`; indent case bodies 2 spaces.
- **Braces & control flow:** Attach `{` on the same line for functions, types, namespaces, and control flow; keep `else`, `else if`, `catch` on the closing-brace line (`} else {`). Put **1 space** before `(` in control flow (`if (c)`), **0 spaces** in function decls/defs/calls (`f(x)`). Short functions and empty blocks may stay single-line (`void noop() {}`); never collapse `if`/`for`/`while` bodies onto one line.
- **Pointers, refs & initializers:** Right-align `*`/`&`/`&&` to the identifier (`const char *name`, `const std::string &text`, `Buffer &&moved`). Put **0 spaces** inside `(...)`, `[...]`, and `<...>`. Wrap constructor initializer lists before `:` and `,` at 4-space indent when >80 columns:
  ```cpp
  class BufferView {
  public:
    BufferView(const uint8_t *data, size_t length)
        : data_(data), length_(length) {}
  };
  ```
- **Calls, operators & alignment:** Bin-pack params/args within 80 cols; align wrapped args to `(` (or 4-space indent after `(`). Place binary/logical operators (`+`, `-`, `*`, `/`, `==`, `!=`, `&&`, `||`, `|`, `&`) at the **end** of broken lines. Never vertically align assignments, decls, or trailing comments.
- **Includes, `using` & preprocessor:** Sort `#include` case-sensitively within blank-line groups (matching primary header first, then project headers, then `<...>`). Sort contiguous `using` decls lexicographically. Keep preprocessor directives (`#if`, `#define`, etc.) at column 0.
- **Config files:** Never create `.clang-format` unless explicitly requested.

## Verification

- Check: `clang-format --dry-run --Werror --style=LLVM <paths...>` (must exit `0`).
- Fix: `clang-format -i --style=LLVM <paths...>`.
- Markdown snippets: `clang-format --dry-run --Werror --style=LLVM --assume-filename=snippet.cpp < snippet.cpp`.
