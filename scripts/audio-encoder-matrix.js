const fs = require('node:fs/promises');
const path = require('node:path');
const { Engine, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { resolveProfile, newProfileSettings } = require('../src/profiles');
const { ownedRoot } = require('./packaged-acceptance');
async function matrix(directory) {
  const root = await ownedRoot(directory), tools = toolPaths(), engine = new Engine(tools);
  await engine.initialize();
  const text = await engine.mediaRun(tools.ffmpeg, ['-hide_banner', '-encoders']);
  const unique = new Map();
  for (const line of (text.stdout + text.stderr).split(/\r?\n/)) {
    const match = line.match(/^\s*A[FSXBD.]{5}\s+(\w+)\s+(.*)$/);
    if (match) {
      const codec = match[2].match(/\(codec ([\w.]+)\)/)?.[1] || (match[1] === 'dca' ? 'dts' : match[1]);
      if (!unique.has(codec) || /_at$/.test(unique.get(codec))) unique.set(codec, match[1]);
    }
  }
  const report = [];
  for (const [codec, encoder] of unique) {
    const row = { codec, encoder, results: [] }; report.push(row);
    const help = await engine.mediaRun(tools.ffmpeg, ['-hide_banner', '-h', 'encoder=' + encoder]);
    const rates = (help.stdout + help.stderr).match(/Supported sample rates:\s*([^\r\n]+)/)?.[1].trim().split(/\s+/).map(Number);
    const rate = rates?.includes(48000) ? 48000 : rates?.includes(44100) ? 44100 : rates?.[0] || 48000;
    const layouts = (help.stdout + help.stderr).match(/Supported channel layouts:\s*([^\r\n]+)/)?.[1];
    const channels = layouts && !layouts.includes('stereo') && layouts.includes('mono') ? 1 : 2;
    let input;
    const formats = encoder === 'dsd_msbf' ? ['dsf', 'nut'] : ['nut', 'matroska', 'wav', 'asf', 'ogg', 'rm', 'g722', 'sbc', 'daud'];
    for (const format of formats) {
      const candidate = path.join(root, encoder + '.' + format);
      try {
        const result = await engine.mediaRun(tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-f', 'lavfi', '-i',
          `sine=sample_rate=${rate}:duration=1.237`, '-ac', String(channels), '-c:a', encoder, '-strict', 'experimental', '-f', format, candidate], { idleTimeoutMs: 15000 });
        if (result.stderr.trim()) throw new Error(result.stderr);
        const actual = await engine.probe(candidate);
        if (actual.streams.find(s => s.codec_type === 'audio')?.codec_name !== codec) throw new Error('Fixture did not preserve the requested codec.');
        input = candidate; break;
      } catch (error) { row.fixtureError = String(error.message).slice(0, 220); await fs.rm(candidate, { force: true }); }
    }
    if (input) {
      delete row.fixtureError;
      const before = await hashFile(input);
      for (const target of ['ac3', 'dts', 'pcm']) {
        try {
          engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [{ source: '*', scope: 'any', target }] }));
          const item = await engine.inspect(input), track = item.plan.tracks[0];
          if (track.originalIncompatible) {
            item.trackSelection = { identity: item.inspectionSnapshot, copyOnly: [], replaceOriginal: [track.index] };
            engine.replan(item);
          }
          if (item.plan.blocked) { row.results.push({ target, blockedBeforeConversion: true, reason: item.plan.warnings.join(' ') }); continue; }
          const result = await engine.convert(item, root);
          if (result.skipped) throw new Error('No conversion planned.');
          if (await hashFile(input) !== before) throw new Error('Source changed.');
          row.results.push({ target, passed: true, originalEmbedded: !track.originalIncompatible });
          await fs.rm(result.output);
        } catch (error) { row.results.push({ target, passed: false, error: String(error.message).slice(0, 400) }); }
      }
      await fs.rm(input);
    }
    console.log(codec, JSON.stringify(row.results));
    await fs.writeFile(path.join(root, 'encoder-report.json'), JSON.stringify(report, null, 2));
  }
  const failed = report.flatMap(row => row.results.filter(result => result.passed === false).map(result => ({ codec: row.codec, ...result })));
  console.log('Matrix finished', report.length, 'encoder codecs,', report.filter(row => row.fixtureError).length, 'missing fixtures,', failed.length, 'failed conversions.');
  if (failed.length) process.exitCode = 1;
}
if (require.main === module) matrix(path.resolve(process.argv[2])).catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { matrix };
