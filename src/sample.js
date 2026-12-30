// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { sourceIdentity, sameContent } = require('./source-safety');
const { reserveStaging, assertOwned, removeOwned, matchesCreation, validateCreation } = require('./staging');
const { ownedOutputTransport } = require('./owned-output');
const { estimatedAudioBytes } = require('./conversion-estimates');
const { isTimedVideo } = require('./stream-types');
const { audioOutputMap } = require('./audio-output-map');
const { isGeneratedAc3, ac3ChecksumArgs, explainAc3Damage } = require('./generated-ac3');

function sampleWindow(duration, position) {
  const known = Number.isFinite(duration) && duration > 0;
  if (position === 'middle' && known) position = Math.max(0, (duration - 60) / 2);
  if (!Number.isFinite(position) || position < 0 || !known && position !== 0) throw new Error('Choose a valid sample position. Only the beginning is available for unknown durations.');
  return { start: Math.max(0, Math.min(position, duration - 60)) || 0, seconds: known ? Math.min(60, duration) : 60 };
}

// One receipt per user profile. Never sweep arbitrary directories in the shared temp folder.
async function cleanSample(registry) {
  const receipt = path.join(registry, 'audio-sample.json');
  let data;
  try { data = await fs.readFile(receipt, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return; throw error; }
  try {
    await removeRecordedSample(JSON.parse(data));
  } catch (error) {
    // Preserve evidence for manual recovery without trusting a path outside
    // today's temp root or leaving the exclusive slot occupied forever.
    await fs.rename(receipt, receipt + '.unresolved-' + require('node:crypto').randomUUID());
    throw error;
  }
  await fs.unlink(receipt);
}

async function removeRecordedSample({ file, creation }) {
  const dir = path.dirname(file);
  if (path.dirname(dir) !== path.resolve(os.tmpdir()) || !/^audiority-sample-[A-Za-z0-9]{6}$/.test(path.basename(dir)) ||
      !/^\.audiority\.[\da-f-]+\.partial\.mkv$/.test(path.basename(file))) throw new Error('Invalid sample receipt.');
  try {
    const folder = await fs.lstat(dir);
    if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error('Sample directory changed.');
    const stat = await fs.lstat(file, { bigint: true });
    if (!matchesCreation(stat, validateCreation(creation), { recovery: true })) throw new Error('Sample identity changed. Replacement retained.');
    await removeOwned(file, creation);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  await fs.rmdir(dir).catch(error => { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error; });
}

async function testSample(engine, item, position, { signal, preferences, registry, appendAudioOptions, verifyAudioPlan, decoderArguments }) {
  const { start, seconds } = sampleWindow(item.duration, position);
  const checkSource = async () => {
    if (!sameContent(item.inspectionSnapshot, await sourceIdentity(item.file))) throw new Error('Source changed. Re-import before testing.');
  };
  await checkSource();
  const root = path.resolve(os.tmpdir());
  const stat = await fs.statfs(root);
  const ratio = item.duration > 0 ? seconds / item.duration : 1;
  const needed = item.duration > 0 ? (item.size + estimatedAudioBytes(item)) * ratio : 1024 ** 3;
  const limit = Math.floor(stat.bavail * stat.bsize - 128 * 1024 ** 2);
  if (limit < needed * 1.1) throw new Error('Insufficient space on the temporary drive for this test.');
  const video = item.probe.streams.filter(isTimedVideo);
  const args = ['-nostdin', '-v', 'error', '-xerror', '-n', ...(start ? ['-ss', String(start)] : []),
    ...decoderArguments(item), '-i', item.file, '-t', String(seconds), '-map_chapters', '-1', '-c', 'copy'];
  for (const stream of [...video, ...item.plan.tracks]) args.push('-map', '0:' + stream.index);
  appendAudioOptions(args, item, preferences, engine.profile);
  const transport = ownedOutputTransport();
  args.push('-fs', String(limit), ...transport.args);
  const directory = await fs.mkdtemp(path.join(root, 'audiority-sample-'));
  let staging, recorded = false;
  try {
    staging = await reserveStaging(directory);
    const { file, creation, handle } = staging;
    if (registry) {
      await fs.writeFile(path.join(registry, 'audio-sample.json'), JSON.stringify({ file, creation }), { flag: 'wx', mode: 0o600 });
      recorded = true;
    }
    const run = (args, options) => engine.mediaRun(engine.tools.ffmpeg, args, { signal, idleTimeoutMs: 120000, ...options });
    await run(args, { outputFd: handle.fd, outputTransport: transport });
    await handle.close();
    await assertOwned(file, creation);
    if ((await fs.stat(file)).size >= limit) throw new Error('Temporary space limit reached during the sample.');
    const output = await engine.probe(file, signal, 120000);
    const actualVideo = output.streams.filter(isTimedVideo);
    if (video.length !== actualVideo.length || video.some((v, i) => v.codec_name !== actualVideo[i].codec_name)) throw new Error('Sample video stream mismatch.');
    // Decode every audio stream, including the retained originals. A clean exit
    // without any frames for a stream is insufficient evidence of playback.
    const decoded = new Set();
    const checksums = ac3ChecksumArgs(audioOutputMap(item).filter(isGeneratedAc3).map(entry => `a:${entry.ordinal}`));
    const result = await run(['-nostdin', '-v', 'error', '-xerror', ...checksums, '-i', file, '-map', '0:a', '-c:a', 'pcm_s16le', '-f', 'framecrc', 'pipe:1'], {
      onLine(line) { const match = line.match(/^\s*(\d+),/); if (match) decoded.add(Number(match[1])); }
    }).catch(error => { throw explainAc3Damage(error); });
    const missing = output.streams.filter(s => s.codec_type === 'audio').findIndex((_, index) => !decoded.has(index));
    if (missing >= 0) throw new Error('Audio track ' + (missing + 1) + ' has no decodable audio in this sample. Try a different position.');
    if (result.stderr.trim()) throw new Error(result.stderr);
    await engine.completeAudioProbe(item, file, output, signal);
    verifyAudioPlan(item, output);
    await checkSource();
    return { start, seconds, tracks: decoded.size };
  } finally {
    if (staging) {
      await staging.handle.close();
      await removeOwned(staging.file, staging.creation);
    }
    if (recorded) await fs.unlink(path.join(registry, 'audio-sample.json'));
    await fs.rmdir(directory);
  }
}

module.exports = { testSample, cleanSample, sampleWindow };
