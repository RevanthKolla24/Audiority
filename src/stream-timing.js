const crypto = require('node:crypto');
function packetTiming(indices, cueIndices = []) {
  const cues = new Set(cueIndices);
  const states = new Map(indices.map(index => [index, { packets: 0, first: Infinity, last: -Infinity, end: -Infinity, durations: true, timestamps: true, ...(cues.has(index) ? { cue: crypto.createHash('sha256') } : {}) }]));
  return {
    packet(line) {
      const index = Number(line.match(/(?:^|\|)stream_index=(\d+)/)?.[1]), state = states.get(index);
      if (!state) return;
      state.packets++;
      const pts = Number(line.match(/(?:^|\|)pts_time=(-?[\d.]+)/)?.[1]);
      const duration = Number(line.match(/(?:^|\|)duration_time=([\d.]+)/)?.[1]);
      if (!Number.isFinite(pts)) { state.timestamps = false; return; }
      if (!Number.isFinite(duration)) state.durations = false;
      state.first = Math.min(state.first, pts); state.last = Math.max(state.last, pts);
      state.end = Math.max(state.end, pts + (Number.isFinite(duration) ? duration : 0));
      if (state.cue) {
        state.firstTick ??= Math.round(pts * 1000);
        state.cue.update(`${Math.round(pts * 1000) - state.firstTick}:${Number.isFinite(duration) ? Math.round(duration * 1000) : 'unknown'}\n`);
      }
    },
    finish: () => new Map([...states].map(([index, { cue, ...state }]) => [index, { ...state, ...(cue ? { cueHash: cue.digest('hex') } : {}) }]))
  };
}
function timebase(stream) {
  const [numerator, denominator] = String(stream.time_base || '').split('/').map(Number);
  return numerator > 0 && denominator > 0 ? numerator / denominator : 0;
}
function timingTolerance(source, output) { return Math.max(.002, timebase(source) + timebase(output) + .000001); }
function validTiming(value) { return value?.packets > 0 && value.timestamps !== false && Number.isFinite(value.first) && Number.isFinite(value.end); }
function clockReference(entries, source, output) {
  // Prefer a copied video clock, then copied audio, then a changed audio track.
  const ordered = [...entries].sort((a, b) => ['video', 'copy', 'encode'].indexOf(a.clockType) - ['video', 'copy', 'encode'].indexOf(b.clockType));
  for (const entry of ordered) {
    const before = source.get(entry.source.index), after = output.get(entry.output.index);
    if (validTiming(before) && validTiming(after)) return { shift: after.first - before.first, tolerance: entry.tolerance || timingTolerance(entry.source, entry.output) };
  }
  return null;
}
function compareTiming(before, after, clock, tolerance, label, { end = true, packetEnds = false } = {}) {
  if (!validTiming(before) || !validTiming(after) || !clock) throw new Error(`Verification failed: ${label} relative timing could not be established.`);
  const limit = tolerance + clock.tolerance;
  const keys = end ? ['first', !packetEnds && before.durations !== false && after.durations !== false ? 'end' : 'last'] : ['first'];
  if (keys.some(key => Math.abs((after[key] - before[key]) - clock.shift) > limit)) throw new Error(`Verification failed: ${label} start/end timing changed relative to the other streams (start ${(after.first - before.first).toFixed(3)}s, end ${(after[keys[1] || 'first'] - before[keys[1] || 'first']).toFixed(3)}s; common shift ${clock.shift.toFixed(3)}s, tolerance ${limit.toFixed(3)}s).`);
}
module.exports = { packetTiming, timingTolerance, clockReference, compareTiming, validTiming };
