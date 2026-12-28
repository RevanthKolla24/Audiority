// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { verifyCopiedStreams } = require('../src/copied-streams');
const hash = value => `SHA256:${value.repeat(64)}`;
const packet = (index, value) => `stream_index=${index}|pos=1|pts_time=0|duration_time=1|data_hash=${hash(value)}`;

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-combined-scans-'));
  const file = path.join(root, 'source.mkv'), output = path.join(root, 'output.mkv');
  await fs.writeFile(file, 'source'); await fs.writeFile(output, 'output');
  const streams = [
    { index: 0, codec_type: 'video', codec_name: 'mpeg4', width: 32, height: 32, extradata_size: 1, extradata_hash: hash('a') },
    { index: 2, codec_type: 'audio', codec_name: 'ac3' },
    { index: 3, codec_type: 'subtitle', codec_name: 'ass', tags: { title: 'Forced title | slash\\ 日本語' }, disposition: { default: 0, forced: 0 }, extradata_hash: hash('b') },
    { index: 4, codec_type: 'audio', codec_name: 'flac', sample_rate: '48000' },
    { index: 5, codec_type: 'attachment', codec_name: 'ttf', tags: { filename: 'font.ttf', mimetype: 'application/x-truetype-font' }, extradata_size: 10, extradata_hash: hash('c') }
  ];
  const item = { file, probe: { streams }, plan: { tracks: [{ index: 2, action: 'copy' }, { index: 4, action: 'encode', codec: 'ac3', sampleRate: 48000, keepOriginal: true }] } };
  const probe = { streams: [structuredClone(streams[0]), { ...streams[1], index: 1 }, { ...streams[3], index: 2 },
    { ...streams[2], index: 3, disposition: { default: 0, forced: 1 } }, { index: 4, codec_type: 'audio', codec_name: 'ac3' }, structuredClone(streams[4])] };
  const lines = { [file]: [packet(0, 'a'), packet(2, 'b'), packet(3, 'c'), packet(4, 'd')],
    [output]: [packet(0, 'a'), packet(1, 'b'), packet(3, 'c'), packet(2, 'd'), packet(4, 'e')] };
  return { root, file, output, item, probe, lines };
}

test('two packet scans cover video, originals, compatibility mapping, subtitle payload and font headers', async () => {
  const data = await fixture();
  try {
    const scanned = [];
    const result = await verifyCopiedStreams(data.item, data.output, data.probe, { tools: { ffprobe: 'probe' }, run: async (_tool, args, options) => {
      const file = args.at(-1); scanned.push(file); data.lines[file].forEach(options.onLine); return { stderr: '' };
    } });
    assert.deepEqual(scanned.sort(), [data.file, data.output].sort());
    assert.equal(result.packetScans, 2);
    assert.equal(result.source.get(4).span, 1); assert.equal(result.output.get(4).span, 1);
    for (const index of [0, 1, 2, 3]) {
      const original = data.lines[data.output][index]; data.lines[data.output][index] = original.replace(/data_hash=.*/, `data_hash=${hash('f')}`);
      await assert.rejects(verifyCopiedStreams(data.item, data.output, data.probe, { tools: { ffprobe: 'probe' }, run: async (_tool, args, options) => {
        data.lines[args.at(-1)].forEach(options.onLine); return { stderr: '' };
      } }), /copied .* content changed/);
      data.lines[data.output][index] = original;
    }
  } finally { await fs.rm(data.root, { recursive: true, force: true }); }
});

test('combined verification rejects changed video headers, subtitle metadata and fonts before publication', async () => {
  const data = await fixture();
  try {
    for (const change of [probe => { probe.streams[0].width++; }, probe => { probe.streams[3].tags = { title: 'different' }; }, probe => { probe.streams[5].extradata_hash = hash('f'); }]) {
      const probe = structuredClone(data.probe); change(probe);
      await assert.rejects(verifyCopiedStreams(data.item, data.output, probe, { tools: {}, run: () => assert.fail('No packet scan should follow a header mismatch') }), /Verification failed/);
    }
  } finally { await fs.rm(data.root, { recursive: true, force: true }); }
});

