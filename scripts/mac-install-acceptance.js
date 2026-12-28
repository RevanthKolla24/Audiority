// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Upgrades the public 1.8.0 by opening the app inside a new disk image, on a disposable CI Mac.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { packagedAcceptance, ownedRoot } = require('./packaged-acceptance');
const installed = '/Applications/Audiority.app', executable = `${installed}/Contents/MacOS/Audiority`;
const version = () => execFileSync('defaults', ['read', `${installed}/Contents/Info`, 'CFBundleShortVersionString'], { encoding: 'utf8' }).trim();
const running = () => { try { return execFileSync('pgrep', ['-f', `^${executable}`], { encoding: 'utf8' }).trim().split('\n'); } catch { return []; } };
const until = async (check, label) => { for (const end = Date.now() + 90000; Date.now() < end;) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 500)); } throw new Error(`Timed out: ${label}`); };

// A question without a window stops the whole process, so its answer must be in place before the
// first line of the app runs. Everything after that is the app's own startup and the real move.
async function launchAnswering(file, state, extra = '') {
  const child = spawn(file, ['--inspect-brk=0', `--user-data-dir=${state}`], { stdio: ['ignore', 'inherit', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let text = ''; const timer = setTimeout(() => reject(new Error(`No debugger address: ${text}`)), 30000);
    child.stderr.on('data', chunk => { text += chunk; const found = text.match(/ws:\/\/\S+/); if (found) { clearTimeout(timer); resolve(found[0]); } });
  });
  const socket = new WebSocket(address), waiting = new Map(); let id = 0, paused;
  const stopped = new Promise(resolve => { paused = resolve; });
  socket.onmessage = event => { const message = JSON.parse(event.data); if (message.method === 'Debugger.paused') paused(message.params.callFrames[0]); waiting.get(message.id)?.(message); };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  const send = (method, params) => new Promise(resolve => { waiting.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Debugger.enable'); await send('Runtime.runIfWaitingForDebugger');
  const frame = await stopped;
  const { result } = await send('Debugger.evaluateOnCallFrame', { callFrameId: frame.callFrameId, returnByValue: true, expression: `(() => {
    const { app, dialog } = require('electron');
    dialog.showMessageBox = async (...args) => { console.log('Asked:', args.at(-1).message, args.at(-1).detail); return { response: 0 }; };
    ${extra}
    return 'ready';
  })()` });
  assert.equal(result.result.value, 'ready', JSON.stringify(result));
  await send('Debugger.disable'); await send('Debugger.resume').catch(() => {}); socket.close();
  return child;
}

async function main([image, baseline, directory, expected]) {
  if (process.platform !== 'darwin' || process.env.CI !== 'true') throw new Error('This replaces /Applications/Audiority.app. It runs only on a disposable CI Mac.');
  await assert.rejects(fs.access(installed), 'Refusing to replace an existing Audiority installation.');
  const root = await ownedRoot(directory), volume = path.join(root, 'volume'), profile = path.join(root, 'state');
  execFileSync('ditto', ['-x', '-k', path.resolve(baseline), '/Applications']);
  assert.equal(version(), '1.8.0');
  await packagedAcceptance(executable, profile, { seedOnly: true, expectedVersion: '1.8.0' });
  await fs.mkdir(volume);
  // The image shows the license first; answer it the way a person would.
  execFileSync('/bin/sh', ['-c', 'yes Y | PAGER=cat hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$1" "$2" > /dev/null', 'attach', volume, path.resolve(image)]);
  try {
    const app = await launchAnswering(path.join(volume, 'Audiority.app/Contents/MacOS/Audiority'), path.join(root, 'image-state'));
    const closed = new Promise(resolve => app.once('exit', resolve));
    await until(() => { try { return version() === expected; } catch { return false; } }, 'the new version in Applications');
    await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(new Error('The copy on the disk image kept running.')), 30000))]);
    await until(() => running().length > 0, 'the installed copy to open by itself');
  } finally { execFileSync('/bin/sh', ['-c', 'hdiutil detach "$1" -force || true', 'detach', volume]); }
  await new Promise(resolve => setTimeout(resolve, 3000));
  for (const id of running()) try { process.kill(Number(id)); } catch { /* Already closed. */ }
  await until(() => !running().length, 'the reopened copy to quit');
  await packagedAcceptance(executable, profile, { verifyExisting: true, expectedVersion: expected });
  console.log(`Mac upgrade acceptance passed: 1.8.0 replaced by ${expected} from its disk image, reopened by itself, with profiles, settings, queue and finished movies kept.`);
}
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { launchAnswering };
