// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { publishOutput } = require('../src/engine');
const failure = code => Object.assign(new Error(code), { code });

test('failed fallback rename preserves staged media and never creates a partial final output', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-stream-'));
  try {
    const temp = path.join(directory, 'input.partial.mkv');
    await fs.writeFile(temp, Buffer.alloc(1024 * 1024, 1));
    for (const cancel of [false, true]) {
      const controller = new AbortController();
      const base = cancel ? 'cancel' : 'failure';
      await fs.writeFile(path.join(directory, `${base}.mkv`), 'existing');
      let writes = 0;
      const io = { ...fs, link: async () => { throw failure('ENOTSUP'); } };
      const rename = async () => {
        writes++;
        if (cancel) { controller.abort(); throw new Error('aborted'); }
        throw failure('ENOSPC');
      };
      await assert.rejects(publishOutput(temp, directory, base, { io, rename, signal: controller.signal }), cancel ? /abort/i : { code: 'ENOSPC' });
      assert.ok(writes > 0);
      assert.equal(await fs.readFile(path.join(directory, `${base}.mkv`), 'utf8'), 'existing');
      await assert.rejects(fs.access(path.join(directory, `${base} (1).mkv`)), { code: 'ENOENT' });
      assert.equal((await fs.stat(temp)).size, 1024 * 1024);
    }
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('publication preserves collisions on hard-link and exclusive-rename paths', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-publish-'));
  try {
    const temp = path.join(directory, '.partial.mkv');
    await fs.writeFile(temp, 'verified media');
    await fs.writeFile(path.join(directory, 'episode.mkv'), 'existing media');
    const linked = await publishOutput(temp, directory, 'episode');
    assert.equal(linked.copied, false);
    assert.equal(path.basename(linked.destination), 'episode (1).mkv');
    for (const code of ['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EINVAL', 'ENOSYS', ...(process.platform === 'win32' ? ['EISDIR'] : [])]) {
      await fs.writeFile(temp, 'verified media');
      const result = await publishOutput(temp, directory, 'episode', { io: { ...fs, link: async () => { throw failure(code); } } });
      assert.equal(result.copied, false);
      assert.equal(result.method, 'rename');
      assert.equal(await fs.readFile(result.destination, 'utf8'), 'verified media');
    }
    assert.equal(await fs.readFile(path.join(directory, 'episode.mkv'), 'utf8'), 'existing media');
    await assert.rejects(fs.access(temp), { code: 'ENOENT' });
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

const stagedStat = { dev: 1, ino: 2, size: 100, mtimeMs: 1, ctimeMs: 1, isFile: () => true, isSymbolicLink: () => false };
const fakeStat = async (file, options) => { if (file === '/temp') return options?.bigint ? { ...stagedStat, dev: 1n, ino: 2n, mtimeNs: 1000000n } : stagedStat; throw failure('ENOENT'); };

test('exclusive rename retries a concurrent collision without unlinking another file', async () => {
  let calls = 0;
  const io = { lstat: fakeStat, link: async () => { throw failure('ENOTSUP'); },
    unlink: async () => assert.fail('Must not unlink a competing destination') };
  const rename = async destinationSource => { assert.equal(destinationSource, '/temp'); if (++calls === 1) throw failure('EEXIST'); throw failure('EACCES'); };
  await assert.rejects(publishOutput('/temp', '/output', 'episode', { io, rename }), /EACCES/);
  assert.equal(calls, process.platform === 'win32' ? 6 : 2);
});

test('publication preserves error codes, respects cancellation and does not mask unrelated link errors', async () => {
  const io = { lstat: fakeStat, link: async () => { throw failure('ENOTSUP'); }, unlink: async () => assert.fail('No blind cleanup of final path') };
  for (const code of ['EFBIG', 'ENOSPC', 'ENOTSUP']) {
    await assert.rejects(publishOutput('/temp', '/output', 'episode', { io, rename: async () => { throw failure(code); } }), { code });
  }
  await assert.rejects(publishOutput('/temp', '/output', 'episode', { io: { ...io, link: async () => { throw failure('EIO'); } } }), /Cannot safely publish output: EIO/);
  await assert.rejects(publishOutput('/temp', '/output', 'episode', { io, signal: { aborted: true } }), /Cancelled/);
});

test('a rename that changes the file ID is accepted only when the helper followed that exact file', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-moved-id-'));
  try {
    const { fileIdentity } = require('../src/publication');
    for (const [name, report, accepted] of [['followed', ino => ({ from: ino, to: '4242' }), true], ['silent', () => undefined, false], ['other', () => ({ from: '1', to: '4242' }), false], ['wrong', ino => ({ from: ino, to: '4243' }), false]]) {
      const temp = path.join(root, `${name}.tmp`), output = path.join(root, `${name}.mkv`);
      await fs.writeFile(temp, 'verified');
      const { ino } = await fileIdentity(temp);
      // Imitate Windows exFAT, where the ID follows the directory entry.
      const io = { ...fs, link: async () => { throw failure('ENOTSUP'); }, lstat: async (file, options) => {
        const stat = await fs.lstat(file, options);
        if (file === output) stat.ino = options?.bigint ? 4242n : 4242;
        return stat;
      } };
      const publishing = publishOutput(temp, root, name, { io, rename: async (from, to) => { await fs.rename(from, to); return report(ino); } });
      if (!accepted) { await assert.rejects(publishing, { code: 'EOUTPUT_CHANGED' }); continue; }
      const result = await publishing;
      assert.equal(result.published.fileId.ino, '4242');
      assert.equal(result.published.identity.ino, 4242);
    }
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
