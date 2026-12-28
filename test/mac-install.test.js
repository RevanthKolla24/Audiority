// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const { runsFromDiskImage, offerInstall } = require('../src/mac-install');
const fail = code => async () => { throw Object.assign(new Error(code), { code }); };
const app = (changes = {}) => ({ isPackaged: true, isInApplicationsFolder: () => false, getPath: () => '/Volumes/Audiority/Audiority.app/Contents/MacOS/Audiority', getVersion: () => '2.0.0', ...changes });

test('only a packaged Mac app on a read-only disk image offers to install itself', async () => {
  const checked = [], readOnly = async folder => { checked.push(folder); return fail('EROFS')(); };
  assert.equal(await runsFromDiskImage(app(), { platform: 'darwin', access: readOnly }), true);
  assert.deepEqual(checked, ['/Volumes/Audiority']);
  assert.equal(await runsFromDiskImage(app(), { platform: 'darwin', access: async () => {} }), false, 'a writable folder is a deliberate choice');
  assert.equal(await runsFromDiskImage(app(), { platform: 'darwin', access: fail('EACCES') }), false);
  for (const [changes, platform] of [[{ isPackaged: false }, 'darwin'], [{ isInApplicationsFolder: () => true }, 'darwin'], [{}, 'win32']]) assert.equal(await runsFromDiskImage(app(changes), { platform, access: readOnly }), false);
});

test('installing replaces an older copy, never a running one, and Not now opens the app as usual', async () => {
  const run = async (answer, move) => {
    const shown = []; let moves = 0, prepared = 0;
    const moved = await offerInstall({ app: app({ moveToApplicationsFolder: options => { moves++; return move(options); } }), beforeMove: () => prepared++,
      dialog: { showMessageBox: async options => { shown.push(options); return { response: answer }; } } });
    return { moved, moves, prepared, shown };
  };
  const later = await run(1, () => assert.fail('must not move')); assert.equal(later.moved, false); assert.equal(later.moves, 0);
  assert.equal(later.shown[0].cancelId, 1); assert.match(later.shown[0].message, /2\.0\.0/);
  const done = await run(0, ({ conflictHandler }) => { assert.equal(conflictHandler('exists'), true); assert.equal(conflictHandler('existsAndRunning'), false); return true; });
  assert.deepEqual([done.moved, done.prepared, done.shown.length], [true, 1, 1]);
  for (const move of [() => false, () => { throw new Error('No permission'); }]) { const failed = await run(0, move); assert.equal(failed.moved, false); assert.match(failed.shown[1].detail, /drag Audiority into Applications/); }
});
