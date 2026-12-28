// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { audioCoverage } = require('./audio-coverage');
const { ac3ChecksumArgs } = require('./generated-ac3');

// Decode selected tracks in one input pass. The muxer serializes records and
// reports the actual decoded rate/timebase, including SBR rate expansion.
// One decoder thread and buffered records avoid overhead on tiny audio frames.
// ac3Indices names generated AC-3 streams whose frame checksums must be valid.
async function decodedAudio(engine, file, indices, signal, timelines, side, activity = () => {}, ac3Indices = []) {
  const unique = [...new Set(indices)], rates = new Map(), bases = new Map(), samples = new Map();
  const intervals = audioCoverage(unique, (index, run) => timelines.append(`${side}-${index}`, run));
  let frames = 0, reported = 0;
  const result = await engine.mediaRun(engine.tools.ffmpeg, ['-v', 'error', '-nostdin', '-xerror', '-threads', '1', '-err_detect', 'explode', ...ac3ChecksumArgs(ac3Indices), '-copyts', '-i', file,
    ...unique.flatMap(index => ['-map', `0:${index}`]), '-c:a', 'pcm_s16le', '-avoid_negative_ts', 'disabled',
    '-progress', 'pipe:3', '-nostats', '-flush_packets', '0', '-f', 'framecrc', 'pipe:1'], {
    signal, idleTimeoutMs: 120000, onProgressLine: () => {},
    onLine: line => {
      if (line.startsWith('#')) {
        let match = line.match(/^#tb\s+(\d+):\s*(\d+)\/(\d+)/);
        if (match) bases.set(Number(match[1]), Number(match[2]) / Number(match[3]));
        match = line.match(/^#sample_rate\s+(\d+):\s*(\d+)/);
        if (match) rates.set(Number(match[1]), Number(match[2]));
        return;
      }
      if (!line.trim()) return;
      const fields = line.split(',', 4), ordinal = Number(fields[0]);
      const index = unique[ordinal], base = bases.get(ordinal), rate = rates.get(ordinal);
      const pts = Number(fields[2]), duration = Number(fields[3]);
      if (index === undefined || !(base > 0) || !(rate > 0) || !Number.isFinite(pts) || !(duration > 0)) throw new Error('Verification failed: invalid decoded audio timing.');
      const seconds = duration * base;
      samples.set(index, (samples.get(index) || 0) + seconds);
      frames++;
      if (Date.now() - reported > 1000) { reported = Date.now(); activity(frames); }
      return intervals.packet({ index, pts: pts * base, duration: seconds });
    }
  });
  if (result.stderr.trim()) throw new Error(`Verification failed: decoded audio reported errors. ${result.stderr.trim()}`);
  await intervals.flush();
  const coverage = intervals.finish();
  for (const [ordinal, index] of unique.entries()) {
    const value = coverage.get(index);
    if (!value.complete) throw new Error('Verification failed: decoded audio is empty or has incomplete timing.');
    Object.assign(value, { sampleSpan: samples.get(index), sampleRate: rates.get(ordinal), timestamps: true });
  }
  return coverage;
}
module.exports = { decodedAudio };
