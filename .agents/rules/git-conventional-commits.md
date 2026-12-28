---
trigger: model_decision
description: >-
  Enforces Conventional Commits 1.0.0 formatting, atomic staging, in-progress
  operation safety, pre-commit hygiene, and non-destructive git commit workflow.
---

# Git Conventional Commits

Make atomic Git commits conforming to the Conventional Commits 1.0.0 specification (`reference-materials/conventionalcommits.org/content/v1.0.0/index.md`).

## Rules

- **Message format (Conventional Commits 1.0.0):**
  - Header: `<type>[optional (<scope>)][optional !]: <description>` — lowercase `type` and noun `scope`, required `: ` separator, imperative-mood summary, <=72 characters, no trailing period.
  - Body (optional): begins one blank line after the header; free-form paragraphs explaining _why_ the change was made, not restating the diff.
  - Footers (optional): begin one blank line after the body; format as `Token: value` (preferred so Git parses trailers) or `Token #value`, using `-` in place of spaces in tokens (e.g., `Refs: #123`, `Reviewed-by: Name`).
  - Breaking changes: mark with `!` immediately before `:` and/or an uppercase `BREAKING CHANGE: <description>` (or `BREAKING-CHANGE: <description>`) footer; correlates with SemVer `MAJOR` for any commit type.
  - Core & standard types: `feat` (new feature, SemVer `MINOR`), `fix` (bug fix, SemVer `PATCH`), plus `build`, `chore`, `ci`, `docs`, `perf`, `refactor`, `revert` (include `Refs: <sha>` footer), `style`, `test`. Defer to repo-specific commit rules (`git log --oneline -10`, `CONTRIBUTING.md`, commitlint config) if they narrow this list.
- **Inspect state before staging:**
  - Check `git status --porcelain`, `git diff --staged`, and `git diff`. Never create an empty commit unless completing an active merge (`MERGE_HEAD`).
  - Check for in-progress operations as separate commands (never chained with `&&`): `git rev-parse -q --verify --symbolic-full-name MERGE_HEAD` (and `CHERRY_PICK_HEAD`, `REVERT_HEAD`), `git diff --name-only --diff-filter=U --no-relative`, and `git status --long`.
  - **If an operation or unmerged state is active:** never unstage or split the commit. Stop and ask on rebase, `am`, cherry-pick, revert, or non-text/binary/delete-modify conflicts (`git status --porcelain=v2`). For resolvable text conflicts (`u UU N...` or `u AA N...` with non-binary diff), verify zero conflict markers (`git add --resolved -- <paths>` on Git >=2.56, or `git diff --check -- <paths>` then `git add -- <paths>`). Ask before staging unrelated edits (`git diff --name-only --no-relative`, `git ls-files --others --exclude-standard`) or Git-quoted paths. Finish with `git commit --no-edit` (preserving Git's prepared message).
- **Atomic staging & commit hygiene:**
  - Put one logical change per commit; keep formatting-only edits, refactors, and features in separate commits. Split multi-concern or oversized (>~300–1000 line) diffs into clean atomic commits.
  - Stage explicit paths or quoted globs (`git add -- <paths>`, `git add -- '*.test.*'`). Unstage unrelated files first with `git reset -q -- <paths>`. Never use interactive `git add -p` or `git add -i`.
  - Inspect `git diff --staged --name-only` before committing; never commit secrets (`.env`, credentials, private keys) or ignored build outputs. Run relevant checks (`just check`, affected tests) before committing.
  - Pass multi-paragraph messages with repeated `-m` flags (one `-m` per paragraph), or `-F <file>` for long messages.
- **Safety boundaries:**
  - Never modify Git config or use `--no-verify` unless explicitly requested.
  - If a pre-commit hook fails, fix the issue, re-stage, and run `git commit` again — never use `--amend` to overwrite the previous commit.
  - Never rewrite history (`git reset --hard`, `git rebase`, `git commit --amend`) or push/force-push unless explicitly instructed.

## Verification

- Run `git log -1 --stat --first-parent` and `git status --porcelain` to confirm the commit message, staged file set, and remaining working tree state.