test('failed or malformed packet scans cancel peers and wait for them to drain', async () => {
  const data = await fixture(); let active = 0;
  try {
    await assert.rejects(verifyCopiedStreams(data.item, data.output, data.probe, { tools: {}, run: async (_tool, args, { signal, onLine }) => {
      active++;
      try {
        if (args.at(-1) === data.file) { await new Promise(resolve => setTimeout(resolve, 15)); onLine('stream_index=0|data_hash=SHA256:short'); }
        else await new Promise((resolve, reject) => {
          if (signal.aborted) return reject(new Error('Cancelled peer'));
          signal.addEventListener('abort', () => setTimeout(() => reject(new Error('Cancelled peer')), 20), { once: true });
        });
        return { stderr: '' };
      } finally { active--; }
    } }), /missing or malformed/);
    assert.equal(active, 0);
  } finally { await fs.rm(data.root, { recursive: true, force: true }); }
});

test('source artwork can lose its attached-picture flag but still requires matching image payload and format', async () => {
  const data = await fixture();
  try {
    Object.assign(data.item.probe.streams[0], { codec_name: 'mjpeg', disposition: { attached_pic: 1 } });
    Object.assign(data.probe.streams[0], { codec_name: 'mjpeg', disposition: { attached_pic: 0 } });
    data.lines[data.file][0] = `stream_index=0|data_hash=${hash('a')}`;
    const verify = () => verifyCopiedStreams(data.item, data.output, data.probe, { tools: {}, run: async (_tool, args, options) => {
      data.lines[args.at(-1)].forEach(options.onLine); return { stderr: '' };
    } });
    const result = await verify(); assert.equal(result.packetScans, 2);
    const original = data.lines[data.output][0];
    data.lines[data.output][0] = packet(0, 'f');
    await assert.rejects(verify(), /copied video content changed/);
    data.lines[data.output][0] = original; data.probe.streams[0].width++;
    await assert.rejects(verify(), /copied video format changed/);
  } finally { await fs.rm(data.root, { recursive: true, force: true }); }
});

test('artwork beside real video does not weaken the real video timing checks even with a changed output disposition', async () => {
  const data = await fixture();
  try {
    Object.assign(data.item.probe.streams[0], { codec_name: 'mjpeg', disposition: { attached_pic: 1 } });
    Object.assign(data.probe.streams[0], { codec_name: 'mjpeg', disposition: { attached_pic: 0 } });
    data.lines[data.file][0] = `stream_index=0|data_hash=${hash('a')}`;
    const video = { index: 6, codec_type: 'video', codec_name: 'mpeg4', width: 32, height: 32 };
    data.item.probe.streams.push(video); data.probe.streams.push({ ...video, disposition: { attached_pic: 1 } });
    data.lines[data.file].push(packet(6, 'f')); data.lines[data.output].push(packet(6, 'f'));
    const verify = () => verifyCopiedStreams(data.item, data.output, data.probe, { tools: {}, run: async (_tool, args, options) => {
      data.lines[args.at(-1)].forEach(options.onLine); return { stderr: '' };
    } });
    await verify();
    data.lines[data.output][0] = data.lines[data.output][0].replace('pts_time=0', 'pts_time=7');
    await verify(); // Artwork timestamps have no playback meaning.
    data.lines[data.output][0] = packet(0, 'a');
    data.lines[data.output][data.lines[data.output].length - 1] = packet(6, 'f').replace('pts_time=0', 'pts_time=0.5');
    await assert.rejects(verify(), /timing changed relative to the other streams|audio coverage.*intervals/);
  } finally { await fs.rm(data.root, { recursive: true, force: true }); }
});
