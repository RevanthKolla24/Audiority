// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: sleep } = require('node:timers/promises');
const execute = promisify(execFile);
const { packagedAcceptance, ownedRoot, powershell } = require('./packaged-acceptance');
const { windowsUpdateAcceptance } = require('./windows-update-acceptance');

const scriptArgs = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File'];
async function installationState() {
  const result = await execute(powershell(), [...scriptArgs, path.join(__dirname, 'windows-install-state.ps1')], { windowsHide: true, timeout: 30000 });
  return JSON.parse(result.stdout.trim() || '[]');
}
async function nsis(installer, { scope = 'default', directory, update = false } = {}) {
  const args = [...scriptArgs, path.join(__dirname, 'invoke-nsis.ps1'), '-Installer', installer, '-Scope', scope];
  if (directory) args.push('-Directory', directory);
  if (update) args.push('-Update');
  await execute(powershell(), args, { windowsHide: true, timeout: 150000, maxBuffer: 1024 * 1024 });
}
// The updater promises to reopen Audiority without a click.
async function assertReopened(executable) {
  const query = `Get-CimInstance Win32_Process -Filter "Name='Audiority.exe'" | Where-Object { $_.ExecutablePath -eq '${executable.replaceAll("'", "''")}' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $_.ProcessId }`;
  const find = async () => (await execute(powershell(), ['-NoProfile', '-NonInteractive', '-Command', query], { windowsHide: true, timeout: 30000 })).stdout.trim().split(/\s+/).filter(Boolean);
  let ids = [];
  for (const end = Date.now() + 60000; !ids.length && Date.now() < end;) { ids = await find(); if (!ids.length) await sleep(500); }
  assert.equal(ids.length, 1, 'The updated app must open again by itself.');
  await sleep(3000);
  await execute(path.join(process.env.SystemRoot, 'System32', 'taskkill.exe'), ['/PID', ids[0], '/T', '/F'], { windowsHide: true });
}
async function uninstall(directory) {
  const files = (await fs.readdir(directory)).filter(name => /^Uninstall .*\.exe$/i.test(name));
  assert.equal(files.length, 1, 'Expected a single NSIS uninstaller.');
  await nsis(path.join(directory, files[0]));
  // NSIS can exit its launcher before the temporary uninstaller finishes.
  await waitForUnregistration();
}
async function waitForUnregistration({ readState = installationState, timeoutMs = 120000, intervalMs = 250 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let state;
  do {
    state = await readState();
    if (state.length === 0) return;
    if (Date.now() >= deadline) break;
    await sleep(Math.min(intervalMs, Math.max(0, deadline - Date.now())));
  } while (Date.now() <= deadline);
  assert.deepEqual(state, [], 'The test installation must be unregistered.');
}
async function assertScope(directory, scope, version) {
  const state = await installationState(); assert.equal(state.length, 1);
  assert.equal(state[0].scope, scope); assert.equal(state[0].DisplayVersion, version);
  assert.equal(path.resolve(state[0].InstallLocation).toLowerCase(), path.resolve(directory).toLowerCase());
}

async function windowsInstallAcceptance({ installer, baselineUser, baselineMachine, root, version }) {
  if (process.platform !== 'win32' || process.env.CI !== 'true') throw new Error('Installer automation requires a clean disposable Windows CI account. Use the manual checklist on a personal PC.');
  root = await ownedRoot(root);
  assert.equal(require('semver').gt(version, '1.8.0'), true, 'Upgrade acceptance requires a newer candidate version than v1.8.0.');
  assert.deepEqual(await installationState(), [], 'Refusing to replace an existing Audiority installation.');
  const os = require('node:os');
  const report = { version, platform: process.platform, architecture: process.arch, system: { release: os.release(), version: os.version(), cpu: os.cpus()[0]?.model, cores: os.cpus().length, memoryBytes: os.totalmem() }, tests: [], manualPending: ['physical Windows 11 displays', 'external/network storage', 'interactive UAC and installer cancellation', 'genuine DTS-HD and target-player playback'] };
  let installed;
  try {
    installed = path.join(root, 'Fresh current user ü');
    await nsis(installer, { directory: installed });
    await assertScope(installed, 'HKCU', version);
    await packagedAcceptance(path.join(installed, 'Audiority.exe'), path.join(root, 'fresh-app'), { expectedVersion: version });
    report.tests.push('fresh default install uses HKCU; actual installed app acceptance passed');
    await uninstall(installed); installed = null;
    for (const [scope, baseline, registry] of [['currentuser', baselineUser, 'HKCU'], ['allusers', baselineMachine, 'HKLM']]) {
      installed = path.join(root, `Original ${scope} ü`);
      await nsis(baseline, { scope, directory: installed });
      await assertScope(installed, registry, '1.8.0');
      const profile = path.join(root, `${scope}-state`), executable = path.join(installed, 'Audiority.exe');
      await packagedAcceptance(executable, profile, { seedOnly: true, expectedVersion: '1.8.0' });
      report.tests.push({ scope, updater: await windowsUpdateAcceptance(executable, profile, path.dirname(installer), version) });
      // No scope or /D override: the new per-user-default installer must detect
      // the existing scope and preserve its chosen installation directory.
      await nsis(installer, { update: true });
      await assertReopened(executable);
      await assertScope(installed, registry, version);
      await packagedAcceptance(executable, profile, { verifyExisting: true, expectedVersion: version });
      report.tests.push(`${scope} upgrade preserved installation scope/location and application data`);
      await uninstall(installed); installed = null;
    }
    await fs.writeFile(path.join(root, 'windows-installer-report.json'), JSON.stringify(report, null, 2));
    console.log(`Native Windows installer acceptance passed. Reports: ${root}`);
    return report;
  } finally {
    if (installed && path.relative(root, installed).split(path.sep)[0] !== '..') {
      try { await uninstall(installed); } catch (error) { console.error(`Test installation cleanup failed: ${error.message}`); }
    }
  }
}
if (require.main === module) {
  const args = process.argv.slice(2), option = name => { const index = args.indexOf(name); return index < 0 ? undefined : args[index + 1]; };
  const values = { installer: option('--installer'), baselineUser: option('--baseline-user'), baselineMachine: option('--baseline-machine'), root: option('--root'), version: option('--version') };
  if (Object.values(values).some(value => !value)) { console.error('Required: --installer PATH --baseline-user PATH --baseline-machine PATH --root EMPTY_DIRECTORY --version VERSION'); process.exitCode = 1; }
  else windowsInstallAcceptance(values).catch(error => { console.error(error); process.exitCode = 1; });
}
module.exports = { windowsInstallAcceptance, installationState, waitForUnregistration };
