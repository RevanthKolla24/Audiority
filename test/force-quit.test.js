// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { run } = require('../src/engine');
const { toolPaths } = require('../src/tools');

// macOS only: Windows stops child processes with their parent.
const options = { skip: process.platform !== 'darwin', timeout: 30000 };
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const endless = ['-nostdin', '-v', 'error', '-re', '-f', 'lavfi', '-i', 'sine=d=120', '-f', 'null', '-'];
const short = ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'sine=d=1', '-f', 'null', '-'];

const children = parent => execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' })
  .split('\n').map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(match => match && Number(match[2]) === parent)
  .map(([, pid, , command]) => ({ pid: Number(pid), command }));
const watchers = parent => children(parent).filter(child => child.command.startsWith('/bin/sh '));
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(condition, what) {
  for (let i = 0; i < 100; i++) { const value = condition(); if (value) return value; await sleep(50); }
  assert.fail(`Timed out waiting for ${what}`);
}

test('the tools stop when the app is killed', options, async t => {
  const { ffmpeg } = toolPaths(null);
  const script = `const { run } = require(${JSON.stringify(require.resolve('../src/engine'))});
    for (let i = 0; i < 2; i++) run(${JSON.stringify(ffmpeg)}, ${JSON.stringify(endless)}).catch(() => {});`;
  const app = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
  const started = await until(() => { const list = children(app.pid); return list.length === 4 && list; }, 'two tools with their watchers');
  t.after(() => { for (const { pid } of started) if (alive(pid)) process.kill(pid, 'SIGKILL'); });
  const tools = started.filter(child => child.command.startsWith(ffmpeg));
  assert.equal(tools.length, 2);
  // Each tool has only its own output pipes. Holding a watcher's pipe would keep that watcher waiting.
  for (const { pid } of tools) {
    const pipes = execFileSync('/usr/sbin/lsof', ['-nP', '-a', '-p', String(pid), '-d', '0-255', '-F', 't'], { encoding: 'utf8' })
      .split('\n').filter(line => line === 'tunix' || line === 'tPIPE');
    assert.equal(pipes.length, 2);
  }
  app.kill('SIGKILL');
  await until(() => started.every(({ pid }) => !alive(pid)), 'the tools and watchers to end');
});

test('a tool still runs when its watcher cannot start', options, async () => {
  const { watchParent } = require('../src/parent-watch');
  const child = { pid: 123, once: () => assert.fail('nothing to stop') };
  watchParent(child, { start: () => { throw new Error('EAGAIN'); } });
});

test('no watcher is left after a tool succeeds, fails or is cancelled', options, async () => {
  const { ffmpeg } = toolPaths(null);
  const gone = () => until(() => !watchers(process.pid).length, 'the watcher to end');
  const succeeding = run(ffmpeg, ['-re', ...short]);
  await until(() => watchers(process.pid).length === 1, 'a watcher');
  await succeeding; await gone();
  await assert.rejects(run(ffmpeg, ['-nostdin', '-v', 'error', '-i', '/nonexistent', '-f', 'null', '-']), /exited with/); await gone();
  const controller = new AbortController();
  const cancelled = run(ffmpeg, endless, { signal: controller.signal });
  await until(() => watchers(process.pid).length === 1, 'a watcher');
  controller.abort();
  await assert.rejects(cancelled, /Cancelled/); await gone();
  await assert.rejects(run('/nonexistent/ffmpeg', []), { code: 'ENOENT' }); await gone();
});
