// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// macOS leaves a child process running when its parent is killed, as by Force Quit. A small shell waits
// on a pipe that only the app can write to. Nothing is ever written, so reading ends when the app dies,
// and the shell then kills the tool. Windows stops child processes by itself.
const { spawn } = require('node:child_process');
const script = 'while read -r _; do :; done; kill -KILL "$1"';

// Call right after starting a tool. The watcher is killed as soon as the tool exits, before its pipe
// closes, so it cannot signal another process that later gets the same ID.
function watchParent(child, { platform = process.platform, start = spawn } = {}) {
  if (platform !== 'darwin' || !child.pid) return;
  let watcher;
  try { watcher = start('/bin/sh', ['-c', script, 'sh', String(child.pid)], { stdio: ['pipe', 'ignore', 'ignore'] }); }
  catch { return; } // The tool still runs without a watcher.
  watcher.on('error', () => {});
  watcher.stdin?.on('error', () => {});
  child.once('exit', () => watcher.kill('SIGKILL'));
}
module.exports = { watchParent };
