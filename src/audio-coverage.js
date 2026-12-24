// Bounded timing state keyed by absolute stream index. Container duration is never a reference.
function audioCoverage(indices, onInterval = () => {}) {
  const states = new Map(indices.map(index => [index, { packets: 0, first: Infinity, end: -Infinity, complete: true, run: null }]));
  return {
    packet(line) {
      if (!line.trim()) return;
      const fields = Object.fromEntries(line.split('|').map(field => { const at = field.indexOf('='); return [field.slice(0, at), field.slice(at + 1)]; }));
      const state = states.get(Number(fields.stream_index));
      if (!state) return;
      state.packets++;
      const pts = fields.pts_time === undefined ? NaN : Number(fields.pts_time);
      const duration = Number(fields.duration_time);
      if (!Number.isFinite(pts) || !Number.isFinite(duration) || duration <= 0) { state.complete = false; return; }
      state.first = Math.min(state.first, pts); state.end = Math.max(state.end, pts + duration);
      let written;
      if (state.run && pts > state.run[1] + .002001) {
        written = onInterval(Number(fields.stream_index), state.run);
        state.run = null;
      }
      if (!state.run) state.run = [pts, pts + duration];
      else state.run[1] = Math.max(state.run[1], pts + duration);
      return written;
    },
    async flush() { for (const [index, state] of states) if (state.run) { await onInterval(index, state.run); state.run = null; } },
    finish() { return new Map([...states].map(([index, { run, ...state }]) => [index, { ...state, span: state.end - state.first, complete: state.complete && state.packets > 0 && state.end > state.first }])); }
  };
}
function coverageTolerance(track, sourceRate) {
  const rate = Number(track.sampleRate);
  if (!(rate > 0)) throw new Error('Verification failed: encoded audio sample rate is unknown.');
  if (track.codec.startsWith('pcm_')) return .002 + 1 / rate + 1 / (Number(sourceRate) || rate);
  // FFmpeg's native AC-3 and DCA encoders use 1536 and 512 samples per frame.
  const samples = track.codec === 'ac3' ? 1536 : track.codec === 'dca' || track.codec === 'dts' ? 512 : 0;
  if (!samples) throw new Error('Verification failed: encoded audio padding is unknown.');
  return 2 * samples / rate + .002;
}
function compareCoverage(source, output, track, sourceRate) {
  if (!source?.complete || !output?.complete || !(source.span > 0) || !(output.span > 0)) throw new Error('Verification failed: encoded audio coverage could not be established.');
  const tolerance = coverageTolerance(track, sourceRate);
  if (Math.abs(source.span - output.span) > tolerance) throw new Error(`Verification failed: encoded audio track ${track.index} covers ${output.span.toFixed(3)}s, expected ${source.span.toFixed(3)}s from its source (tolerance ${tolerance.toFixed(3)}s).`);
  if (Number.isFinite(source.sampleSpan) && Number.isFinite(output.sampleSpan) && Math.abs(source.sampleSpan - output.sampleSpan) > tolerance) throw new Error('Verification failed: decoded audio sample coverage changed.');
}
// Packet timestamps can include priming and discard padding that the decoder
// removes. Verify decoded samples for these codecs instead of guessing which
// container durations already include that adjustment.
function needsDecodedCoverage(stream) {
  return !(stream.codec_name?.startsWith('pcm_') || ['flac', 'alac', 'truehd', 'mlp', 'dts'].includes(stream.codec_name)) || Number(stream.initial_padding) > 0;
}
module.exports = { audioCoverage, coverageTolerance, compareCoverage, needsDecodedCoverage };
