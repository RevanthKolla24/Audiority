---
name: handoff-review
description: Review the work Codex or Gemini did while Claude was unavailable, then merge, refactor or reject it.
argument-hint: "[branch]"
disable-model-invocation: true
---

# Review fallback work

Branch to review, or all unreviewed ones if empty: $ARGUMENTS

Read `.ai/HANDOFF.md` in the main checkout first (`/bin/sh .claude/hooks/handoff.sh log`).

1. Compare the **Return log** with the real commits, pull requests and CI results. List every `codex/*` or `gemini/*` branch, local or on `origin`, that the log misses.
2. Read each branch's full diff against the base named in its task. Check:
   - scope: only what the task asked for
   - the off-limits files and proposal rules in `AGENTS.md`
   - new or updated dependencies
   - weakened, deleted or skipped tests
   - the file-safety rules in `CLAUDE.md`
3. Rerun the relevant tests. The reported results are not proof.
4. Give a verdict for each branch:
   - **merge**
   - **refactor**: fix it on that branch
   - **reject**: log the reason. The branch stays until the user agrees to delete it
5. Ask the user before any merge, pull request close or branch deletion.
6. Then answer the **Proposals for Claude**, record **Decisions**, and mark reviewed entries `Status: reviewed`. A `WIP:` commit may be undone with `git reset --soft HEAD~1`, but only if it is unpushed and still the latest commit. Resume the work under **Now**.
