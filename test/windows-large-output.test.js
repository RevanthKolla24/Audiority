// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { run } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { ownedOutputTransport } = require('../src/owned-output');

// Opt in on the actual Windows drive: this writes about 4.6 GB, then removes
// only its disposable directory. No large-file cost in ordinary test runs.
test('native Windows handle output crosses 4 GiB and remains decodable and seekable', {
  skip: process.platform !== 'win32' || process.env.AUDIORITY_LARGE_OUTPUT_TEST !== '1', timeout: 300000
}, async t => {
  const root = await fs.mkdtemp(path.join(process.env.AUDIORITY_LARGE_OUTPUT_DIR || os.tmpdir(), 'audiority-large-output-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tools = toolPaths(), transport = ownedOutputTransport(), file = path.join(root, 'large.mkv'), handle = await fs.open(file, 'wx', 0o600);
  let lastBytes = 0;
  try {
    await run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'anullsrc=r=192000:cl=5.1(side)',
      '-t', '2000', '-c:a', 'pcm_s16le', '-progress', transport.progressUrl, '-nostats', ...transport.args], {
      outputFd: handle.fd, outputTransport: transport, onProgressLine: line => {
        if (line.startsWith('total_size=')) lastBytes = Math.max(lastBytes, Number(line.slice(11)) || 0);
      } });
  } finally { await handle.close(); }
  assert.ok((await fs.stat(file)).size > 2 ** 32); assert.ok(lastBytes > 2 ** 32);
  const probe = JSON.parse((await run(tools.ffprobe, ['-v', 'error', '-show_format', '-of', 'json', file])).stdout);
  assert.ok(Math.abs(Number(probe.format.duration) - 2000) < 0.1);
  await run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-i', file, '-map', '0:a', '-f', 'null', 'NUL']);
  const seek = await run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-ss', '1990', '-i', file, '-t', '1', '-c:a', 'pcm_s16le', '-f', 'hash', '-hash', 'sha256', '-']);
  const expected = crypto.createHash('sha256').update(Buffer.alloc(192000 * 6 * 2)).digest('hex');
  assert.equal(seek.stdout.trim(), `SHA256=${expected}`); assert.equal(seek.stderr, '');
});
