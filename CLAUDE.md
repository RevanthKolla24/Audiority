# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Claude is the lead on this repo: architecture, priorities and final review. `AGENTS.md` is for other agents, which act as fallback contributors.
`.ai/HANDOFF.md` (local, ignored by Git) is the log shared with them.
Branches named `codex/*` or `gemini/*` are merged only through `/handoff-review`.

**Exception:** if `.ai/LEAD` says `codex`, the user has made Codex the lead. Say so before changing anything. When the user says "Claude takes the lead":

1. Read **Now**, **Decisions** and the **Return log** in `.ai/HANDOFF.md`, and the newest file in `.ai/sessions/`.
2. Compare them with `git log`, `git status`, all local and remote branches (Codex uses ordinary branch names while it leads) and open pull requests (`gh pr list`).
3. Report uncommitted edits, unmerged branches and anything the notes do not explain.
4. Write `claude` to `.ai/LEAD` and record the date under **Decisions**.

`docs/agent-workflow.md` is the user's guide to switching.

## Windows Testing Rules
- Never guess whether code builds or passes tests on Windows.
- Always work on a feature branch—never push directly to `main`.
- After making changes, push the current branch and monitor the "Windows Test" GitHub Actions workflow with `gh run watch`.
- If the Windows workflow fails, inspect the exact Windows error with `gh run view --log-failed`, fix the root cause, push again, and repeat until green.
- Keep all file edits strictly inside this repository.

## On-Demand Windows VM & Azure Testing
- For interactive Windows app/GUI/audio testing beyond GitHub Actions, use `/Users/revanthkolla/Documents/Codex/win-test-bridge/win-test.sh` instead of guessing.
- **Recommend first, then let the user choose** between:
  1. **Local VMware Fusion (`--backend vmware`, VM: `codex-win`)** — Best for fast smoke tests and GUI/audio checks (`--gui` when visual inspection is needed).
  2. **Azure Cloud Windows 11 VM (`--backend azure`, VM: `codex-win-vm`)** — Best for heavy builds/installers (0 GB local Mac SSD, 0 local RAM/CPU).
- **Mandatory auto-close:** Always run via `win-test.sh` so the VM shuts down (`vmrun stop ... soft`) or deallocates (`az vm deallocate`) immediately when done; if `win-test.sh open` or `--keep-running` was used, always run `win-test.sh stop --backend <vmware|azure>` before finishing.
- Never create VMware snapshots or leave large build caches inside the local VM.

The "Windows Test" workflow mentioned above is `.github/workflows/validate-windows.yml` ("Non-publishing Windows validation"). It runs on pull requests or by hand, not on a plain push: `gh workflow run validate-windows.yml --ref <branch>`. `validate-native.yml` works the same way and also tests upgrading an installed Mac app.

## What this is

Audiority is an Electron desktop app (macOS arm64, Windows x64) that converts the audio tracks in movies to formats a receiver or player supports. Video is copied, never re-encoded, into a new MKV. Everything is plain CommonJS JavaScript: no bundler, TypeScript, UI framework or linter. The project is source-available, not open source. New source files start with the two SPDX lines used by the existing ones, and build/license.txt must contain the exact text of LICENSE.

## Commands

Needs Node.js 22.24 or newer, plus Xcode Command Line Tools (Mac) or Visual Studio C++ Build Tools (Windows) for the native helper.

```sh
npm install
npx --no-install install-electron
npm run prepare:tools:mac          # prepare:tools:windows on Windows
npm start -- --user-data-dir=/some/empty/folder
```

Plain `npm start` uses the same profile, queue and settings as the installed app.

| Command | What it covers |
| --- | --- |
| `npm test` | Unit tests and real conversions of generated media |
| `npm run test:ui` / `test:ui:list` | Classic design / list design in a real window |
| `npm run test:ui:windows` | Windows layout, on any OS; does not prove Windows behavior |
| `npm run test:features` | Uses every feature by its own button, including after a restart |
| `npm run test:restart` | Queue recovery across separate app processes |
| `npm run test:packaged -- --executable PATH --root EMPTY_DIR` | A built app |
| `npm run pack` / `dist:mac` / `dist:win` | Unpacked app / Mac DMG and ZIP / Windows installer |

One file or one test (run `npm run prepare:native` once first, since only the npm scripts do it for you):

```sh
node --test test/policy.test.js
node --test --test-name-pattern="part of the name" test/integration.test.js
```

Pushing a `v*` tag builds and publishes a public release (`release.yml`); the tag must match the version in `package.json`.

## Architecture

**Processes.** `src/main.js` owns all state: the queue (`items`), profiles, settings, the running conversions and every IPC handler. `src/preload.js` exposes named operations as `window.audiority`; main pushes changes back through one `update` channel using `send(type, data)`. The page is sandboxed with a strict CSP and has no Node access. A new operation needs a `handle(...)` in main and an entry in the preload. The `handle` wrapper also blocks most channels while the app is starting, sampling or quitting.

**From file to output:**
1. `imports.js` finds files, matches subtitle sidecars and picks output folders.
2. `Engine.inspect` (`engine.js`) probes the file. `policy.js` decides copy, extract the DTS core, or encode for each track, from the profile that `profiles.js` resolves. This plan is what the UI previews and what the engine runs. `conversion-plan.js` turns it into plain sentences, and `audio-output-map.js` maps source tracks to output tracks.
3. `Engine.convert` writes to a private temporary file, verifies it, then publishes it. Verification hashes copied packets, decodes changed audio and checks timing, subtitles and metadata.
4. The `start` handler in `main.js` runs the queue. `parallel.js` decides how many movies run at once, based on cores and drive type.

**File safety is the core promise.** Sources are never modified and existing files are never overwritten. Keep these intact:
- Temporary files are reserved and ownership-checked through `staging.js`. Never delete or rename one by path alone.
- `publication.js` publishes through a small native helper (`native/publication.c`) that refuses to replace an existing file. An intent is saved first, so a crash can be recovered at startup.
- `trash-original.js` moves an original to the Trash only after every check passes. If anything is uncertain, the original stays.
- Compare file IDs using `{ bigint: true }` stats. Windows IDs are too large for a normal Number and can wrongly look equal.

**Saved state.** JSON files in Electron's user-data folder, written and validated through `app-state.js`, `profile-library.js` and `themes.js` using atomic replaces. Damaged data is kept, never silently overwritten. `queue-writer.js` saves only the item properties in its `fields` list, so a new one that must survive a restart has to be added there and to what `validateQueue` checks and returns in `app-state.js`. Use a required save (`persistQueue(true)`) before steps that recovery depends on; ordinary saves are batched.

**UI.** `src/ui/` is plain scripts sharing one global scope, so the load order in `index.html` matters. `platform.js` sets `data-platform` and `data-design` on the root element before first paint, and the CSS branches on them. `renderer.js` holds the shared queue state and the Classic cards; `list-design.js` renders the list and side panel. Check UI changes in every design and on both platforms' layouts.

**Media tools.** Development uses `legal-tools/` or `legal-tools-win/`, falling back to the npm FFmpeg packages; `AUDIORITY_FFMPEG` and `AUDIORITY_FFPROBE` override both. Packaged apps use only the bundled copies. Versions and hashes are pinned in `scripts/*-toolchain.json`, and packaging fails if they do not match.

Tests that need genuine DTS-HD media are skipped unless `AUDIORITY_TEST_DTSHD=1` and `AUDIORITY_DTSHD_FIXTURE=/path/to/file` are both set (see `docs/dtshd-acceptance.md`). The README is the reference for feature behavior; update it when behavior changes.
