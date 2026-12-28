// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const { build, scripts } = require('../package.json');

test('installer targets use explicit agreements and bundle prepared tools', async () => {
  const { validateConfiguration } = require('app-builder-lib/out/util/config/config');
  await validateConfiguration(build, { add() {} });
  assert.deepEqual(build.mac.target, ['dmg', 'zip']);
  assert.deepEqual(build.publish, [{ provider: 'github', owner: 'RevanthKolla24', repo: 'Audiority' }]);
  assert.deepEqual(build.win.target, ['nsis']);
  assert.equal(build.nsis.perMachine, false);
  assert.equal(build.nsis.selectPerMachineByDefault, false);
  assert.equal(build.nsis.allowElevation, true);
  assert.equal(build.win.signExecutable, false);
  assert.ok(build.files.includes('!**/.DS_Store'));
  for (const script of ['start', 'test:ui', 'test:ui:list', 'test:ui:windows']) assert.ok(scripts[script].startsWith('node scripts/run-electron.js '));
  assert.equal(build.nsis.oneClick, false);
  assert.equal(build.nsis.allowToChangeInstallationDirectory, true);
  assert.equal(build.nsis.license, 'build/license.txt');
  assert.equal(build.dmg.license, build.nsis.license);
  assert.equal(build.icon, 'build/icon.png');
  assert.ok(fs.existsSync(path.join(root, build.icon)));
  assert.equal(build.win.icon, 'build/icon.ico');
  assert.equal(build.nsis.installerIcon, build.win.icon);
  assert.equal(build.nsis.uninstallerIcon, build.win.icon);
  const ico = fs.readFileSync(path.join(root, build.win.icon));
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 9);
  const firstImage = ico.readUInt32LE(18);
  assert.equal(firstImage, 6 + 9 * 16);
  assert.equal(ico.subarray(firstImage, firstImage + 8).toString('hex'), '89504e470d0a1a0a');
  const text = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n').trim();
  assert.ok(text(build.dmg.license).includes(text('LICENSE')));
  assert.ok(build.extraResources.some(r => r.from === 'THIRD_PARTY_NOTICES.md' && r.to === 'THIRD_PARTY_NOTICES.txt'));
  assert.ok(build.mac.extraResources.some(r => r.from === 'legal-tools' && r.to === 'tools'));
  assert.ok(build.win.extraResources.some(r => r.from === 'legal-tools-win' && r.to === 'tools'));
  for (const [target, folder] of [['mac', 'mac-arm64'], ['win', 'win-x64']]) assert.ok(build[target].extraResources.some(resource => resource.from === `build/native/${folder}` && resource.to === 'native' && resource.filter.includes('manifest.json')));
  assert.equal(scripts.prestart, 'node scripts/prepare-native.js');
  assert.equal(scripts.pretest, scripts.prestart);
  assert.ok(build.extraResources.some(r => r.from === build.dmg.license && r.to === 'license.txt'));
  assert.ok(scripts.pack.startsWith('npm run prepare:tools -- --host &&'));
  assert.ok(scripts['dist:mac'].startsWith('npm run prepare:tools -- mac &&'));
  assert.ok(scripts['dist:win'].startsWith('npm run prepare:tools -- win &&'));
});

test('release validation rejects missing notices and wrong-platform tools without staging files', () => {
  const os = require('node:os');
  const { validateTools } = require('../scripts/prepare-tools');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'audiority-release-tools-'));
  try {
    assert.throws(() => validateTools('win', directory), /target-specific license/);
    fs.writeFileSync(path.join(directory, 'ffmpeg-license.txt'), 'Test license notice '.repeat(20));
    fs.writeFileSync(path.join(directory, 'ffmpeg.exe'), Buffer.alloc(64));
    assert.throws(() => validateTools('win', directory), /Windows PE x64/);
    fs.writeFileSync(path.join(directory, 'ffmpeg'), Buffer.alloc(64));
    assert.throws(() => validateTools('mac', directory), /Mach-O arm64/);
    assert.throws(() => validateTools('linux', directory), /Unsupported target/);
    assert.ok(!fs.existsSync(path.join(directory, 'tools')));
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

for (const newline of ['\n', '\r\n']) test(`release builds have read-only tokens and immutable actions (${JSON.stringify(newline)})`, () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/release.yml'), 'utf8').replace(/\r\n/g, '\n').replace(/\n/g, newline).replace(/\r\n/g, '\n');
  assert.match(workflow, /\npermissions:\n  contents: read\n/);
  assert.equal((workflow.match(/contents: write/g) || []).length, 1);
  assert.match(workflow, /  publish:[\s\S]*?    permissions:\n      contents: write/);
  const actions = [...workflow.matchAll(/uses: ([^\s#]+)/g)].map(match => match[1]);
  assert.ok(actions.length >= 5);
  for (const action of actions) {
    if (action === './.github/actions/windows-acceptance') continue;
    assert.match(action, /^[\w.-]+\/[\w.-]+@[a-f0-9]{40}$/);
  }
  assert.equal((workflow.match(/persist-credentials: false/g) || []).length,
    actions.filter(action => action.startsWith('actions/checkout@')).length);
});
