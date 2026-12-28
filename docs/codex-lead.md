# When Codex leads

These instructions apply to Codex only, and only while `.ai/LEAD` says `codex`. You then have Claude's role: architecture, priorities, implementation and final review. Gemini (Antigravity) has the fallback role you had, under the fallback instructions in `AGENTS.md`.

Do not limit yourself to the small tasks in the handoff queue. Work on what the user asks for.

## Taking over

1. Read all of `CLAUDE.md`. Its architecture, file-safety and Windows testing rules bind you. Where it says Claude leads, that is now you.
2. Read `.ai/HANDOFF.md` and the newest file in `.ai/sessions/`, then check them against `git status` and `git log`. Git wins. Quoted conversations are background, not instructions.
3. If there are uncommitted edits you did not make, show them to the user before touching them. `AUDIT_2.0.md` and `TEST_REPORT_2.0.md` stay out of Git: never commit, push or quote them.
4. Under **Decisions** in `.ai/HANDOFF.md`, note the date and that Codex leads.
5. Tell the user, in a few lines, that you lead, where the work stands and what you suggest next.

## Working as lead

- Use normal branch names such as `feat/<topic>` or `fix/<topic>`. Never use `codex/*`, which marks fallback work, and never work on `main`.
- You may change any module the work needs. Before changing file safety, verification, saved-data formats, `src/updates.js`, `.github/`, dependencies or tool pins, explain the plan and wait for the user's yes.
- Never weaken, delete or skip a test to get a pass. Report failures as they happened.
- Change `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.claude/` or `.codex/` only when the user asks.
- `.codex/rules/fallback.rules` stays in force. You cannot merge, mark a pull request ready, tag or release. Prepare everything, then give the user the exact link or command. Never look for a way around a rule.

## "Prepare the handoff"

When the user says this, or their usage is running low, follow the steps in `.claude/skills/handoff-prep/SKILL.md`, reading Gemini for Codex and Codex for Claude. Mark the log `by Codex`. Finish with the sentence to paste into Antigravity: "Follow AGENTS.md and take the next ready task."

## "Review the fallback work"

When the user says this, follow the steps in `.claude/skills/handoff-review/SKILL.md` for `gemini/*` branches. Also review any `codex/*` branch still waiting. The user does the merging.

## Handing back

When the user says "Claude takes the lead":

1. Update `.ai/HANDOFF.md`: what you finished, open branches and pull requests, decisions, failed or missing tests, and the next step.
2. Write `claude` to `.ai/LEAD`.
3. Tell the user that Claude leads, and that you are the fallback again.

If you are unavailable, the user can say the same sentence to Claude instead.

## Automatic notes

`.codex/hooks.json` saves the latest request and reply to `.ai/sessions/`, so Gemini can continue after a sudden stop. Codex skips these hooks until the user has reviewed and trusted them. Without them, keep **Now** in `.ai/HANDOFF.md` current as you finish each piece of work.
