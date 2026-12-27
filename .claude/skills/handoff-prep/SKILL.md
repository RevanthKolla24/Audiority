---
name: handoff-prep
description: Update the Codex handoff log so fallback work can continue. Suggest it when usage is running low or at a natural stopping point.
argument-hint: "[focus]"
allowed-tools: Bash(git status:*), Bash(git log:*), Bash(git branch:*), Bash(/bin/sh .claude/hooks/handoff.sh log)
---

# Prepare the handoff

Usage may be nearly gone, so be brief. Run no tests, read no code beyond what is below, and start no subagents.

Focus, if given: $ARGUMENTS

## Current state

Branch:
!`git branch --show-current`

Uncommitted:
!`git status --short`

Recent commits:
!`git log --oneline -12`

!`/bin/sh .claude/hooks/handoff.sh log`

## Steps

1. Update **Now** in the shared log: goal, branch, last commit, done, next step, do not touch. Set the `Updated:` line.
2. Refresh **Queue**: at most five tasks, each with Base, Files, Change, Done when, Tests and Out of scope. A task must have a clear finish test and need no design decision. Mark anything half-finished as not safe for Codex, under **Do not touch**.
3. If this task has uncommitted edits, commit only its files as `WIP: <what>` on the feature branch, without pushing. Never use `git add -A`. Leave anything unclear and list it. Never commit on `main`, and never commit `AUDIT_2.0.md` or `TEST_REPORT_2.0.md`.
4. Finish with the sentence to paste into Codex: "Follow AGENTS.md and take the next ready task."

The repository is public. Keep security details out of commit messages.
