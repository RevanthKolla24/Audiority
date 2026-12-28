// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { saveState, statsDefaults, validateStats } = require('../src/app-state');

async function fixture(t, bytes = Buffer.from([0xff, 0, 123])) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-damaged-archive-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const target = path.join(root, 'statistics.json'); await fs.writeFile(target, bytes);
  const archive = `${target}.damaged-${crypto.createHash('sha256').update(bytes).digest('hex')}`;
  return { root, target, archive, bytes, save: () => saveState(root, 'statistics.json', statsDefaults(), validateStats) };
}

for (const bytes of [Buffer.alloc(0), Buffer.alloc(32768, 0xff)]) test(`repeated failed replacements reuse one exact ${bytes.length}-byte archive`, async t => {
  const f = await fixture(t, bytes), rename = fs.rename;
  const legacy = `${f.target}.damaged-legacy`, backup = `${f.target}.bak`;
  await fs.writeFile(legacy, 'legacy archive'); await fs.writeFile(backup, 'old backup');
  try {
    fs.rename = async () => { throw Object.assign(new Error('Target locked'), { code: 'EACCES' }); };
    for (let attempt = 0; attempt < 8; attempt++) await assert.rejects(f.save(), /Target locked/);
  } finally { fs.rename = rename; }
  assert.deepEqual(await fs.readFile(f.target), bytes);
  assert.deepEqual(await fs.readFile(f.archive), bytes);
  assert.deepEqual((await fs.readdir(f.root)).sort(), [path.basename(f.target), path.basename(f.archive), path.basename(legacy), path.basename(backup)].sort());
  await f.save();
  assert.equal(JSON.parse(await fs.readFile(f.target, 'utf8')).version, 1);
  assert.deepEqual(await fs.readFile(f.archive), bytes);
  assert.equal(await fs.readFile(legacy, 'utf8'), 'legacy archive');
  assert.equal(await fs.readFile(backup, 'utf8'), 'old backup');
});

for (const conflict of ['different bytes', 'directory', 'symlink', 'unreadable']) test(`a ${conflict} archive blocks replacement and is never overwritten`, async t => {
  const f = await fixture(t), open = fs.open;
  const foreign = path.join(f.root, 'foreign'); await fs.writeFile(foreign, 'foreign data');
  if (conflict === 'directory') await fs.mkdir(f.archive);
  else if (conflict === 'symlink') {
    try { await fs.symlink(foreign, f.archive); }
    catch (error) { if (process.platform === 'win32' && error.code === 'EPERM') return t.skip('Symlink creation needs Windows developer mode.'); throw error; }
  } else await fs.writeFile(f.archive, conflict === 'unreadable' ? f.bytes : Buffer.from('bad'));
  try {
    if (conflict === 'unreadable') fs.open = async (file, ...args) => {
      if (file === f.archive && args[0] === 'r') throw Object.assign(new Error('Archive unreadable'), { code: 'EACCES' });
      return open(file, ...args);
    };
    await assert.rejects(f.save(), /damaged data could not be preserved/);
  } finally { fs.open = open; }
  assert.deepEqual(await fs.readFile(f.target), f.bytes);
  assert.equal(await fs.readFile(foreign, 'utf8'), 'foreign data');
  if (conflict === 'different bytes') assert.equal(await fs.readFile(f.archive, 'utf8'), 'bad');
  if (conflict === 'symlink') assert.equal((await fs.lstat(f.archive)).isSymbolicLink(), true);
});

for (const replace of [false, true]) test(`failed partial archive write ${replace ? 'retains a replacement' : 'cleans only its owned file'}`, async t => {
  const f = await fixture(t), open = fs.open;
  try {
    fs.open = async (file, ...args) => {
      const handle = await open(file, ...args);
      if (file !== f.archive || args[0] !== 'wx') return handle;
      return { stat: options => handle.stat(options), close: () => handle.close(), writeFile: async bytes => {
        await handle.writeFile(bytes.subarray(0, 1));
        if (replace) {
          await fs.rename(file, `${file}.owned-partial`);
          await fs.writeFile(file, 'foreign replacement');
        }
        throw new Error('Partial write failed');
      } };
    };
    await assert.rejects(f.save(), /damaged data could not be preserved/);
  } finally { fs.open = open; }
  assert.deepEqual(await fs.readFile(f.target), f.bytes);
  if (replace) assert.equal(await fs.readFile(f.archive, 'utf8'), 'foreign replacement');
  else await assert.rejects(fs.stat(f.archive), { code: 'ENOENT' });
});
