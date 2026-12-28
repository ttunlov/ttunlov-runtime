---
trigger: model_decision
description: >-
  Enforces trunk-based branching, worktree isolation, PR/push discipline,
  SemVer release tagging, and human-readable changelog maintenance.
---

# Git Workflow & Versioning

Treat commits as save points, short-lived branches and worktrees as sandboxes, and SemVer tags plus curated changelogs as the consumer contract.

## Rules

- **Trunk-based branching:**
  - Keep `main` always deployable. Work on short-lived branches (`feature/<slug>`, `fix/<slug>`, `refactor/<slug>`, `chore/<slug>`) merged within 1–3 days and deleted after merge; prefer feature flags over long-lived branches.
  - When asked to push and open a pull request, create a new branch first if currently on `main`, ensure the commit is clean and verified, push the branch, and open the PR with `gh pr create`. Never push or open a PR unless explicitly requested.
- **Worktrees for parallel streams:**
  - Isolate concurrent work streams with `git worktree add -b <branch> <path>` (or `git worktree add <path> <existing-branch>`) instead of stashing or switching branches in place; remove finished worktrees with `git worktree remove <path>`.
- **Save points & scoped summaries:**
  - Follow `implement slice -> test -> verify -> commit` rather than accumulating giant uncommitted trees.
  - Separate formatting, refactoring, and feature work into distinct commits/PRs so each is easy to review and revert.
  - For history investigation, prefer `git bisect`, `git log --grep`, `git diff <range> -- <path>`, and `git blame`.
- **Semantic Versioning & release tags:**
  - Version consumer-facing releases as `MAJOR.MINOR.PATCH`: breaking changes -> `MAJOR`, backward-compatible `feat` -> `MINOR`, backward-compatible `fix` -> `PATCH`. When unsure whether an observable behavior change is breaking, treat it as `MAJOR`.
  - Mark releases with immutable annotated tags (`git tag -a vX.Y.Z -m "Release X.Y.Z"`) and derive published version metadata from the tag rather than hand-editing scattered copies.
- **Curated changelogs:**
  - Maintain a human-readable changelog grouped by `Added`, `Changed`, `Fixed`, `Deprecated`, `Removed`, and `Security` (newest on top), written around user-observable impact — never dump raw `git log` output.
  - Update the changelog alongside the change while context is fresh, including migration notes for breaking changes and deprecations.

## Verification

- Branch work is isolated off `main` with clean, single-concern commits and zero unintended files.
- Releases have a SemVer bump matching observable impact, a matching annotated tag, and a curated changelog entry.
