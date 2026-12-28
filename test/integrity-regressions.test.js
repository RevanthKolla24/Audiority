// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Engine, run, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { defaultSettings, resolveProfile } = require('../src/profiles');
const { verificationTimelines, compareTimeline } = require('../src/verification-timelines');

async function fixture(t, { gap = false, subtitles = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-integrity-regression-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new Engine(toolPaths()), source = path.join(root, 'original.mkv');
  engine.setProfile(resolveProfile({ ...defaultSettings(), conversionMode: 'dts-ac3', languageMode: 'all' }));
  const args = ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=160x96:r=24:d=4', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)'];
  if (subtitles) {
    const file = path.join(root, 'captions.srt');
    await fs.writeFile(file, '1\n00:00:00,000 --> 00:00:00,500\nOne\n\n2\n00:00:01,000 --> 00:00:01,500\nTwo\n\n3\n00:00:03,000 --> 00:00:03,500\nThree\n');
    args.push('-i', file);
  }
  args.push('-map', '0', '-map', '1');
  if (subtitles) args.push('-map', '2', '-c:s', 'srt');
  args.push('-t', '4', '-c:v', 'mpeg4', '-c:a', 'dca', '-strict', 'experimental');
  if (gap) args.push('-bsf:a', "noise=drop='between(pts*tb,1,2)'");
  await run(engine.tools.ffmpeg, [...args, source]);
  const item = await engine.inspect(source), before = await hashFile(source);
  return { root, engine, source, item, before };
}
for (const fault of ['missing audio', 'subtitle shift', 'subtitle duration', 'wrong bitrate']) test(`conversion refuses publication with ${fault}`, { timeout: 30000 }, async t => {
  const f = await fixture(t, { subtitles: fault.startsWith('subtitle') }), execute = f.engine.mediaRun;
  f.engine.mediaRun = (binary, args, options) => {
    if (options?.outputFd !== undefined) {
      if (fault === 'wrong bitrate') args = args.map(value => value === '640k' ? '384k' : value);
      else {
        const injected = fault === 'missing audio' ? ['-bsf:a:1', "noise=drop='between(pts*tb,1,2)'"] :
          fault === 'subtitle shift' ? ['-bsf:s:0', "setts=pts='if(eq(N,1),PTS+750,PTS)':dts='if(eq(N,1),DTS+750,DTS)'"] :
          ['-bsf:s:0', "setts=duration='if(eq(N,1),DURATION+500,DURATION)'"];
        args = [...args.slice(0, -1), ...injected, args.at(-1)];
      }
    }
    return execute(binary, args, options);
  };
  await assert.rejects(f.engine.convert(f.item, f.root), fault === 'wrong bitrate' ? /AC-3 bitrate/ : fault === 'missing audio' ? /audio coverage.*intervals/ : /subtitle cue timing/);
  assert.equal(await hashFile(f.source), f.before);
  assert.ok(!(await fs.readdir(f.root)).some(file => file.includes('.partial.') || file.endsWith('.audiority.mkv')));
});

test('legitimate source audio gaps and a common timestamp shift retain full verification', { timeout: 30000 }, async t => {
  const f = await fixture(t, { gap: true, subtitles: true }), execute = f.engine.mediaRun;
  f.engine.mediaRun = (binary, args, options) => execute(binary, options?.outputFd === undefined ? args :
    [...args.slice(0, -1), '-output_ts_offset', '0.007', args.at(-1)], options);
  const result = await f.engine.convert(f.item, f.root);
  assert.equal(result.verificationMetrics.packetScans, 2);
  assert.equal(await hashFile(f.source), f.before);
  const audio = (await f.engine.probe(result.output)).streams.filter(stream => stream.codec_type === 'audio');
  assert.deepEqual(audio.map(stream => stream.codec_name), ['dts', 'ac3']);
  assert.equal(audio[1].bit_rate, '640000');
});

test('asynchronous packet callbacks stay ordered and drain before subprocess settlement', async () => {
  let count = 0, active = 0, peak = 0;
  await run(process.execPath, ['-e', "process.stdout.write(Array.from({length:4000},(_,i)=>i).join('\\n'))"], { onLine: async line => {
    active++; peak = Math.max(peak, active);
    if (count % 100 === 0) await new Promise(setImmediate);
    assert.equal(Number(line), count++); active--;
  } });
  assert.equal(count, 4000); assert.equal(active, 0); assert.equal(peak, 1);
  await assert.rejects(run(process.execPath, ['-e', "process.stdout.write('packet\\n');setInterval(()=>{},1000)"], { onLine: async () => {
    await new Promise(setImmediate); throw new Error('Timing spool failed');
  } }), /Timing spool failed/);
});

