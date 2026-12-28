// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { publishOutput, renameExclusive, fileIdentity, inspectPublicationIntent, recoverPublicationIntents, checkPublicationSupport } = require('../src/publication');
const { prepareNative, validateNative } = require('../scripts/prepare-native');
const { sourceIdentity, validOutput } = require('../src/source-safety');
const { loadQueue, saveQueue, cleanupOrphanedTempFiles } = require('../src/app-state');
const target = process.platform === 'darwin' && process.arch === 'arm64' ? 'mac' : process.platform === 'win32' && process.arch === 'x64' ? 'win' : '';
if (target) prepareNative(target);
const unsupportedLink = async () => { throw Object.assign(new Error('No links'), { code: 'ENOTSUP' }); };

test('native exclusive rename preserves Unicode collisions and consumes only complete staging', { skip: !target }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-native-publish-'));
  try {
    const source = path.join(root, '.staging ü 日本語'), destination = path.join(root, 'episode ü 日本語.mkv');
    await fs.writeFile(source, Buffer.alloc(1024 * 1024, 1)); await fs.writeFile(destination, 'keep existing');
    await assert.rejects(renameExclusive(source, destination), { code: 'EEXIST' });
    assert.equal(await fs.readFile(destination, 'utf8'), 'keep existing');
    const published = await publishOutput(source, root, 'episode ü 日本語', { io: { ...fs, link: unsupportedLink } });
    assert.equal(path.basename(published.destination), 'episode ü 日本語 (1).mkv');
    assert.equal((await fs.stat(published.destination)).size, 1024 * 1024);
    await assert.rejects(fs.access(source), { code: 'ENOENT' });
    await checkPublicationSupport(root);
    assert.deepEqual((await fs.readdir(root)).sort(), ['episode ü 日本語 (1).mkv', 'episode ü 日本語.mkv'].sort());
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('publication refuses exposure when intent persistence fails and reconciles a committed move with a lost response', { skip: !target }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-native-intent-'));
  try {
    const source = path.join(root, '.staging'); await fs.writeFile(source, 'complete verified media');
    await assert.rejects(publishOutput(source, root, 'result', { onIntent: async () => { throw new Error('queue save failed'); } }), /queue save failed/);
    assert.deepEqual(await fs.readdir(root), ['.staging']);
    const published = await publishOutput(source, root, 'result', { io: { ...fs, link: unsupportedLink }, rename: async (from, to, options) => { await renameExclusive(from, to, options); throw new Error('Response lost after commit'); } });
    assert.equal(published.recovered, true);
    assert.equal(await fs.readFile(published.destination, 'utf8'), 'complete verified media');
    const foreign = path.join(root, 'foreign.mkv'); await fs.writeFile(foreign, 'foreign bytes');
    const item = { publicationIntent: { destination: foreign, temporaryOutput: source, identity: await sourceIdentity(published.destination) } };
    await recoverPublicationIntents([item]);
    assert.equal(item.status, 'Needs attention');
    assert.equal(await fs.readFile(foreign, 'utf8'), 'foreign bytes');
    const alias = path.join(root, 'alias'); await fs.symlink(published.destination, alias);
    await assert.rejects(publishOutput(alias, root, 'unsafe'), /regular file/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

for (const phase of ['before', 'after']) test(`process termination ${phase} atomic publication never leaves a partial final name and restores intent`, { skip: !target, timeout: 15000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-publication-kill-'));
  let child;
  try {
    const source = path.join(root, 'original.mkv'), stage = path.join(root, '.complete.partial.mkv');
    await fs.writeFile(source, 'original source'); await fs.writeFile(stage, Buffer.alloc(4 * 1024 * 1024, 7));
    const script = `
      const fs = require('node:fs/promises'), path = require('node:path');
      const { publishOutput } = require(${JSON.stringify(path.resolve('src/publication'))});
      const { saveQueue } = require(${JSON.stringify(path.resolve('src/app-state'))});
      const { sourceIdentity } = require(${JSON.stringify(path.resolve('src/source-safety'))});
      process.channel.ref();
      (async () => {
        const root = process.argv[1], phase = process.argv[2], stage = path.join(root, '.complete.partial.mkv');
        await publishOutput(stage, root, 'finished', { io: { ...fs, link: async () => { throw Object.assign(new Error('unsupported'), { code: 'ENOTSUP' }); } }, onIntent: async publicationIntent => {
          const item = { id: 'job', file: path.join(root, 'original.mkv'), status: 'Publishing', temporaryOutput: stage, temporaryOutputSnapshot: await sourceIdentity(stage), publicationIntent };
          await saveQueue(root, new Map([['job', item]]));
          if (phase === 'before') { process.send('ready'); await new Promise(() => {}); }
        } });
        process.send('ready'); setInterval(() => {}, 1000);
      })().catch(error => { console.error(error); process.exit(1); });
    `;
    child = spawn(process.execPath, ['-e', script, root, phase], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let stderr = ''; child.stderr.on('data', chunk => { stderr += chunk; });
    await new Promise((resolve, reject) => {
      let interrupted = false;
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`Publication child timed out: ${stderr}`)); }, 10000);
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('message', () => { interrupted = true; child.kill('SIGKILL'); });
      child.once('close', () => { clearTimeout(timer); interrupted ? resolve() : reject(new Error(`Child exited before interruption: ${stderr}`)); });
    });
    const { state } = await loadQueue(root); await recoverPublicationIntents(state.items);
    const item = state.items[0];
    if (phase === 'after') {
      assert.equal(item.status, 'Complete'); assert.equal(item.publicationPending, true);
      assert.equal((await fs.stat(item.output)).size, 4 * 1024 * 1024);
      assert.equal(await validOutput(item.output, item.outputSnapshot), true);
    } else {
      assert.equal(item.status, 'Error');
      await assert.rejects(fs.access(path.join(root, 'finished.mkv')), { code: 'ENOENT' });
      assert.equal((await fs.stat(stage)).size, 4 * 1024 * 1024);
    }
    assert.equal(item.publicationIntent, undefined);
    assert.equal(await fs.readFile(source, 'utf8'), 'original source');
  } finally { if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); await fs.rm(root, { recursive: true, force: true }); }
});

test('native helper manifest rejects tampered bytes and mismatched source provenance', { skip: !target }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-helper-manifest-'));
  try {
    const binary = prepareNative(target), name = path.basename(binary);
    await fs.copyFile(binary, path.join(root, name));
    await fs.copyFile(path.join(path.dirname(binary), 'manifest.json'), path.join(root, 'manifest.json'));
    await fs.appendFile(path.join(root, name), 'tampered');
    assert.throws(() => validateNative(target, root), /provenance/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('publication recovery retains ambiguous staging during startup cleanup and preserves exact file IDs through queue storage', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-ambiguous-intent-'));
  try {
    const stage = path.join(root, `.movie.${require('node:crypto').randomUUID()}.partial.mkv`), destination = path.join(root, 'movie.mkv');
    await fs.writeFile(stage, 'verified media');
    const identity = await sourceIdentity(stage), fileId = await fileIdentity(stage);
    const item = { id: 'job', file: path.join(root, 'source.mkv'), status: 'Publishing', temporaryOutput: stage, temporaryOutputSnapshot: identity, publicationIntent: { temporaryOutput: stage, destination, identity, fileId } };
    await saveQueue(root, new Map([['job', item]]));
    const restored = (await loadQueue(root)).state.items;
    assert.deepEqual(restored[0].publicationIntent.fileId, fileId);
    await recoverPublicationIntents(restored, { ...fs, lstat: async (file, options) => { if (file === destination) throw Object.assign(new Error('Offline output'), { code: 'EIO' }); return fs.lstat(file, options); } });
    assert.equal(restored[0].status, 'Needs attention');
    assert.equal(await cleanupOrphanedTempFiles(root, { items: restored }), 0);
    assert.equal(await fs.readFile(stage, 'utf8'), 'verified media');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('publication recovery does not confuse distinct 64-bit inode IDs rounded to the same JavaScript number', async () => {
  const normal = { dev: 1, ino: Number(9007199254740993n), size: 10, mtimeMs: 1, ctimeMs: 1, isFile: () => true, isSymbolicLink: () => false };
  const intent = { temporaryOutput: '/stage', destination: '/destination', identity: normal, fileId: { dev: '1', ino: '9007199254740993', mtimeNs: '1000000' } };
  const io = { lstat: async (file, options) => options?.bigint ? { ...normal, dev: 1n, ino: file === '/stage' ? 9007199254740993n : 9007199254740992n, mtimeNs: 1000000n } : normal };
  assert.equal((await inspectPublicationIntent(intent, io)).state, 'unpublished');
});
