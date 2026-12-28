# Switching between Claude, Codex and Gemini

Claude normally leads this project and Gemini plans. When Claude is away, Codex can fill in or take over.

## Short version

- **Short break:** run `/handoff-prep` in Claude, then give Codex a task.
- **Long break:** tell Codex "Codex takes the lead".
- **Return:** say "Claude takes the lead".

Type the switching phrases yourself, in your own chat message. The choice stays until you switch again.

## What to do when

| Situation | What you do | What happens |
| --- | --- | --- |
| A normal day | Nothing special | Claude leads and Gemini plans |
| Claude is out for a few hours | Run `/handoff-prep`, then tell Codex "Follow AGENTS.md and take the next ready task" | Codex does one small task on a `codex/<task>` branch. When Claude is back, run `/handoff-review` |
| Claude is gone for months | Tell Codex "Codex takes the lead" | Codex takes on full-size work. You merge and release |
| Codex leads and runs low | Tell Codex "Prepare the handoff", then tell Gemini "Follow AGENTS.md and take the next ready task" | Gemini does one task on a `gemini/<task>` branch. When Codex is back, tell it "Review the fallback work" |
| Claude returns | Say "Claude takes the lead" to Codex or to Claude | Codex writes up where the work stands, or Claude catches up from the notes and Git. Then Claude leads again |
| You use a new Claude account | Open the same folder. If Codex was leading, say "Claude takes the lead" | Claude works from the files in the project |
| You forget to switch back | Open Claude | Claude says that Codex leads before it changes anything |
| You move to a new computer | Copy the `.ai/` folder across | Without it, Claude leads by default and the handoff notes are missing |

## Before you rely on it

- Let only one agent change the project at a time. They share one folder.
- While Codex leads, it cannot merge or release. You do both.
- Gemini has written rules only. Nothing blocks its commands.
- Codex skips the hooks that save its notes until you trust them (`/hooks` in its command-line version).
- Open the project in Codex under the folder spelling it trusts, currently `Documents/coding`. With `Documents/Coding`, no hooks loaded.
- The `.ai/` folder holds the lead setting and the handoff notes. It is not on GitHub.

What Codex does as lead is written in [codex-lead.md](codex-lead.md). The fallback rules are in [AGENTS.md](../AGENTS.md).