test('timing records support many gaps with bounded streaming reads and clean cancellation', async () => {
  const records = await verificationTimelines();
  try {
    for (let i = 0; i < 2000; i++) {
      await records.append('source', [i * 2, i * 2 + 1]);
      await records.append('output', [i * 2 + .005, i * 2 + 1.005]);
    }
    await compareTimeline(records.read('source'), records.read('output'), { shift: .005, tolerance: .002, audio: true });
    const controller = new AbortController(); controller.abort();
    await assert.rejects(compareTimeline(records.read('source'), records.read('output'), { signal: controller.signal, tolerance: .002 }), /Cancelled/);
  } finally { await records.close(); }
});

test('HDR HEVC, four DTS originals, four AC-3 tracks, five PGS tracks, chapters, artwork and fonts pass together', { timeout: 60000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-hdr-pgs-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new Engine(toolPaths()), source = path.join(root, 'HDR ü movie.mkv');
  engine.setProfile(resolveProfile({ ...defaultSettings(), conversionMode: 'dts-ac3', languageMode: 'all' }));
  const execute = args => run(engine.tools.ffmpeg, ['-v', 'error', '-nostdin', ...args]);
  const segment = (time, type, hex) => {
    const body = Buffer.from(hex, 'hex'), header = Buffer.alloc(13);
    header.write('PG'); header.writeUInt32BE(time * 90000, 2); header.writeUInt32BE(time * 90000, 6);
    header.writeUInt8(type, 10); header.writeUInt16BE(body.length, 11); return Buffer.concat([header, body]);
  };
  const cue = time => [segment(time, 22, '07800438100000800000010000000000640064'),
    segment(time, 23, '01000064006400020002'), segment(time, 20, '000001eb8080ff'),
    segment(time, 21, '000000c000000c000200020101000001010000'), segment(time, 128, ''),
    segment(time + 1, 22, '0780043810000100000000'), segment(time + 1, 128, '')];
  const pgs = path.join(root, 'captions.sup'), cover = path.join(root, 'cover.png'), font = path.join(root, 'font.ttf'), meta = path.join(root, 'chapters.txt');
  await fs.writeFile(pgs, Buffer.concat([...cue(1), ...cue(3)]));
  await fs.writeFile(font, 'Font integrity fixture');
  await fs.writeFile(meta, ';FFMETADATA1\ntitle=HDR integrity fixture\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=4000\ntitle=Opening\n');
  await execute(['-f', 'lavfi', '-i', 'color=s=32x32:c=red', '-frames:v', '1', cover]);
  await execute(['-f', 'lavfi', '-i', 'color=s=160x96:r=24:d=4', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-i', pgs, '-i', meta,
    '-map', '0', ...Array.from({ length: 4 }, () => ['-map', '1:a']).flat(), ...Array.from({ length: 5 }, () => ['-map', '2:s']).flat(),
    '-map_metadata', '3', '-map_chapters', '3', '-t', '4', '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le',
    '-x265-params', 'pools=1:log-level=error:hdr10=1:repeat-headers=1:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400',
    '-c:a', 'dca', '-strict', 'experimental', '-c:s', 'copy', '-attach', cover, '-metadata:s:t:0', 'mimetype=image/png', '-metadata:s:t:0', 'filename=cover.png',
    '-attach', font, '-metadata:s:t:1', 'mimetype=application/x-truetype-font', '-metadata:s:t:1', 'filename=font.ttf', source]);
  const item = await engine.inspect(source), before = await hashFile(source), result = await engine.convert(item, root), output = await engine.probe(result.output);
  assert.deepEqual(output.streams.filter(s => s.codec_type === 'audio').map(s => s.codec_name), ['dts', 'dts', 'dts', 'dts', 'ac3', 'ac3', 'ac3', 'ac3']);
  assert.equal(output.streams.filter(s => s.codec_name === 'hdmv_pgs_subtitle').length, 5);
  assert.equal(output.streams.filter(s => s.codec_type === 'video' && !s.disposition.attached_pic).length, 1);
  assert.equal(output.streams.find(s => s.codec_name === 'hevc').pix_fmt, 'yuv420p10le');
  assert.equal(output.streams.find(s => s.codec_name === 'hevc').color_transfer, 'smpte2084');
  assert.equal(output.streams.find(s => s.tags?.filename === 'cover.png').disposition.attached_pic, 1);
  assert.ok(output.streams.some(s => s.tags?.filename === 'font.ttf'));
  assert.equal(output.chapters[0].tags.title, 'Opening');
  assert.equal(result.verificationMetrics.packetScans, 2); assert.equal(await hashFile(source), before);
});
