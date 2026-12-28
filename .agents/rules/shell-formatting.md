---
trigger: glob
globs: "**/*.sh, **/*.bash, **/*.ksh, **/*.mksh, **/*.zsh, **/*.bats, **/*.env"
description: >-
  Enforces default shfmt formatting across shell scripts, extensionless shebang
  scripts, and embedded Markdown shell snippets.
---

# Shell Script Formatting

Match default `shfmt` formatting across shell scripts, extensionless shebang scripts (`#!/bin/sh`, `#!/usr/bin/env bash`, etc.), and fenced `sh`/`bash`/`shell` Markdown snippets.

## Rules

- **Indentation & whitespace:** Indent with **hard tabs** (never spaces). Collapse interior alignment spaces to 1 space (no vertical column alignment). Max **1** consecutive blank line; strip trailing whitespace; **LF** (`\n`) endings; **1** trailing newline.
- **Shebang:** Start standalone scripts with an explicit shebang (`#!/usr/bin/env bash`, `#!/bin/sh`) for dialect detection (`bash` default when omitted).
- **Control flow & spacing:** Keep `; then`, `; do`, and function `{` on the header line (0 spaces before `;`, 1 space after). Put **1 space** inside `[ ... ]`, `[[ ... ]]`, and `{ ...; }`; **0 spaces** inside `(( ... ))` and `$(...)`.
- **`case` statements:** Keep pattern arms flush with `case`/`esac`; indent arm commands and `;;` by **1 tab**:
  ```sh
  case "${platform}" in
  linux)
  	target="x86_64-unknown-linux-gnu"
  	;;
  esac
  ```
- **Redirections, pipes & operators:** Put **0 spaces** between redirection operators and targets (`>output.txt`, `>>log.txt`, `<input.txt`, `2>&1`, `>/dev/null 2>&1`). Place `&&`, `||`, `|`, `|&` at the **end** of broken lines.
- **Assignments, quoting & heredocs:** Put **0 spaces** around `=` (`NAME="ttunlov"`). Preserve explicit quoting/expansions (`"${var}"`). Keep `<<'EOF'`/`<<EOF` verbatim; indent tab-stripped `<<-EOF` bodies and closing delimiter with tabs.
- **Config files:** Never create `.editorconfig` or pass custom printer override flags (`-i`, `-bn`, `-ci`, `-sr`, `-kp`, `-bl`, `-s`) unless explicitly requested.

## Verification

- Check: `shfmt -d <paths...>` (must exit `0`).
- Fix: `shfmt -w <paths...>`.
- Markdown snippets: `shfmt -d --filename=snippet.sh < snippet.sh`.
