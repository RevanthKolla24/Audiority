// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { verifyCopiedStreams } = require('../src/copied-streams');

test('large subtitle and font collections share two bounded packet scans and drain on cancellation', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-subtitle-scans-'));
  try {
    const file = path.join(root, 'source'), output = path.join(root, 'output');
    await fs.writeFile(file, 'source'); await fs.writeFile(output, 'output');
    const hash = `SHA256:${'a'.repeat(64)}`;
    const streams = [{ index: 0, codec_type: 'video', codec_name: 'mpeg4' }, ...Array.from({ length: 200 }, (_, index) => ({ index: index + 1, codec_type: 'subtitle', codec_name: 'ass', extradata_hash: hash })), ...Array.from({ length: 50 }, (_, index) => ({ index: index + 201, codec_type: 'attachment', codec_name: 'ttf', extradata_hash: hash }))];
    const item = { file, probe: { streams }, plan: { tracks: [] } };
    let scans = 0, active = 0, peak = 0, release;
    const gate = new Promise(resolve => { release = resolve; });
    const run = async (_binary, _args, { signal, onLine }) => {
      scans++; active++; peak = Math.max(peak, active);
      try {
        if (scans === 2) release();
        await gate;
        if (signal.aborted) throw new Error('Cancelled');
        for (const stream of streams.filter(s => s.codec_type !== 'attachment')) onLine(`stream_index=${stream.index}|pts_time=0|duration_time=1|data_hash=${hash}`);
        return { stderr: '' };
      } finally { active--; }
    };
    const result = await verifyCopiedStreams(item, output, { streams }, { tools: {}, run });
    assert.equal(scans, 2); assert.equal(result.packetScans, 2); assert.equal(peak, 2); assert.equal(active, 0);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(verifyCopiedStreams(item, output, { streams }, { tools: {}, run, signal: controller.signal }), /Cancelled/);
    assert.equal(active, 0);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
