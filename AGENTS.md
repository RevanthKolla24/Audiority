## Windows Testing Rules
- Never guess whether code builds or passes tests on Windows.
- Always work on a feature branch—never push directly to `main`.
- After making changes, push the current branch and monitor the "Windows Test" GitHub Actions workflow with `gh run watch`.
- If the Windows workflow fails, inspect the exact Windows error with `gh run view --log-failed`, fix the root cause, push again, and repeat until green.
- Keep all file edits strictly inside this repository.

## On-Demand Windows VM & Azure Testing (Codex & Antigravity)
- For interactive Windows app/GUI/audio testing beyond GitHub Actions, use `/Users/revanthkolla/Documents/Codex/win-test-bridge/win-test.sh` instead of guessing.
- **Recommend first, then let the user choose** between:
  1. **Local VMware Fusion (`--backend vmware`, VM: `codex-win`)** — Best for fast smoke tests and GUI/audio checks (`--gui` when visual inspection is needed).
  2. **Azure Cloud Windows 11 VM (`--backend azure`, VM: `codex-win-vm`)** — Best for heavy builds/installers (0 GB local Mac SSD, 0 local RAM/CPU).
- **Mandatory auto-close:** Always run via `win-test.sh` so the VM shuts down (`vmrun stop ... soft`) or deallocates (`az vm deallocate`) immediately when done; if `win-test.sh open` or `--keep-running` was used, always run `win-test.sh stop --backend <vmware|azure>` before finishing.
- Never create VMware snapshots or leave large build caches inside the local VM.

